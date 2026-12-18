import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../http/app-error.js';
import type { DaysOff, ManagementMonthQuery, ManagementOutlook, ManagementOverdue, ManagementRegionEvolution, ManagementRegionEvolutionQuery, SetDayOffRequest } from '@salesforce/contracts';
import {
  inRegion,
  invoiceLeadTimes,
  isGenericLegacyCustomer,
  managementTotal,
  monthForecast,
  overdueCustomers,
  shiftMonth,
  sumTotals,
} from '@salesforce/domain';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { CalendarRepository } from './calendar.repository.js';
import { ManagementContext } from './context.service.js';
import { InsightRepository } from './insight.repository.js';
import { ManagementRepository } from './management.repository.js';
import { readManagementRows } from './month-rows.js';

const LIST_LIMIT = 200;
const MONTHS_SHOWN = 12;
/** The history the mirror keeps (36 months), for the buying interval. */
const HISTORY_MONTHS = 36;

/** "Deve fechar em", "Já devia ter comprado", state evolution and days off. Access is checked before any read. */
@Injectable()
export class InsightService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(InsightRepository) private readonly repository: InsightRepository,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
    @Inject(CalendarRepository) private readonly calendar: CalendarRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async outlook(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementOutlook> {
    const panel = await this.context.open(user, query);
    const { month } = panel;
    const kept = (sellerCode: number) => panel.selected === null || panel.selected.has(sellerCode);
    const [days, invoices, rows, calendar] = await Promise.all([
      this.repository.days(shiftMonth(month, -1), month),
      this.repository.invoices(shiftMonth(month, 1 - MONTHS_SHOWN), month),
      readManagementRows(this.management, month),
      this.calendar.calendar(),
    ]);
    const valuesOf = (of: string) => days.filter((row) => row.day.startsWith(of) && kept(row.sellerCode)).map((row) => ({ day: row.day, value: row.value }));
    const forecast = monthForecast({
      month,
      today: this.context.today(),
      current: valuesOf(month),
      previous: valuesOf(shiftMonth(month, -1)),
      goal: managementTotal(rows.filter((row) => kept(row.sellerCode))).goal,
      calendar,
    });
    return {
      month,
      forecast: forecast === null ? null : { ...forecast, curve: [...forecast.curve] },
      leadTimes: invoiceLeadTimes(invoices.filter((row) => kept(row.sellerCode))),
    };
  }

  async overdue(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementOverdue> {
    const panel = await this.context.open(user, query);
    const [days, customers] = await Promise.all([
      this.repository.days(shiftMonth(panel.month, 1 - HISTORY_MONTHS), panel.month),
      this.repository.customers(),
    ]);
    const byCode = new Map(
      customers
        .filter((row) => row.active && row.isCustomer && !isGenericLegacyCustomer(row.name, row.tradeName))
        .filter((row) => panel.selected === null || (row.sellerCode !== null && panel.selected.has(row.sellerCode)))
        .map((row) => [row.code, row]),
    );
    const overdue = overdueCustomers(
      days.filter((row) => byCode.has(row.customerCode)),
      panel.referenceDate,
    );
    return {
      total: overdue.length,
      items: overdue.slice(0, LIST_LIMIT).map((item) => {
        const customer = byCode.get(item.customerCode)!;
        const seller = customer.sellerCode === null || customer.sellerCode === 0 ? null : customer.sellerCode;
        return {
          ...item,
          name: customer.tradeName?.trim() || customer.name,
          city: customer.city,
          sellerName: seller === null ? null : (panel.sellers.get(seller)?.name ?? `Vendedor ${seller}`),
        };
      }),
    };
  }

  async regionEvolution(user: CurrentUser, query: ManagementRegionEvolutionQuery): Promise<ManagementRegionEvolution> {
    const panel = await this.context.open(user, query);
    const { month } = panel;
    const from = shiftMonth(month, 1 - MONTHS_SHOWN);
    const [days, customers] = await Promise.all([this.repository.days(from, month), this.repository.customers()]);
    const here = new Set(
      customers
        .filter((row) => inRegion({ state: row.state, city: row.city, neighborhood: row.neighborhood }, { uf: query.uf }))
        .filter((row) => panel.selected === null || (row.sellerCode !== null && panel.selected.has(row.sellerCode)))
        .map((row) => row.code),
    );
    const rows = days.filter((row) => here.has(row.customerCode));
    const totals = (key: (day: string) => string) => {
      const map = new Map<string, string[]>();
      for (const row of rows) map.set(key(row.day), [...(map.get(key(row.day)) ?? []), row.value]);
      return new Map([...map].map(([k, values]) => [k, sumTotals(values)]));
    };
    const byMonth = totals((day) => day.slice(0, 7));
    const byDay = totals((day) => day);
    const historyStart = panel.historyStart;
    return {
      uf: query.uf,
      month,
      months: Array.from({ length: MONTHS_SHOWN }, (_, i) => shiftMonth(from, i))
        .filter((of) => historyStart === null || of >= historyStart)
        .map((of) => ({ month: of, value: byMonth.get(of) ?? '0.00' })),
      days: [...byDay]
        .filter(([day]) => day.startsWith(month))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, value]) => ({ day, value })),
    };
  }

  async daysOff(user: CurrentUser): Promise<DaysOff> {
    this.context.assertAllowed(user);
    return { days: await this.calendar.entries(this.clock()) };
  }

  async setDayOff(user: CurrentUser, day: string, body: SetDayOffRequest): Promise<DaysOff> {
    this.context.assertAllowed(user);
    // "We work on this day" only answers an automatic holiday: on any other day it would say nothing.
    if (body.kind === 'worked' && !this.calendar.isAutomaticHoliday(day)) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'kind', code: 'not_a_holiday', message: 'Este dia não é um feriado automático.' }] } });
    }
    await this.calendar.set(day, body.kind, user.accountId, this.clock());
    await this.audit.record({ action: AUDIT_ACTIONS.dayOffChanged, actorAccountId: user.accountId, detail: { day, kind: body.kind ?? 'removed' } });
    return { days: await this.calendar.entries(this.clock()) };
  }
}
