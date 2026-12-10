import { randomUUID } from 'node:crypto';
import { DEMO_CONFIGURATION, getDemoDataset } from '@salesforce/sankhya';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { minimumOrderRule, forceConfig } from '@salesforce/db';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let app: CommercialApp;
let customer: number;
let product: number;

/** Negotiation type 2 has a minimum no demo order reaches; type 3 has none. */
const CONFIGURATION = {
  ...DEMO_CONFIGURATION,
  sales: {
    ...DEMO_CONFIGURATION.sales,
    negotiationTypes: DEMO_CONFIGURATION.sales.negotiationTypes.map((type) => (type.code === 2 ? { ...type, minimumOrderValue: '100000' } : type)),
  },
};
const NEGOTIATION_MESSAGE = 'Pedido mínimo de R$ 100.000,00 para esta negociação.';

beforeAll(async () => {
  postgres = await startPostgres();
  app = await startCommercialApp(postgres, opened, { configuration: CONFIGURATION });
  customer = (await app.call('seller1', 'GET', '/customers?pageSize=50')).body.items[0].code;
  const products = (await app.call('manager', 'GET', `/products?customerCode=${customer}&pageSize=100&sellable=true`)).body.items;
  product = products.find((item: { price?: { state: string } }) => item.price?.state === 'priced')?.code ?? products[0].code;
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});
beforeEach(async () => {
  const db = app.database.handle.db;
  await db.delete(minimumOrderRule);
  await db.update(forceConfig).set({ negotiationMinimumAction: 'warn' });
});

const body = (negotiationTypeCode = 3) => ({
  clientRequestId: randomUUID(),
  customerCode: customer,
  negotiationTypeCode,
  freightType: 'FOB',
  carrierCode: getDemoDataset().carriers.find((carrier) => carrier.active)?.code,
  notes: 'teste',
  items: [{ productCode: product, quantity: '1' }],
});
const create = (who: Who, negotiationTypeCode?: number) => app.call(who, 'POST', '/orders', body(negotiationTypeCode));
const blockNegotiation = () => app.call('manager', 'PUT', '/minimum-order/negotiation-action', { negotiationAction: 'block' });
const rule = (sellerCode: number, minimumValue: string, action: 'block' | 'warn') =>
  app.call('manager', 'POST', '/minimum-order/rules', { sellerCode, minimumValue, action });
const ownSellerCode = async (): Promise<number> => (await app.call('seller1', 'GET', '/discount-limits/mine')).body.sellerCode;

describe('minimum order', () => {
  it('starts as warn with no seller rule; only admin and manager configure it', async () => {
    expect((await app.call('seller1', 'GET', '/minimum-order/mine')).body).toEqual({ negotiationAction: 'warn', rule: null });
    expect((await app.call('seller1', 'GET', '/minimum-order')).status).toBe(403);
    expect((await app.call('seller1', 'POST', '/minimum-order/rules', { sellerCode: 0, minimumValue: '10', action: 'block' })).status).toBe(403);
    expect((await rule(0, '10', 'block')).status).toBe(201);
    expect((await rule(0, '20', 'warn')).status).toBe(409);
  });

  it('warn never refuses on the server', async () => {
    await rule(0, '100000', 'warn');
    expect((await create('seller1', 2)).status).toBe(201);
  });

  it('blocks a seller below the negotiation minimum; a type without minimum and a manager are not affected', async () => {
    await blockNegotiation();
    const refused = await create('seller1', 2);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.message).toBe(NEGOTIATION_MESSAGE);
    expect((await create('seller1', 3)).status).toBe(201);
    expect((await create('manager', 2)).status).toBe(201);
  });

  it('the seller rule wins over "Todos os representantes", and both minimums add up in one message', async () => {
    const seller = await ownSellerCode();
    await rule(0, '999999', 'block');
    expect((await create('seller1')).body.message).toBe('Pedido mínimo de R$ 999.999,00.');
    expect((await rule(seller, '1', 'block')).status).toBe(201);
    expect((await create('seller1')).status).toBe(201);
    await app.database.handle.db.delete(minimumOrderRule);
    await rule(seller, '50000', 'block');
    await blockNegotiation();
    expect((await create('seller1', 2)).body.message).toBe(`${NEGOTIATION_MESSAGE} Pedido mínimo de R$ 50.000,00.`);
  });

  it('an old draft below the minimum opens, but cannot be saved nor sent', async () => {
    const draft = await create('seller1');
    expect(draft.status).toBe(201);
    await rule(0, '100000', 'block');
    expect((await app.call('seller1', 'GET', `/orders/${draft.body.id}`)).status).toBe(200);
    const dataset = (await app.call('seller1', 'GET', '/order-entry/configuration')).body.dataset;
    const replaced = await app.call('seller1', 'PUT', `/orders/${draft.body.id}`, {
      ...body(),
      clientRequestId: undefined,
      expectedVersion: draft.body.version,
      expectedDataset: dataset,
    });
    expect(replaced.body.message).toBe('Pedido mínimo de R$ 100.000,00.');
    const sent = await app.call('seller1', 'POST', `/orders/${draft.body.id}/submit`);
    expect(sent.body.message).toBe('Pedido mínimo de R$ 100.000,00.');
  });
});
