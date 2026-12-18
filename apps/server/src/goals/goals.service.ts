import { Inject, Injectable } from '@nestjs/common';
import type { GoalsResponse } from '@salesforce/contracts';
import { buildGoalsOverview, managementSalesParts, managementTotal, portfolioSituation } from '@salesforce/domain';
import { ManagementRepository } from '../management/management.repository.js';
import { readManagementRows } from '../management/month-rows.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { MirrorRepository } from '../mirror/mirror.repository.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { PortfolioRepository } from '../management/portfolio.repository.js';
import { GoalsRepository } from './goals.repository.js';

/** Business month (`YYYY-MM`) in America/Sao_Paulo. */
export function businessMonth(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

const soldParts = (amounts: ReturnType<typeof managementTotal>) => ({ ...managementSalesParts(amounts), sold: amounts.monthSales });

/**
 * Goals, realized and positivation of the current month (RF-GOL-1/2). The scope comes from the central policy: a seller sees only their
 * own seller codes, manager and admin see the team inside the customer scope. Every figure is computed by the domain over mirrored data
 * (goal mirror, management-panel summaries for revenue, billed-order mirror for positivation, portfolio); there is no cost, margin or
 * commission here (P-20). The revenue is the panel's own "Vendas do mês" (`readManagementRows`, owner 2026-12-17): the caller gets only
 * the sum of the rows of their sellers, never another panel figure. The billed-order read is not narrowed by seller on purpose: a
 * portfolio customer is positivated by an order of any seller, and the domain only reports the scope's rows.
 */
@Injectable()
export class GoalsService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(GoalsRepository) private readonly goals: GoalsRepository,
    @Inject(PortfolioRepository) private readonly portfolio: PortfolioRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
  ) {}

  async get(user: CurrentUser): Promise<GoalsResponse> {
    const { scope } = await this.policy.accessContext(user);
    const month = businessMonth(this.clock());
    const showTeam = user.role === 'admin' || user.role === 'manager';

    const [goals, goalsSyncedAt, salesSyncedAt, positivationSyncedAt, purchasesSyncedAt, records, sellers] = await Promise.all([
      this.goals.monthGoals(scope, month),
      this.goals.syncedAt(),
      this.management.syncedAt(),
      this.goals.positivationSyncedAt(),
      this.portfolio.syncedAt(),
      // The very same reader as the management panel "Carteira" (owner 2026-12-10: one base for both screens).
      this.portfolio.customers(scope.kind === 'all' ? null : scope.sellerCodes, month),
      showTeam ? this.mirror.listSellers({ scope, active: true }) : Promise.resolve([]),
    ]);
    // Customers that bought in the last 24 months (owner 2026-12-09); before the purchases were ever read there is no such filter.
    // A customer without seller counts in the total and is in no seller row (0 is not a listed seller).
    const portfolioBase = records
      .filter((customer) => purchasesSyncedAt === null || portfolioSituation(customer.history, month) !== null)
      .map((customer) => ({ customerCode: customer.customerCode, sellerCode: customer.sellerCode ?? 0 }));
    // Narrowed to the caller's sellers here, before anything is summed or returned (P-21).
    const salesRows =
      salesSyncedAt === null
        ? null
        : (await readManagementRows(this.management, month)).filter((row) => scope.kind === 'all' || scope.sellerCodes.includes(row.sellerCode));

    const positivationOrders = positivationSyncedAt === null ? null : await this.goals.monthPositivationOrders(month);

    const overview = buildGoalsOverview({
      month,
      sellerCodes: scope.kind === 'all' ? null : scope.sellerCodes,
      goals,
      // The goal is measured by what was INVOICED in the month, without IPI, as in Gestão (owner 2026-12-18); "Vendido" (invoiced + open
      // orders − previous balance) is shown beside it in `salesParts.sold`.
      monthSales: salesRows === null ? null : salesRows.map((row) => ({ sellerCode: row.sellerCode, monthSales: row.figures.invoiced })),
      portfolio: portfolioBase,
      positivationOrders,
    });
    const names = new Map(sellers.map((seller) => [seller.code, seller.name]));
    return {
      month,
      goalsSyncedAt: goalsSyncedAt?.toISOString() ?? null,
      salesSyncedAt: salesSyncedAt?.toISOString() ?? null,
      total: overview.total,
      salesParts: salesRows === null ? null : soldParts(managementTotal(salesRows)),
      bySeller: showTeam
        ? // Only ACTIVE sellers are listed (no "<SEM VENDEDOR>", no inactive code); the total above still counts everything in scope.
          overview.bySeller.filter((row) => names.has(row.sellerCode)).map((row) => ({ ...row, sellerName: names.get(row.sellerCode) ?? null }))
        : [],
    };
  }
}
