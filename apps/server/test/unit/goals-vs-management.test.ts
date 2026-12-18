import { invoicedWeeksFromDocuments, orderBalancesFromDocuments, type CustomerScope, type PanelDocument } from '@salesforce/domain';
import { describe, expect, it } from 'vitest';
import { GoalsService } from '../../src/goals/goals.service.js';
import type { GoalsRepository } from '../../src/goals/goals.repository.js';
import type { CurrentUser } from '../../src/iam/current-user.js';
import type { PolicyService } from '../../src/iam/policy.service.js';
import type { CalendarRepository } from '../../src/management/calendar.repository.js';
import type { CustomersService } from '../../src/management/customers.service.js';
import { ManagementService } from '../../src/management/management.service.js';
import type { ManagementRepository } from '../../src/management/management.repository.js';
import type { PortfolioRepository } from '../../src/management/portfolio.repository.js';
import type { MirrorRepository } from '../../src/mirror/mirror.repository.js';
import type { AuditService } from '../../src/iam/audit.service.js';

/**
 * Início and Gestão must show the same sales figure (owner 2026-12-17): both services run over the same panel summaries here, built
 * from documents that cover an earlier month's order billed now, a partly billed order and an invoice without an order.
 */
const NOW = new Date('2026-12-17T12:00:00Z');
let id = 0;
const document = (sellerCode: number, date: string, amount: string, extra: Partial<PanelDocument> = {}): PanelDocument => ({
  documentId: ++id,
  number: id,
  sellerCode,
  customerCode: 1,
  date,
  month: date.slice(0, 7),
  weekStart: '2026-12-14',
  amount,
  orderId: null,
  fromEarlier: false,
  billedMonth: null,
  ...extra,
});

const invoiced = [
  // Seller 10: a note of an order of November (fromEarlier), a note that billed part of a December order, a note without order.
  document(10, '2026-12-03', '500.00', { orderId: 900, fromEarlier: true }),
  document(10, '2026-12-05', '300.00', { orderId: 901 }),
  document(10, '2026-12-08', '120.00'),
  // Seller 20: one plain invoice.
  document(20, '2026-12-09', '1000.00', { orderId: 902 }),
  // No seller: counts in the team total only.
  document(0, '2026-12-10', '7.00'),
];
const orders = [
  // The November order billed in December (deducted as previous balance) and another of November still open.
  document(10, '2026-11-20', '500.00', { billedMonth: '2026-12' }),
  document(10, '2026-11-25', '80.00'),
  // The part still open of the partly billed December order.
  document(10, '2026-12-05', '200.00'),
  document(20, '2026-12-11', '45.50'),
];

const panel = {
  async syncedAt() {
    return NOW;
  },
  async historyStart() {
    return '2026-10';
  },
  async sales() {
    return invoicedWeeksFromDocuments(invoiced);
  },
  async orders() {
    return orderBalancesFromDocuments(orders);
  },
  async frozen() {
    return null;
  },
  async goals() {
    return [{ sellerCode: 10, month: '2026-12', revenueTarget: '2000.00', quantityTarget: '0', scope: 'general' as const }];
  },
  async sellers() {
    return new Map();
  },
  async inactiveSellers() {
    return new Set<number>();
  },
} as unknown as ManagementRepository;

function goalsFor(scope: CustomerScope) {
  const policy = { accessContext: async () => ({ scope }) } as unknown as PolicyService;
  const mirror = { listSellers: async () => [{ code: 10 }, { code: 20 }].map((s) => ({ ...s, name: `V${s.code}`, active: true })) } as unknown as MirrorRepository;
  const goals = {
    monthGoals: async () => [{ sellerCode: 10, month: '2026-12', revenueTarget: '2000.00', quantityTarget: '0', scope: 'general' as const }].filter((g) => scope.kind === 'all' || scope.sellerCodes.includes(g.sellerCode)),
    syncedAt: async () => NOW,
    positivationSyncedAt: async () => null,
  } as unknown as GoalsRepository;
  const portfolio = { syncedAt: async () => null, customers: async () => [] } as unknown as PortfolioRepository;
  return new GoalsService(policy, mirror, goals, portfolio, () => NOW, panel);
}

const manager = { accountId: 'm', role: 'manager', username: 'm' } as unknown as CurrentUser;
const seller = { accountId: 's', role: 'seller', username: 's' } as unknown as CurrentUser;

describe('Início and Gestão show the same month sales', () => {
  const management = new ManagementService(panel, {} as AuditService, () => NOW, null, {} as CustomersService, {} as CalendarRepository);

  it('the team total of the manager is the Gestão total', async () => {
    const gestao = await management.month(manager, {});
    const home = await goalsFor({ kind: 'all' }).get(manager);
    // 500 + 300 + 120 + 1000 + 7 invoiced, plus 80 + 200 + 45.50 open, minus 580 that came over from November.
    expect(gestao.total.monthSales).toBe('1672.50');
    // The goal is measured by what was invoiced (owner 2026-12-18); "Vendido" (month sales) sits beside it.
    expect(home.total.revenue.realized).toBe(gestao.total.invoiced);
    expect(home.salesParts).toEqual({ invoiced: '1927.00', openOrders: '325.50', previousBalance: '580.00', sold: gestao.total.monthSales });
    // Same percentage of the goal in Início and in Gestão.
    expect(Number(home.total.revenue.percent)).toBeCloseTo(Number(gestao.total.invoicedPercent), 0);
  });

  it('each representative sees exactly their Gestão line and nothing of the others', async () => {
    const gestao = await management.month(manager, {});
    const team = await goalsFor({ kind: 'all' }).get(manager);
    for (const code of [10, 20]) {
      const line = gestao.sellers.find((row) => row.sellerCode === code)!.figures;
      const home = await goalsFor({ kind: 'sellers', sellerCodes: [code] }).get(seller);
      expect(home.total.revenue.realized).toBe(line.invoiced);
      expect(home.salesParts?.sold).toBe(line.monthSales);
      expect(team.bySeller.find((row) => row.sellerCode === code)?.revenue.realized).toBe(line.invoiced);
      expect(home.salesParts?.invoiced).toBe(line.invoiced);
      expect(home.salesParts?.openOrders).toBe(line.openOrders);
      expect(home.bySeller).toEqual([]);
    }
    const own = await goalsFor({ kind: 'sellers', sellerCodes: [10] }).get(seller);
    // 920 invoiced is what the goal is measured by (46 % of 2000); sold = 920 + 280 open − 580 previous = 620 shown beside it.
    expect(own.total.revenue).toEqual({ target: '2000.00', realized: '920.00', percent: '46' });
    expect(own.salesParts?.sold).toBe('620.00');
    expect(JSON.stringify(own)).not.toContain('1045.50');
  });

  it('the Gestão panel stays closed to the representative', async () => {
    await expect(management.month(seller, {})).rejects.toMatchObject({ code: 'forbidden' });
    await expect(management.seller(seller, 10, undefined)).rejects.toMatchObject({ code: 'forbidden' });
  });
});
