import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OwnerView, OwnerViewAccess, OwnerViewAccounts } from '@salesforce/contracts';
import {
  DROPPED_HISTORY_MONTHS,
  DROPPED_MIN_MONTHS,
  DROPPED_RECENT_MONTHS,
  customerDependency,
  dayOfWorked,
  daysOfMonth,
  droppedGroups,
  goalGap,
  isGenericLegacyCustomer,
  incompleteOrders,
  managementTotal,
  monthForecast,
  overdueCustomers,
  portfolioTally,
  productionPriority,
  quoteTopCodesOf,
  receivablesSummary,
  shiftMonth,
  stateGrowth,
  sumTotals,
  workedDays,
} from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { CalendarRepository } from '../management/calendar.repository.js';
import { businessDay } from '../management/context.service.js';
import { listsOf } from '../management/customers.service.js';
import { InsightRepository } from '../management/insight.repository.js';
import { ManagementRepository } from '../management/management.repository.js';
import { readManagementRows } from '../management/month-rows.js';
import { PortfolioRepository } from '../management/portfolio.repository.js';
import { canGrantOwnerView } from '../iam/management-access.js';
import { CLOCK, OWNER_VIEW_GRANTOR_LOGINS, type Clock } from '../platform/tokens.js';
import { OwnerViewRepository } from './owner-view.repository.js';

const LIST = 100;
/** Lower case, trimmed, without repeats, in the order given. */
function uniqueAddresses(addresses: readonly string[]): string[] {
  return [...new Set(addresses.map((address) => address.trim().toLowerCase()).filter((address) => address !== ''))];
}

const sameAddresses = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((address) => b.includes(address));

/** Refuses an address another place already receives the summary on (one e-mail per address). */
function assertFree(addresses: readonly string[], taken: ReadonlySet<string>): void {
  if (addresses.some((address) => taken.has(address))) throw new AppError('validation_failed', { message: 'Este e-mail já recebe o resumo.' });
}

/** A card that is not shown at all (not "no data now"): there is nothing to tell yet. */
const HIDDEN = Symbol('hidden');
const DAY_MS = 86_400_000;
const HISTORY_MONTHS = 36;
const QUOTE_DAYS = 60;
/** A reading older than this is not shown as today's figure. */
const STALE_MS = 48 * 3_600_000;

type Cards = Omit<OwnerView, 'today' | 'syncedAt' | 'attention'>;

/** "Visão do dono". Every read is behind the person's own permission; a card that fails is `null`, never zero. */
@Injectable()
export class OwnerViewService {
  readonly #logger = new Logger('OwnerViewService');

  constructor(
    @Inject(OwnerViewRepository) private readonly repository: OwnerViewRepository,
    @Inject(InsightRepository) private readonly invoices: InsightRepository,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
    @Inject(PortfolioRepository) private readonly portfolio: PortfolioRepository,
    @Inject(CalendarRepository) private readonly calendar: CalendarRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    // Only the grant uses it; the worker builds the figures without it.
    @Inject(AuditService) private readonly audit?: AuditService,
    @Inject(OWNER_VIEW_GRANTOR_LOGINS) private readonly grantors: readonly string[] | null = null,
  ) {}

  async access(user: CurrentUser): Promise<OwnerViewAccess> {
    const row = await this.repository.access(user.accountId);
    return { granted: row !== null || user.fullAccess === true, digestEnabled: row?.digestEnabled ?? false, canGrant: canGrantOwnerView(user, this.grantors) };
  }

  async setDigest(user: CurrentUser, enabled: boolean): Promise<OwnerViewAccess> {
    await this.assertGranted(user);
    // Only a grant row carries the toggle; full access without one has nothing to switch yet (grant themselves first).
    if ((await this.repository.access(user.accountId)) === null) throw new AppError('validation_failed', { message: 'Libere a Visão do dono para você em Parâmetros antes de ligar o resumo.' });
    await this.repository.setDigest(user.accountId, enabled);
    return { granted: true, digestEnabled: enabled, canGrant: canGrantOwnerView(user, this.grantors) };
  }

  private assertGrantor(user: CurrentUser): void {
    if (!canGrantOwnerView(user, this.grantors)) throw new AppError('forbidden');
  }

  async accounts(user: CurrentUser): Promise<OwnerViewAccounts> {
    this.assertGrantor(user);
    const [rows, extras] = await Promise.all([this.repository.accounts(), this.repository.extraAddresses()]);
    return {
      accounts: rows.map(({ accountId, name, role, granted, email }) => ({
        accountId,
        name,
        role,
        granted,
        email,
        extraEmails: extras.filter((extra) => extra.accountId === accountId).map((extra) => extra.address),
      })),
      recipients: extras.filter((extra) => extra.accountId === null).map((extra) => extra.address),
    };
  }

  /**
   * Granting, or changing the addresses of who already has it. `extraEmails`, when sent, is the person's whole list of further
   * addresses. An address is written down once, in the whole installation. Addresses are never written to the audit.
   */
  async setAccess(user: CurrentUser, accountId: string, granted: boolean, email?: string, extraEmails?: readonly string[]): Promise<OwnerViewAccounts> {
    this.assertGrantor(user);
    const [rows, extras] = await Promise.all([this.repository.accounts(), this.repository.extraAddresses()]);
    const known = rows.find((row) => row.accountId === accountId);
    if (known === undefined || (granted && !known.eligible)) throw new AppError('not_found');
    const address = email?.trim() || known.email;
    if (granted && !address) throw new AppError('validation_failed', { message: 'Informe o e-mail que vai receber o resumo.' });
    const wanted = granted && extraEmails !== undefined ? uniqueAddresses(extraEmails) : undefined;
    const before = extras.filter((extra) => extra.accountId === accountId).map((extra) => extra.address);
    if (granted) {
      // The main address is checked on every grant, not only when the further addresses are sent.
      const taken = new Set([
        ...rows.filter((row) => row.accountId !== accountId && row.email !== null).map((row) => row.email!.toLowerCase()),
        ...extras.filter((extra) => extra.accountId !== accountId).map((extra) => extra.address),
      ]);
      const main = address!.toLowerCase();
      const kept = wanted ?? before;
      assertFree([main, ...kept], taken);
      if (kept.includes(main)) throw new AppError('validation_failed', { message: 'Este e-mail já é o principal desta pessoa.' });
    }
    const extrasChanged = wanted !== undefined && !sameAddresses(before, wanted);
    await this.repository.change(
      accountId,
      granted,
      address,
      user.accountId,
      this.clock(),
      (tx) =>
        this.audit!.record(
          {
            action: AUDIT_ACTIONS.ownerViewAccessChanged,
            actorAccountId: user.accountId,
            detail: { accountId, granted, ...(granted && known.email !== null && address !== known.email ? { emailChanged: true } : {}), ...(extrasChanged ? { extraEmailsChanged: true } : {}) },
          },
          tx,
        ),
      wanted,
    );
    return this.accounts(user);
  }

  /** The whole list of who only receives the 7h summary. Counts only go to the audit, never the addresses. */
  async setRecipients(user: CurrentUser, emails: readonly string[]): Promise<OwnerViewAccounts> {
    this.assertGrantor(user);
    const wanted = uniqueAddresses(emails);
    const [rows, extras] = await Promise.all([this.repository.accounts(), this.repository.extraAddresses()]);
    const taken = new Set([
      ...rows.filter((row) => row.email !== null).map((row) => row.email!.toLowerCase()),
      ...extras.filter((extra) => extra.accountId !== null).map((extra) => extra.address),
    ]);
    assertFree(wanted, taken);
    const before = extras.filter((extra) => extra.accountId === null).map((extra) => extra.address);
    const added = wanted.filter((address) => !before.includes(address)).length;
    const removed = before.filter((address) => !wanted.includes(address)).length;
    await this.repository.replaceRecipients(wanted, user.accountId, this.clock(), (tx) =>
      this.audit!.record({ action: AUDIT_ACTIONS.ownerViewRecipientsChanged, actorAccountId: user.accountId, detail: { added, removed } }, tx),
    );
    return this.accounts(user);
  }

  async view(user: CurrentUser): Promise<OwnerView> {
    await this.assertGranted(user);
    return this.build();
  }

  /** The figures, without a permission check: the caller (the request above, or the 7h summary) has made it. */
  async build(): Promise<OwnerView> {
    // Company figures: the person's permission is the authorization, no seller scope applies.
    const sales = await this.repository.salesConfiguration();
    const quoteTopCodes = sales === null ? [] : quoteTopCodesOf(sales);
    const today = businessDay(this.clock());
    const month = today.slice(0, 7);
    const previous = shiftMonth(month, -1);
    const [calendar, readAt, syncedAt, customerRows] = await Promise.all([
      this.calendar.calendar(),
      this.repository.readAt(['openTitles', 'ownerStock', 'ownerSoldProducts', 'ownerOrderLines', 'ownerExcludedItems','managementCustomerProducts']),
      this.management.syncedAt(),
      this.repository.customers(),
    ]);
    const fresh = (entity: string) => {
      const at = readAt.get(entity);
      return at !== undefined && this.clock().getTime() - at.getTime() < STALE_MS;
    };
    const invoicesFresh = syncedAt !== null && this.clock().getTime() - syncedAt.getTime() < STALE_MS;
    const names = new Map(customerRows.map((row) => [row.code, row.tradeName?.trim() || row.name]));
    const nameOf = (code: number) => names.get(code) ?? `Cliente ${code}`;
    const named = <T extends { customerCode: number }>(items: readonly T[]) => items.slice(0, LIST).map((item) => ({ ...item, name: nameOf(item.customerCode) }));
    const sellable = new Set(
      customerRows.filter((row) => row.active && row.isCustomer && !isGenericLegacyCustomer(row.name, row.tradeName)).map((row) => row.code),
    );

    /** A card: `null` when its source was not read or the calculation failed. */
    const card = async <T>(available: boolean, build: () => Promise<T>): Promise<T | null> => {
      if (!available) return null;
      try {
        return await build();
      } catch (error) {
        this.#logger.error(`owner view card failed: ${error instanceof Error ? error.name : 'unknown'}`);
        return null;
      }
    };

    // Shared by the forecast, the goal and the list of who should have bought.
    const history = invoicesFresh ? await this.invoices.days(shiftMonth(month, 1 - HISTORY_MONTHS), month) : [];
    const overdueList = overdueCustomers(
      history.filter((row) => sellable.has(row.customerCode)),
      today,
    );

    const forecast = await card<NonNullable<Cards['forecast']>>(invoicesFresh, async () => {
      const valuesOf = (of: string) => history.filter((row) => row.day.startsWith(of));
      const goal = managementTotal(await readManagementRows(this.management, month)).goal;
      return {
        month,
        invoiced: sumTotals(valuesOf(month).map((row) => row.value)),
        goal,
        outlook: monthForecast({ month, today, current: valuesOf(month), previous: valuesOf(previous), goal, calendar }) as NonNullable<Cards['forecast']>['outlook'],
      };
    });

    let recentlyDue: { customerCode: number; value: string }[] = [];
    const receivables = await card(fresh('openTitles'), async () => {
      const { recent, ...summary } = receivablesSummary(await this.repository.openTitles(), today);
      recentlyDue = recent;
      return { ...summary, debtors: named(summary.debtors), coming: named(summary.coming) };
    });

    const customers = await card<NonNullable<Cards['customers']>>(invoicesFresh, async () => {
      const rows = await this.portfolio.customers(null, month);
      const histories = rows.map((row) => row.history);
      const tally = portfolioTally(histories, month);
      const lists = listsOf(rows, month, () => null);
      return {
        entered: tally.newCustomers + tally.reactivated,
        newCustomers: tally.newCustomers,
        reactivated: tally.reactivated,
        stopped: tally.justStopped,
        active: tally.counts.active,
        atRisk: tally.counts.atRisk,
        stoppedTotal: tally.counts.stopped,
        atRiskList: lists.atRisk.slice(0, LIST).map(({ customerCode, name, value }) => ({ customerCode, name, value })),
      };
    });

    const production = await card<NonNullable<Cards['production']>>(fresh('ownerStock') && fresh('ownerSoldProducts'), async () => {
      const [sold, stock] = await Promise.all([this.repository.soldProducts(), this.repository.stock()]);
      const from = businessDay(new Date(this.clock().getTime() - 90 * DAY_MS));
      const window = [-3, -2, -1, 0].flatMap((offset) => daysOfMonth(shiftMonth(month, offset))).filter((day) => day >= from && day < today);
      const result = productionPriority(sold, stock, workedDays(window, calendar));
      const products = await this.repository.products(result.items.map((item) => item.productCode));
      return { ...result, items: result.items.map((item) => ({ ...item, name: products.get(item.productCode)?.name ?? `Produto ${item.productCode}` })) };
    });

    const growth = await card<NonNullable<Cards['growth']>>(invoicesFresh, async () => {
      const closed = previous;
      const before = shiftMonth(month, -2);
      const state = new Map(customerRows.map((row) => [row.code, row.state]));
      const rows = history.flatMap((row) => {
        const uf = state.get(row.customerCode);
        const of = row.day.slice(0, 7);
        return uf === null || uf === undefined || uf === '' || (of !== closed && of !== before) ? [] : [{ uf, month: of, value: row.value }];
      });
      return { month: closed, previous: before, states: stateGrowth(rows, closed, before) };
    });

    const incomplete = await card<NonNullable<Cards['incomplete']>>(fresh('ownerOrderLines') && fresh('ownerExcludedItems'), async () => {
      const [lines, excluded] = await Promise.all([this.repository.orderLines(previous, month), this.repository.excludedItems(previous, month)]);
      const sent = await this.repository.sentLines([...new Set(lines.map((line) => line.nunota))]);
      const products = await this.repository.products([...new Set([...lines, ...excluded, ...sent].map((l) => l.productCode))]);
      const discontinued = new Set([...products].filter(([, product]) => !product.active).map(([code]) => code));
      const result = incompleteOrders(
        lines,
        excluded,
        sent.flatMap((line) => (line.nunota === null ? [] : [{ ...line, nunota: line.nunota }])),
        previous,
        discontinued,
      );
      return { month: previous, ...result, products: result.products.slice(0, LIST).map((p) => ({ ...p, name: products.get(p.productCode)?.name ?? `Produto ${p.productCode}` })) };
    });

    const goalGapCard = await card<NonNullable<Cards['goalGap']>>(invoicesFresh && forecast !== null && forecast.goal !== null, async () => {
      const [open, quotes] = await Promise.all([
        this.repository.openOrders(),
        this.repository.openQuotes(quoteTopCodes, new Date(this.clock().getTime() - QUOTE_DAYS * DAY_MS)),
      ]);
      const largest = <T extends { value: string }>(items: T[]) => items.sort((a, b) => Number(b.value) - Number(a.value));
      const gap = goalGap({
        goal: forecast!.goal!,
        invoiced: forecast!.invoiced,
        openOrders: open.filter((row) => Number(row.value) > 0),
        quotes,
        overdue: overdueList.map((item) => ({ customerCode: item.customerCode, value: item.averageOrder })),
      });
      const list = (items: readonly { customerCode: number; value: string }[]) => named(items).map(({ customerCode, name, value }) => ({ customerCode, name, value }));
      return {
        missing: gap.missing,
        openOrders: gap.openOrders,
        quotes: gap.quotes,
        overdueCustomers: gap.overdueCustomers,
        openOrdersList: list(largest(open.filter((row) => Number(row.value) > 0))),
        quotesList: list(largest([...quotes])),
        overdueList: list(largest([...gap.overdue])),
      };
    });

    const dropped = await card<Cards['dropped'] | typeof HIDDEN>(fresh('managementCustomerProducts'), async () => {
      // The month in progress is not counted: the three recent months are closed ones.
      const recent = new Set(Array.from({ length: DROPPED_RECENT_MONTHS }, (_, i) => shiftMonth(month, -1 - i)));
      const older = new Set(Array.from({ length: DROPPED_HISTORY_MONTHS }, (_, i) => shiftMonth(month, -1 - DROPPED_RECENT_MONTHS - i)));
      const rows = (await this.repository.groupPurchases(shiftMonth(month, -DROPPED_RECENT_MONTHS - DROPPED_HISTORY_MONTHS), previous)).filter((row) => sellable.has(row.customerCode));
      // Too little history to know what a customer used to buy: the card stays hidden (never a zero) and shows up by itself later.
      if (new Set(rows.filter((row) => older.has(row.month)).map((row) => row.month)).size < DROPPED_MIN_MONTHS) return HIDDEN;
      const groups = new Map(rows.map((row) => [row.groupCode, row.groupName]));
      const items = droppedGroups(rows, recent, older).filter((item) => item.groupCode !== 0);
      return {
        total: items.length,
        items: named(items).map(({ customerCode, name, groupCode, months, value }) => ({ customerCode, name, group: groups.get(groupCode) ?? `Grupo ${groupCode}`, months, value })),
      };
    });

    const dependency = await card<NonNullable<Cards['dependency']>>(invoicesFresh, async () => {
      const rows = await this.repository.invoicedSince(businessDay(new Date(this.clock().getTime() - 90 * DAY_MS)));
      const result = customerDependency(rows);
      return { ...result, customers: named(result.customers) };
    });

    const attention = await card<NonNullable<OwnerView['attention']>>(forecast !== null || receivables !== null || production !== null, async () => {
      const items: NonNullable<OwnerView['attention']> = [];
      if (forecast !== null) {
        const sum = (of: string, until: string) => Number(sumTotals(history.filter((row) => row.day.startsWith(of) && row.day <= until).map((row) => row.value)));
        const worked = workedDays(daysOfMonth(month).filter((day) => day < today), calendar);
        const before = worked > 0 ? sum(previous, dayOfWorked(previous, worked, calendar)) : 0;
        const change = before > 0 ? ((sum(month, today) - before) * 100) / before : 0;
        if (change < 0) items.push({ kind: 'sales_below', value: change.toFixed(0) });
      }
      if (production !== null && production.out > 0) items.push({ kind: 'out_of_stock', value: String(production.out) });
      if (receivables !== null && Number(receivables.upTo30) > 0) items.push({ kind: 'overdue', value: receivables.upTo30, customers: named(recentlyDue).map(({ customerCode, name, value }) => ({ customerCode, name, value })) });
      if (invoicesFresh && overdueList.length > 0) {
        const behind = overdueList
          .map((item) => ({ customerCode: item.customerCode, value: String(item.averageOrder) }))
          .sort((a, b) => Number(b.value) - Number(a.value));
        items.push({ kind: 'overdue_customers', value: String(overdueList.length), customers: named(behind).map(({ customerCode, name, value }) => ({ customerCode, name, value })) });
      }
      return items;
    });

    return {
      today,
      syncedAt: syncedAt?.toISOString() ?? null,
      forecast,
      attention,
      receivables,
      customers,
      production,
      growth,
      incomplete,
      goalGap: goalGapCard,
      ...(dropped === HIDDEN ? {} : { dropped }),
      dependency,
    };
  }

  private async assertGranted(user: CurrentUser): Promise<void> {
    // Full access (owner 2026-12-18) sees the owner view without a grant row; the 7h summary still needs the person's own grant and e-mail.
    if (user.fullAccess === true) return;
    if ((await this.repository.access(user.accountId)) === null) throw new AppError('forbidden');
  }
}
