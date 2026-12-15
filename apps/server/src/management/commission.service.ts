import { Inject, Injectable } from '@nestjs/common';
import type { ManagementCommission, ManagementMonthQuery } from '@salesforce/contracts';
import { erpPanelCommission, erpPanelCommissionBilling, syncState, type Database } from '@salesforce/db';
import { commissionPanel } from '@salesforce/domain';
import { eq } from 'drizzle-orm';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { render, type Cell, type Table } from '../imports/tabular.js';
import { DATABASE } from '../platform/tokens.js';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { CommissionRulesRepository } from './commission-rules.repository.js';
import { ManagementContext } from './context.service.js';
import { ManagementRepository } from './management.repository.js';

/**
 * Tab "Comissão". Access is checked by the shared context before any read (manager only, optionally only the listed logins).
 * These tables are read here only: commission never feeds another response or any device sync.
 */
@Injectable()
export class CommissionService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(ManagementRepository) private readonly repository: ManagementRepository,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CommissionRulesRepository) private readonly commissionRules: CommissionRulesRepository,
    @Inject(ForceConfigRepository) private readonly forceConfig: ForceConfigRepository,
  ) {}

  async commission(user: CurrentUser, query: ManagementMonthQuery): Promise<ManagementCommission> {
    const panel = await this.context.open(user, query);
    const [state] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'managementCommission'));
    const syncedAt = state?.at ?? null;

    const first = `${panel.month}-01`;
    const [items, billing, invoiced, lines, open, mirrored, groupNames] =
      syncedAt === null
        ? [[], [], [], [], [], { rules: [] }, new Map<number, string>()]
        : await Promise.all([
            this.db.select().from(erpPanelCommission).where(eq(erpPanelCommission.month, first)),
            this.db.select().from(erpPanelCommissionBilling).where(eq(erpPanelCommissionBilling.month, first)),
            this.repository.sales({ month: panel.month }),
            this.commissionRules.lines('invoice', panel.month),
            this.commissionRules.lines('open', panel.month),
            this.commissionRules.load(),
            this.commissionRules.groupNames(),
          ]);
    const kept = <T extends { sellerCode: number }>(rows: readonly T[]): T[] =>
      rows.filter((row) => panel.selected === null || panel.selected.has(row.sellerCode));
    const figures = commissionPanel({
      items: kept(items),
      billing: kept(billing),
      invoiced,
      lines: kept(lines),
      open: kept(open),
      rules: mirrored.rules,
      groupNames,
      outsideSellerCodes: new Set((await this.forceConfig.commissionOutsideSellers()).codes),
    });

    return {
      month: panel.month,
      availableMonths: panel.availableMonths,
      syncedAt: syncedAt?.toISOString() ?? null,
      referenceDate: panel.referenceDate,
      groupOptions: panel.groupOptions,
      supervisorOptions: panel.supervisorOptions,
      total: figures.total,
      sellers: figures.sellers
        .filter((row) =>
          panel.listed(
            row.sellerCode,
            [row.invoiced, row.conventional, row.promo, row.billing, row.forecast].some((value) => value !== null && Number(value) !== 0),
          ),
        )
        .map(({ sellerCode, ...amounts }) => {
          const identity = panel.sellers.get(sellerCode);
          return {
            sellerCode,
            name: identity?.name ?? (sellerCode === 0 ? 'Sem vendedor' : `Vendedor ${sellerCode}`),
            region: identity?.region ?? null,
            ...amounts,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.sellerCode - b.sellerCode),
    };
  }

  /** The table as the screen shows it, "Geral" first. Audited, without content. */
  async file(user: CurrentUser, query: ManagementMonthQuery): Promise<{ body: Buffer; fileName: string }> {
    const panel = await this.commission(user, query);
    // Spreadsheet cells are numbers so they can be summed; this is output formatting only, no arithmetic happens on them.
    const cell = (value: string | null): Cell => (value === null ? null : Number(value));
    // Sellers with commission outside the Force have blank commission cells (null), same as the screen's "—".
    const billing = panel.sellers.some((seller) => Number(seller.billing ?? 0) !== 0);
    const line = (label: string, region: string | null, amounts: { [K in keyof ManagementCommission['total']]: string | null }, discount: string | null): Cell[] => [
      label,
      region,
      cell(amounts.invoiced),
      cell(discount),
      cell(amounts.conventional),
      cell(amounts.promo),
      ...(billing ? [cell(amounts.billing)] : []),
      cell(amounts.payable),
      cell(amounts.forecast),
    ];
    const table: Table = {
      sheet: 'Comissão',
      headers: ['Representante', 'Região', 'Faturado', 'Desconto médio', 'Convencional', 'Promo', ...(billing ? ['Faturamento'] : []), 'A pagar', 'Previsto'],
      rows: [
        line('Geral', null, panel.total, null),
        ...panel.sellers.map((seller) => line(seller.name, seller.region, seller, seller.averageDiscountPercent)),
      ],
      widths: [32, 18, 14, 16, 14, 14, ...(billing ? [14] : []), 14, 14],
    };
    const body = await render(table, 'xlsx');
    await this.audit.record({
      action: AUDIT_ACTIONS.dataExported,
      actorAccountId: user.accountId,
      detail: { resource: 'management_commission', format: 'xlsx', rows: panel.sellers.length, month: panel.month, channel: user.channel },
    });
    return { body, fileName: `gestao-comissao-${panel.month}.xlsx` };
  }
}
