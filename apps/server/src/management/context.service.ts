import { Inject, Injectable } from '@nestjs/common';
import type { ManagementRef } from '@salesforce/contracts';
import { displayName, managementCalendar } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { canUseManagementPanel } from '../iam/management-access.js';
import { CLOCK, MANAGEMENT_PANEL_LOGINS, type Clock } from '../platform/tokens.js';
import { ManagementRepository } from './management.repository.js';

/** Business day (`YYYY-MM-DD`) in America/Sao_Paulo. */
export function businessDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export interface PanelSellerIdentity {
  readonly sellerCode: number;
  readonly name: string;
  readonly region: string | null;
  readonly supervisor: ManagementRef | null;
  readonly group: ManagementRef | null;
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, 'pt-BR');

function options(refs: readonly (ManagementRef | null)[]): ManagementRef[] {
  const unique = new Map<number, ManagementRef>();
  for (const ref of refs) if (ref !== null) unique.set(ref.code, ref);
  return [...unique.values()].sort(byName);
}

/** What every tab of the panel shares: access, the selected month, who the sellers are and the group/supervisor filter. */
@Injectable()
export class ManagementContext {
  constructor(
    @Inject(ManagementRepository) private readonly repository: ManagementRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MANAGEMENT_PANEL_LOGINS) private readonly logins: readonly string[] | null,
  ) {}

  /** Call before any read of panel data. */
  assertAllowed(user: CurrentUser): void {
    if (!canUseManagementPanel(user, this.logins)) throw new AppError('forbidden');
  }

  today(): string {
    return businessDay(this.clock());
  }

  async open(user: CurrentUser, query: { month?: string; group?: number; supervisor?: number }) {
    this.assertAllowed(user);
    const today = this.today();
    const month = query.month ?? today.slice(0, 7);
    const historyStart = await this.repository.historyStart();
    const calendar = managementCalendar(month, today, historyStart);
    if (!calendar.availableMonths.includes(month)) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'month', code: 'month_unavailable', message: 'Mês fora do período disponível.' }] } });
    }
    const [records, inactive] = await Promise.all([this.repository.sellers(), this.repository.inactiveSellers()]);
    const sellers = new Map<number, PanelSellerIdentity>(
      [...records.entries()].map(([sellerCode, record]) => {
        const ref = (code: number | null, name: string | null) => (code === null || name === null ? null : { code, name: displayName(name) });
        return [
          sellerCode,
          {
            sellerCode,
            name: displayName(record.userName ?? record.nickname),
            region: record.regionName === null ? null : displayName(record.regionName),
            supervisor: ref(record.supervisorCode, record.supervisorName),
            group: ref(record.groupCode, record.groupName),
          },
        ];
      }),
    );
    const filtering = query.group !== undefined || query.supervisor !== undefined;
    const selected = filtering
      ? new Set(
          [...sellers.values()]
            .filter((s) => (query.group === undefined || s.group?.code === query.group) && (query.supervisor === undefined || s.supervisor?.code === query.supervisor))
            .map((s) => s.sellerCode),
        )
      : null;
    return {
      month,
      historyStart,
      availableMonths: calendar.availableMonths,
      referenceDate: calendar.referenceDate,
      groupOptions: options([...sellers.values()].map((s) => s.group)),
      supervisorOptions: options([...sellers.values()].filter((s) => !inactive.has(s.sellerCode)).map((s) => s.supervisor)),
      /**
       * Whether a seller has a row in a per-representative table: the active ones, and an inactive one only when it has
       * something to show in the selected month (so the rows still add up). Totals always keep everyone.
       */
      listed: (sellerCode: number, hasValue: boolean): boolean => hasValue || !inactive.has(sellerCode),
      /** Every seller of the ERP register, by code. */
      sellers,
      /** Seller codes the filter keeps; null = no filter. */
      selected,
    };
  }
}
