import { portfolioHistory } from '@salesforce/domain';
import type { PortfolioRepository } from '../../src/management/portfolio.repository.js';
import type { ManagementRepository } from '../../src/management/management.repository.js';
import type { CustomerScope } from '@salesforce/domain';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/http/app-error.js';
import { GoalsService, businessMonth } from '../../src/goals/goals.service.js';
import type { GoalsRepository } from '../../src/goals/goals.repository.js';
import type { CurrentUser } from '../../src/iam/current-user.js';
import type { PolicyService } from '../../src/iam/policy.service.js';
import type { MirrorRepository } from '../../src/mirror/mirror.repository.js';

const NOW = new Date('2026-11-26T15:00:00Z');

function user(role: 'seller' | 'manager' | 'admin'): CurrentUser {
  return { accountId: 'a', role } as unknown as CurrentUser;
}

function build(scope: CustomerScope | AppError, options: { synced?: boolean; positivationSynced?: boolean; members?: number[] | null; orders?: { customerCode: number; sellerCode: number; month: string; orderNumber: number }[] } = {}) {
  const synced = options.synced ?? true;
  const positivationSynced = options.positivationSynced ?? true;
  // Customers of the 24-month portfolio (the management "Carteira" base); null = purchases never read (no filter).
  const members = options.members === undefined ? null : options.members;
  const orders = options.orders ?? [
    { customerCode: 1, sellerCode: 10, month: '2026-11', orderNumber: 100 },
    { customerCode: 3, sellerCode: 20, month: '2026-11', orderNumber: 101 },
  ];
  const seen = { goalScope: undefined as CustomerScope | undefined, portfolioScope: undefined as CustomerScope | undefined, sellersListed: 0, sellersActiveFilter: undefined as boolean | undefined };
  const policy = {
    async accessContext() {
      if (scope instanceof AppError) throw scope;
      return { configuration: {}, configVersionId: 'v', scope };
    },
  } as unknown as PolicyService;
  const mirror = {
    async portfolioCustomers(s: CustomerScope) {
      seen.portfolioScope = s;
      return [
        { customerCode: 1, sellerCode: 10 },
        { customerCode: 2, sellerCode: 10 },
        { customerCode: 3, sellerCode: 20 },
      ].filter((c) => s.kind === 'all' || s.sellerCodes.includes(c.sellerCode));
    },
    async listSellers(input?: { active?: boolean }) {
      seen.sellersListed += 1;
      seen.sellersActiveFilter = input?.active;
      return [
        { code: 10, name: 'Ana', active: true },
        { code: 20, name: 'Bruno', active: true },
        { code: 30, name: '<SEM VENDEDOR>', active: false },
      ].filter((seller) => input?.active === undefined || seller.active === input.active);
    },
  } as unknown as MirrorRepository;
  const goals = {
    async monthGoals(s: CustomerScope) {
      seen.goalScope = s;
      return [
        { sellerCode: 10, month: '2026-11', revenueTarget: '1000.00', quantityTarget: '50.000000' },
        { sellerCode: 20, month: '2026-11', revenueTarget: '2000.00', quantityTarget: '0.000000' },
        { sellerCode: 30, month: '2026-11', revenueTarget: '500.00', quantityTarget: '0.000000' },
      ].filter((g) => s.kind === 'all' || s.sellerCodes.includes(g.sellerCode));
    },
    async syncedAt() {
      return synced ? new Date('2026-11-26T10:00:00Z') : null;
    },
    async positivationSyncedAt() {
      return positivationSynced ? new Date('2026-11-26T03:30:00Z') : null;
    },
    async monthPositivationOrders() {
      return orders;
    },
  } as unknown as GoalsRepository;
  // The management panel's reader: a member bought this month; `members` null = the purchases were never read.
  const portfolio = {
    async syncedAt() {
      return members === null ? null : new Date('2026-11-26T03:00:00Z');
    },
    async customers(sellerCodes: readonly number[] | null) {
      const live = await mirror.portfolioCustomers(sellerCodes === null ? { kind: 'all' } : { kind: 'sellers', sellerCodes: [...sellerCodes] });
      return live.map((customer) => ({
        ...customer,
        history: portfolioHistory(members?.includes(customer.customerCode) ? [{ month: '2026-11-01', amount: '1', documents: 1 }] : []),
      }));
    },
  } as unknown as PortfolioRepository;
  // The management-panel summaries: what each seller invoiced in the month.
  const management = {
    async syncedAt() {
      return synced ? new Date('2026-11-26T03:15:00Z') : null;
    },
    async sales() {
      return [
        { sellerCode: 10, month: '2026-11', weekStart: '2026-11-23', invoiced: '250.00', invoicedFromEarlier: '0' },
        { sellerCode: 20, month: '2026-11', weekStart: '2026-11-23', invoiced: '500.00', invoicedFromEarlier: '0' },
      ];
    },
    async orders() {
      return [];
    },
    async frozen() {
      return null;
    },
    async goals() {
      return [];
    },
  } as unknown as ManagementRepository;
  const service = new GoalsService(policy, mirror, goals, portfolio, () => NOW, management);
  return { service, seen };
}

describe('GoalsService (unit)', () => {
  it('a seller sees only the own goal, realized and positivation, with no team rows', async () => {
    const { service, seen } = build({ kind: 'sellers', sellerCodes: [10] });
    const result = await service.get(user('seller'));
    expect(seen.goalScope).toEqual({ kind: 'sellers', sellerCodes: [10] });
    expect(seen.sellersListed).toBe(0);
    expect(result.month).toBe('2026-11');
    expect(result.total.revenue).toEqual({ target: '1000.00', realized: '250.00', percent: '25' });
    expect(result.total.positivation).toEqual({ positivated: 1, total: 2, percent: '50' });
    expect(result.bySeller).toEqual([]);
  });

  it('a manager or admin sees the team inside the scope, with seller names', async () => {
    const { service, seen } = build({ kind: 'all' });
    const result = await service.get(user('manager'));
    expect(result.total.revenue.target).toBe('3500.00');
    expect(seen.sellersActiveFilter).toBe(true);
    expect(result.total.revenue.realized).toBe('750.00');
    expect(result.total.positivation).toEqual({ positivated: 2, total: 3, percent: '66.7' });
    expect(result.bySeller.map((row) => [row.sellerCode, row.sellerName])).toEqual([
      [10, 'Ana'],
      [20, 'Bruno'],
    ]);
  });

  it('never shows cost, margin or commission fields', async () => {
    const { service } = build({ kind: 'all' });
    const json = JSON.stringify(await service.get(user('admin')));
    expect(json).not.toMatch(/cost|margin|commission|custo|margem|comiss/i);
  });

  it('without a sales-history sync the realized is unavailable, never zero, while positivation still comes from the order mirror', async () => {
    const { service } = build({ kind: 'all' }, { synced: false });
    const result = await service.get(user('admin'));
    expect(result.salesSyncedAt).toBeNull();
    expect(result.total.revenue.realized).toBeNull();
    expect(result.total.positivation).toEqual({ positivated: 2, total: 3, percent: '66.7' });
  });

  it('positivation uses the same base as the management Carteira: only customers that bought in the last 24 months (owner 2026-12-09)', async () => {
    const { service } = build({ kind: 'sellers', sellerCodes: [10] }, { members: [1] });
    const result = await service.get(user('seller'));
    expect(result.total.positivation).toEqual({ positivated: 1, total: 1, percent: '100' });
  });

  it('without a billed-order sync the positivation is unavailable, never zero', async () => {
    const { service } = build({ kind: 'all' }, { positivationSynced: false });
    const result = await service.get(user('admin'));
    expect(result.total.positivation).toBeNull();
  });

  it('a synced mirror with no billed order in the month shows positivation 0, not missing data', async () => {
    const { service } = build({ kind: 'sellers', sellerCodes: [10] }, { orders: [] });
    const result = await service.get(user('seller'));
    expect(result.total.positivation).toEqual({ positivated: 0, total: 2, percent: '0' });
  });

  it('an order of another seller positivates the portfolio customer of the scope', async () => {
    const { service } = build({ kind: 'sellers', sellerCodes: [10] }, { orders: [{ customerCode: 2, sellerCode: 20, month: '2026-11', orderNumber: 7 }] });
    const result = await service.get(user('seller'));
    expect(result.total.positivation).toEqual({ positivated: 1, total: 2, percent: '50' });
  });

  it('a refusal from the policy (seller without link) propagates and nothing is read', async () => {
    const refusal = new AppError('no_seller_scope');
    const { service, seen } = build(refusal);
    await expect(service.get(user('seller'))).rejects.toBe(refusal);
    expect(seen.goalScope).toBeUndefined();
  });

  it('the business month follows America/Sao_Paulo', () => {
    expect(businessMonth(new Date('2026-12-01T01:00:00Z'))).toBe('2026-11');
    expect(businessMonth(new Date('2026-12-01T03:00:00Z'))).toBe('2026-12');
  });
});
