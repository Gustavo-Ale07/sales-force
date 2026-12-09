import { erpCustomer, erpPanelItemSale, erpPanelProductName, erpPanelPurchaseMonth, erpPanelSeller, erpProduct, syncState } from '@salesforce/db';
import { ManagementCustomersSchema, ManagementProductsSchema, type ManagementDetail } from '@salesforce/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Owner rulings 2026-12-09: the generic legacy customer is in no portfolio number, the "used to buy per month" is the total of the
 * 12 months ending at the last purchase divided by 12, and product names fall back to `erp_panel_product_name`. Clock 2026-09.
 */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let seller: number;

const get = (who: Who, url: string) => ctx.call(who, 'GET', url);
const LONG_NAME = 'PRODUTO COM DESCRICAO MUITO LONGA PARA PROVAR QUE O SERVIDOR NAO CORTA O TEXTO DO PRODUTO NA CURVA ABC DA GESTAO';

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  seller = (await get('seller1', '/auth/session')).body.account.sellerCodes[0] as number;
  const customer = (code: number, name: string, tradeName: string | null = null) => ({
    code,
    contentHash: `h${code}`,
    name,
    tradeName,
    sellerCode: seller,
    active: true,
    isCustomer: true,
    syncedAt,
  });
  await db.insert(erpCustomer).values([
    customer(995001, 'REAL UM'), // at risk, last purchase 2026-05
    customer(995003, 'REAL DOIS'), // stopped, single purchase 2026-01
    customer(995004, 'REAL TRES'), // at risk, last purchase 2026-06
    customer(995002, 'CLIENTE NAO IDENTIFICADO - LEGADO'), // generic, at risk
    customer(995005, 'CADASTRO 5', 'Cliente Não Identificado'), // generic by trade name, new this month
  ]);
  const buy = (customerCode: number, month: string, amount: string) => ({ customerCode, month: `${month}-01`, amount, documents: 1, syncedAt });
  await db.insert(erpPanelPurchaseMonth).values([
    // 3 of the 12 months of 2025-06..2026-05: (600 + 1200 + 600) / 12 = 200.00; 2025-05 is outside the window.
    buy(995001, '2025-05', '50000.00'),
    buy(995001, '2025-09', '600.00'),
    buy(995001, '2026-02', '1200.00'),
    buy(995001, '2026-05', '600.00'),
    buy(995003, '2026-01', '1200.00'), // 1200 / 12 = 100.00
    buy(995004, '2026-06', '1800.00'), // 150.00
    buy(995002, '2026-05', '99999.00'),
    buy(995005, '2026-09', '88888.00'),
  ]);
  await db.insert(erpPanelSeller).values([{ sellerCode: seller, nickname: 'PRIMEIRO', syncedAt }]);
  await db.insert(syncState).values(
    ['managementPurchases', 'managementInvoiced', 'managementOrders', 'managementSellers'].map((entity) => ({
      entity,
      status: 'succeeded' as const,
      lastSuccessAt: syncedAt,
      lastAttemptAt: syncedAt,
      rowCount: 1,
    })),
  );

  const mirror = { contentHash: 'x', syncedAt };
  await db.insert(erpProduct).values([
    { code: 995503, description: 'DESCRICAO DO CATALOGO', groupCode: null, usageCode: 'R', active: true, ...mirror },
  ]);
  await db.insert(erpPanelProductName).values([
    { productCode: 995501, name: LONG_NAME, syncedAt },
    { productCode: 995503, name: 'NOME DA TABELA AUXILIAR', syncedAt },
  ]);
  const sale = (productCode: number, amount: string) => ({ month: '2026-09-01', sellerCode: seller, customerCode: 995001, productCode, amount, syncedAt });
  await db.insert(erpPanelItemSale).values([sale(995501, '700.00'), sale(995502, '200.00'), sale(995503, '100.00')]);
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('generic legacy customer', () => {
  it('is in no number, list or detail of the portfolio', async () => {
    const { status, body } = await get('manager', '/management/customers');
    expect(status).toBe(200);
    expect(ManagementCustomersSchema.safeParse(body).success).toBe(true);
    expect(body.counts).toEqual({ active: 0, atRisk: 2, stopped: 1, total: 3 });
    expect(body.newCustomers.value).toBe(0);
    expect(body.movement.at(-1)).toMatchObject({ newCustomers: 0 });
    expect(JSON.stringify(body)).not.toContain('995002');
    expect(JSON.stringify(body)).not.toContain('995005');
    for (const card of ['atRisk', 'stopped', 'newCustomers', 'reactivated', 'servedCustomers']) {
      const detail = await get('manager', `/management/detail?card=${card}`);
      expect(detail.status, card).toBe(200);
      expect(JSON.stringify(detail.body), card).not.toMatch(/99500[25]|NAO IDENTIFICADO|Identificado/i);
    }
    expect(((await get('manager', '/management/detail?card=servedCustomers')).body as ManagementDetail).total).toBe('0');
    const mine = await get('seller1', '/portfolio/mine');
    expect(mine.body.counts.total).toBe(3);
    expect(JSON.stringify(mine.body)).not.toContain('995002');
  });
});

describe('what the customer used to buy per month', () => {
  it('is the total of the 12 months ending at the last purchase divided by 12, per line and in the total', async () => {
    const { body } = await get('manager', '/management/customers');
    const value = (code: number, list: { items: { customerCode: number; value: string }[] }) => list.items.find((item) => item.customerCode === code)?.value;
    expect(value(995001, body.atRiskList)).toBe('200.00');
    expect(value(995004, body.atRiskList)).toBe('150.00');
    expect(value(995003, body.stoppedList)).toBe('100.00');
    for (const list of [body.atRiskList, body.stoppedList]) {
      const cents = list.items.reduce((sum: number, item: { value: string }) => sum + Math.round(Number(item.value) * 100), 0);
      expect(cents).toBe(Math.round(Number(list.value) * 100));
    }
    expect(body.atRiskList.value).toBe('350.00');
    expect(body.stoppedList.value).toBe('100.00');
  });
});

describe('product names', () => {
  it('uses the catalogue, else the auxiliary table whole, else the code', async () => {
    const { status, body } = await get('manager', '/management/products');
    expect(status).toBe(200);
    expect(ManagementProductsSchema.safeParse(body).success).toBe(true);
    const name = (code: number) => body.items.find((item: { productCode: number }) => item.productCode === code)?.name;
    expect(name(995501)).toBe(LONG_NAME);
    expect(name(995502)).toBe('995502');
    expect(name(995503)).toBe('DESCRICAO DO CATALOGO');
    const labels = new Set<string>();
    for (const abc of ['A', 'B', 'C']) {
      const detail = (await get('manager', `/management/detail?card=abc${abc}`)).body as ManagementDetail;
      for (const item of detail.items) labels.add(`${item.label}`);
    }
    expect(labels.has(LONG_NAME)).toBe(true);
    expect(labels.has('995502')).toBe(true);
  });
});
