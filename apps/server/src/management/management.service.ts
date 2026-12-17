import { Inject, Injectable } from '@nestjs/common';
import type { ManagementMonth, ManagementMonthQuery, ManagementRef, ManagementSellerDetail, ManagementSellerRow } from '@salesforce/contracts';
import {
  displayName,
  managementCalendar,
  managementSellerAnalysis,
  managementTotal,
  shiftMonth,
} from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import { render, type Cell, type Table } from '../imports/tabular.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { canUseManagementPanel } from '../iam/management-access.js';
import { CLOCK, MANAGEMENT_PANEL_LOGINS, type Clock } from '../platform/tokens.js';
import { CalendarRepository, PERFORMANCE_AVERAGE_FROM } from './calendar.repository.js';
import { CustomersService } from './customers.service.js';
import { ManagementRepository, type PanelSellerRecord } from './management.repository.js';
import { readManagementRows } from './month-rows.js';

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthName = (month: string): string => MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;

/** Business day (`YYYY-MM-DD`) in America/Sao_Paulo. */
function businessDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

type Identity = Omit<ManagementSellerRow, 'figures'>;

function identityOf(sellerCode: number, record: PanelSellerRecord | undefined): Identity {
  if (record === undefined) {
    return { sellerCode, name: sellerCode === 0 ? 'Sem vendedor' : `Vendedor ${sellerCode}`, region: null, supervisor: null, group: null };
  }
  const ref = (code: number | null, name: string | null): ManagementRef | null =>
    code === null || name === null ? null : { code, name: displayName(name) };
  return {
    sellerCode,
    name: displayName(record.userName ?? record.nickname),
    region: record.regionName === null ? null : displayName(record.regionName),
    supervisor: ref(record.supervisorCode, record.supervisorName),
    group: ref(record.groupCode, record.groupName),
  };
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, 'pt-BR');

function options(refs: readonly (ManagementRef | null)[]): ManagementRef[] {
  const unique = new Map<number, ManagementRef>();
  for (const ref of refs) if (ref !== null) unique.set(ref.code, ref);
  return [...unique.values()].sort(byName);
}

export interface ManagementFile {
  readonly body: Buffer;
  readonly fileName: string;
}

/**
 * Management panel. Access is checked here as well as in the central route policy, before any read: manager profile only, and
 * only the listed logins when the installation restricts it. One exception (owner ruling 2026-12-17): the month's sales figure of the
 * caller's own scope also feeds Início/Metas (`month-rows.ts`). Nothing else of this module leaves it, and nothing enters device sync.
 */
@Injectable()
export class ManagementService {
  constructor(
    @Inject(ManagementRepository) private readonly repository: ManagementRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MANAGEMENT_PANEL_LOGINS) private readonly logins: readonly string[] | null,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(CalendarRepository) private readonly workCalendar: CalendarRepository,
  ) {}

  private assertAllowed(user: CurrentUser): void {
    if (!canUseManagementPanel(user, this.logins)) throw new AppError('forbidden');
  }

  /** The requested month (default: the current one), which must be one of the selectable months. */
  private async calendarOf(requested: string | undefined) {
    const today = businessDay(this.clock());
    const month = requested ?? today.slice(0, 7);
    const historyStart = await this.repository.historyStart();
    const calendar = managementCalendar(month, today, historyStart);
    if (!calendar.availableMonths.includes(month)) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'month', code: 'month_unavailable', message: 'Mês fora do período disponível.' }] } });
    }
    return { month, historyStart, today, ...calendar };
  }

  async month(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementMonth> {
    this.assertAllowed(user);
    const { month, availableMonths, referenceDate, weekStart } = await this.calendarOf(query.month);
    const syncedAt = await this.repository.syncedAt();

    let rows: ManagementSellerRow[] = [];
    let inactive = new Set<number>();
    if (syncedAt !== null) {
      const [monthRows, sellers, gone] = await Promise.all([
        readManagementRows(this.repository, month, weekStart),
        this.repository.sellers(),
        this.repository.inactiveSellers(),
      ]);
      inactive = gone;
      rows = monthRows
        .map((row) => ({ ...identityOf(row.sellerCode, sellers.get(row.sellerCode)), figures: row.figures }))
        .sort((a, b) => byName(a, b) || a.sellerCode - b.sellerCode);
    }
    const filtered = rows.filter(
      (row) =>
        (query.group === undefined || row.group?.code === query.group) &&
        (query.supervisor === undefined || row.supervisor?.code === query.supervisor),
    );
    // An inactive seller keeps a row only with money in the month; totals and groups keep everyone.
    const listed = (row: ManagementSellerRow): boolean =>
      !inactive.has(row.sellerCode) ||
      [row.figures.week, row.figures.invoiced, row.figures.openOrders, row.figures.previousBalance].some((value) => Number(value) !== 0);
    return {
      month,
      availableMonths,
      syncedAt: syncedAt?.toISOString() ?? null,
      weekStart,
      referenceDate,
      total: managementTotal(filtered),
      groups: options(filtered.map((row) => row.group)).map((group) => ({
        ...group,
        figures: managementTotal(filtered.filter((row) => row.group?.code === group.code)),
      })),
      groupOptions: options(rows.map((row) => row.group)),
      supervisorOptions: options(rows.filter(listed).map((row) => row.supervisor)),
      sellers: filtered.filter(listed),
    };
  }

  async seller(user: CurrentUser, sellerCode: number, requested: string | undefined): Promise<ManagementSellerDetail> {
    this.assertAllowed(user);
    const { month, weekStart, historyStart, today, referenceDate } = await this.calendarOf(requested);
    // Never read: there is nothing to show about anyone.
    if ((await this.repository.syncedAt()) === null) throw new AppError('not_found');
    const [sellers, sales, orders, frozen, goals, products] = await Promise.all([
      this.repository.sellers(),
      this.repository.sales({ sellerCode }),
      this.repository.orders({ sellerCode }),
      this.repository.frozen(month),
      this.repository.goals({ sellerCode }),
      this.repository.products(sellerCode, [month, shiftMonth(month, -1)]),
    ]);
    const record = sellers.get(sellerCode);
    if (record === undefined && sales.length === 0 && orders.length === 0 && goals.length === 0) throw new AppError('not_found');

    const analysis = managementSellerAnalysis({ sales, orders, goals, products, frozen }, sellerCode, month, weekStart, historyStart, today, {
      calendar: await this.workCalendar.calendar(),
      averageFrom: PERFORMANCE_AVERAGE_FROM,
    });
    const names = await this.repository.productNames(analysis.topProducts.map((product) => product.productCode));
    return {
      month,
      seller: identityOf(sellerCode, record),
      figures: analysis.figures,
      performance: analysis.performance,
      productCount: analysis.productCount,
      productCountDelta: analysis.productCountDelta,
      evolution: analysis.evolution,
      comparisons: analysis.comparisons,
      portfolio: await this.customers.sellerPortfolio(sellerCode, month, referenceDate),
      topProducts: analysis.topProducts.map((product) => ({ ...product, name: names.get(product.productCode) ?? String(product.productCode) })),
    };
  }

  /** The month table as the screen shows it: totals first (Geral, then each group), then the representatives. Audited. */
  async file(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementFile> {
    const panel = await this.month(user, query);
    // Spreadsheet cells are numbers so they can be summed; this is output formatting only, no arithmetic happens on them.
    const cell = (value: string | null): Cell => (value === null ? null : Number(value));
    const line = (label: string, region: string | null, supervisor: string | null, figures: ManagementMonth['total']): Cell[] => [
      label,
      region,
      supervisor,
      cell(figures.goal),
      cell(figures.week),
      cell(figures.invoiced),
      cell(figures.openOrders),
      cell(figures.total),
      cell(figures.previousBalance),
      cell(figures.monthSales),
      cell(figures.attainedPercent),
    ];
    const table: Table = {
      sheet: 'Gestão',
      headers: [
        'Representante',
        'Região',
        'Supervisor',
        'Objetivo',
        'Semana',
        'Faturado',
        'Na empresa',
        'Total',
        `Saldo anterior (pedidos até ${monthName(shiftMonth(panel.month, -1))})`,
        `Vendas de ${monthName(panel.month)}`,
        'Atingido',
      ],
      rows: [
        line('Geral', null, null, panel.total),
        ...panel.groups.map((group) => line(group.name, null, null, group.figures)),
        ...panel.sellers.map((seller) => line(seller.name, seller.region, seller.supervisor?.name ?? null, seller.figures)),
      ],
      widths: [32, 18, 24, 14, 14, 14, 14, 14, 18, 20, 10],
    };
    const body = await render(table, 'xlsx');
    await this.audit.record({
      action: AUDIT_ACTIONS.dataExported,
      actorAccountId: user.accountId,
      detail: { resource: 'management', format: 'xlsx', rows: panel.sellers.length, month: panel.month, channel: user.channel },
    });
    return { body, fileName: `gestao-${panel.month}.xlsx` };
  }
}
