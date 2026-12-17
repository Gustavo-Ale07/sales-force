import { Inject, Injectable } from '@nestjs/common';
import type { ManagementCustomers, ManagementMonthQuery, ManagementSellerPortfolio, PortfolioCustomer } from '@salesforce/contracts';
import { dayOfWorked, daysOfMonth, portfolioSituation, portfolioTally, portfolioTallyUpTo, previousMonthSameDay, shiftMonth, sumTotals, usualMonthlyPurchase, workedDays } from '@salesforce/domain';
import { CalendarRepository } from './calendar.repository.js';
import { render, type Cell, type Table } from '../imports/tabular.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { ManagementContext } from './context.service.js';
import { PortfolioRepository, type PortfolioCustomerRecord } from './portfolio.repository.js';

const LIST_LIMIT = 200;
const MOVEMENT_MONTHS = 12;

interface CustomerLists {
  readonly newCustomers: PortfolioCustomer[];
  /** Bought in the month. */
  readonly served: PortfolioCustomer[];
  readonly reactivations: PortfolioCustomer[];
  readonly atRisk: PortfolioCustomer[];
  readonly stopped: PortfolioCustomer[];
}

const largestFirst = (a: PortfolioCustomer, b: PortfolioCustomer): number =>
  Number(b.value) - Number(a.value) || a.name.localeCompare(b.name, 'pt-BR') || a.customerCode - b.customerCode;

const listOf = (items: readonly PortfolioCustomer[]) => ({
  total: items.length,
  value: sumTotals(items.map((item) => item.value)),
  items: items.slice(0, LIST_LIMIT),
});

export function listsOf(customers: readonly PortfolioCustomerRecord[], month: string, sellerName: (code: number | null) => string | null): CustomerLists {
  const lists: CustomerLists = { newCustomers: [], served: [], reactivations: [], atRisk: [], stopped: [] };
  for (const customer of customers) {
    const situation = portfolioSituation(customer.history, month);
    if (situation === null) continue;
    const row = (months: number, value: string): PortfolioCustomer => ({
      customerCode: customer.customerCode,
      name: customer.name,
      city: customer.city,
      sellerName: sellerName(customer.sellerCode),
      months,
      value,
    });
    if (situation.purchased !== null) lists.served.push(row(0, situation.purchased));
    if (situation.isNew) lists.newCustomers.push(row(0, situation.purchased ?? '0.00'));
    if (situation.reactivatedAfter !== null) lists.reactivations.push(row(situation.reactivatedAfter, situation.purchased ?? '0.00'));
    if (situation.status !== 'active') lists[situation.status].push(row(situation.monthsSince, usualMonthlyPurchase(customer.history, month)));
  }
  lists.newCustomers.sort(largestFirst);
  lists.served.sort(largestFirst);
  lists.reactivations.sort(largestFirst);
  lists.atRisk.sort(largestFirst);
  lists.stopped.sort(largestFirst);
  return lists;
}

/** Tab "Clientes" of the management panel: access is checked by `ManagementContext.open` before any read of customers. */
@Injectable()
export class CustomersService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(PortfolioRepository) private readonly repository: PortfolioRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CalendarRepository) private readonly calendar: CalendarRepository,
  ) {}

  /** The whole lists behind the cards of the tab, with the records they came from. */
  async lists(user: CurrentUser, query: ManagementMonthQuery) {
    const { panel, customers, sellerName } = await this.load(user, query);
    return { panel, customers, lists: listsOf(customers, panel.month, sellerName) };
  }

  private async load(user: CurrentUser, query: ManagementMonthQuery) {
    const panel = await this.context.open(user, query);
    const syncedAt = await this.repository.syncedAt();
    const customers = syncedAt === null ? [] : await this.repository.customers(panel.selected === null ? null : [...panel.selected], panel.month);
    const sellerName = (code: number | null): string | null => (code === null ? null : (panel.sellers.get(code)?.name ?? `Vendedor ${code}`));
    return { panel, syncedAt, customers, sellerName };
  }

  async get(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementCustomers> {
    const { panel, syncedAt, customers, sellerName } = await this.load(user, query);
    const { month } = panel;
    const histories = customers.map((customer) => customer.history);
    const current = portfolioTally(histories, month);
    const previousMonth = shiftMonth(month, -1);
    const previous = portfolioTally(histories, previousMonth);
    const known = previous.counts.total > 0;
    const compared = (value: number, before: number) => ({ value, previous: known ? before : null });
    // New and reactivated are events of the month: the previous month counts only up to the same day of the month (unknown when its invoices are not mirrored).
    const upToDay = await this.previousUpToSameDay(customers, previousMonth, panel.referenceDate);
    const comparedUpToDay = (value: number, before: number | undefined) => ({ value, previous: known && before !== undefined ? before : null });

    const bySellerCode = new Map<number, PortfolioCustomerRecord['history'][]>();
    for (const customer of customers) {
      if (customer.sellerCode === null) continue;
      const list = bySellerCode.get(customer.sellerCode);
      if (list === undefined) bySellerCode.set(customer.sellerCode, [customer.history]);
      else list.push(customer.history);
    }
    const bySeller = [...bySellerCode.entries()]
      .flatMap(([sellerCode, list]) => {
        const { counts, served } = portfolioTally(list, month);
        if (counts.total === 0 || !panel.listed(sellerCode, served > 0)) return [];
        const share = (counts.active * 100) / counts.total;
        return [
          {
            share,
            row: {
              sellerCode,
              name: sellerName(sellerCode) ?? String(sellerCode),
              active: counts.active,
              atRisk: counts.atRisk,
              stopped: counts.stopped,
              activePercent: share.toFixed(1),
            },
          },
        ];
      })
      .sort((a, b) => a.share - b.share || a.row.name.localeCompare(b.row.name, 'pt-BR'))
      .map((entry) => entry.row);

    const lists = listsOf(customers, month, sellerName);
    return {
      month,
      availableMonths: panel.availableMonths,
      syncedAt: syncedAt?.toISOString() ?? null,
      referenceDate: panel.referenceDate,
      groupOptions: panel.groupOptions,
      supervisorOptions: panel.supervisorOptions,
      counts: current.counts,
      newCustomers: comparedUpToDay(current.newCustomers, upToDay?.newCustomers),
      reactivated: comparedUpToDay(current.reactivated, upToDay?.reactivated),
      atRisk: compared(current.counts.atRisk, previous.counts.atRisk),
      stopped: compared(current.counts.stopped, previous.counts.stopped),
      bySeller,
      movement: Array.from({ length: MOVEMENT_MONTHS }, (_, index) => {
        const at = shiftMonth(month, index - MOVEMENT_MONTHS + 1);
        const tally = portfolioTally(histories, at);
        return { month: at, newCustomers: tally.newCustomers, reactivated: tally.reactivated, stopped: tally.justStopped };
      }),
      reactivations: listOf(lists.reactivations),
      atRiskList: listOf(lists.atRisk),
      stoppedList: listOf(lists.stopped),
    };
  }

  /** The three lists of the screen, whole. Audited. */
  async file(user: CurrentUser, query: ManagementMonthQuery): Promise<{ body: Buffer; fileName: string }> {
    const { panel, customers, sellerName } = await this.load(user, query);
    const lists = listsOf(customers, panel.month, sellerName);
    const line = (situation: string, item: PortfolioCustomer, reactivated: boolean): Cell[] => [
      situation,
      item.customerCode,
      item.name,
      item.city,
      item.sellerName,
      item.months,
      // Spreadsheet cells are numbers so they can be summed; output formatting only.
      reactivated ? Number(item.value) : null,
      reactivated ? null : Number(item.value),
    ];
    const rows = [
      ...lists.reactivations.map((item) => line('Reativado', item, true)),
      ...lists.atRisk.map((item) => line('Em risco', item, false)),
      ...lists.stopped.map((item) => line('Parado', item, false)),
    ];
    const table: Table = {
      sheet: 'Clientes',
      headers: ['Situação', 'Código', 'Cliente', 'Cidade', 'Representante', 'Meses sem comprar', 'Comprou no mês', 'Compravam por mês'],
      rows,
      widths: [12, 10, 40, 22, 28, 18, 16, 18],
    };
    const body = await render(table, 'xlsx');
    await this.audit.record({
      action: AUDIT_ACTIONS.dataExported,
      actorAccountId: user.accountId,
      detail: { resource: 'management_customers', format: 'xlsx', rows: rows.length, month: panel.month, channel: user.channel },
    });
    return { body, fileName: `gestao-clientes-${panel.month}.xlsx` };
  }

  /** "Carteira" of one representative, for the detail of the panel (the caller checked the access). `null` while never read. */
  async sellerPortfolio(sellerCode: number, month: string, referenceDate: string): Promise<ManagementSellerPortfolio | null> {
    if (sellerCode < 1 || (await this.repository.syncedAt()) === null) return null;
    const customers = await this.repository.customers([sellerCode], month);
    const histories = customers.map((customer) => customer.history);
    const current = portfolioTally(histories, month);
    const previousMonth = shiftMonth(month, -1);
    const upToDay = await this.previousUpToSameDay(customers, previousMonth, referenceDate);
    return {
      counts: current.counts,
      newCustomers: current.newCustomers,
      reactivated: current.reactivated,
      served: current.served,
      servedDelta: portfolioTally(histories, previousMonth).counts.total > 0 && upToDay !== null ? current.served - upToDay.served : null,
    };
  }

  /** The previous month counted up to the same day of the month as `referenceDate`; `null` when its invoices are not mirrored. */
  private async previousUpToSameDay(customers: readonly PortfolioCustomerRecord[], previousMonth: string, referenceDate: string) {
    const firstDates = await this.repository.firstInvoiceDates(previousMonth);
    if (firstDates === null) return null;
    return portfolioTallyUpTo(
      customers.map((customer) => ({ history: customer.history, firstInvoiceDate: firstDates.get(customer.customerCode) })),
      previousMonth,
      await this.previousCutoff(previousMonth, referenceDate),
    );
  }

  /** With the month in progress the previous one counts up to the same number of worked days (owner 2026-12-17). */
  private async previousCutoff(previousMonth: string, referenceDate: string): Promise<string> {
    const month = referenceDate.slice(0, 7);
    if (this.context.today().slice(0, 7) !== month) return previousMonthSameDay(referenceDate);
    const calendar = await this.calendar.calendar();
    const worked = workedDays(daysOfMonth(month).filter((day) => day <= referenceDate), calendar);
    return dayOfWorked(previousMonth, worked, calendar);
  }
}
