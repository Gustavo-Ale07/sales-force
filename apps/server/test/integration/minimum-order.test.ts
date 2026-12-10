import { randomUUID } from 'node:crypto';
import { DEMO_CONFIGURATION, getDemoDataset } from '@salesforce/sankhya';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { minimumOrderRule, forceConfig, erpCity, erpCustomer } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { TEST_ORIGIN } from '../helpers/auth.js';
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
    expect((await app.call('seller1', 'GET', '/minimum-order/mine')).body).toEqual({ negotiationAction: 'warn', rule: null, places: [] });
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
    expect((await create('seller1')).body.message).toBe('Pedido mínimo de R$ 999.999,00 do representante.');
    expect((await rule(seller, '1', 'block')).status).toBe(201);
    expect((await create('seller1')).status).toBe(201);
    await app.database.handle.db.delete(minimumOrderRule);
    await rule(seller, '50000', 'block');
    await blockNegotiation();
    expect((await create('seller1', 2)).body.message).toBe(`${NEGOTIATION_MESSAGE} Pedido mínimo de R$ 50.000,00 do representante.`);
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
    expect(replaced.body.message).toBe('Pedido mínimo de R$ 100.000,00 do representante.');
    const sent = await app.call('seller1', 'POST', `/orders/${draft.body.id}/submit`);
    expect(sent.body.message).toBe('Pedido mínimo de R$ 100.000,00 do representante.');
  });
});

/** Owner 2026-12-10: converting, duplicating, repeating and the customer link check the minimum when the document is created. */
describe('minimum order when a document is created from another', () => {
  const MESSAGE = 'Pedido mínimo de R$ 100.000,00 do representante.';
  const dataset = async () => (await app.call('seller1', 'GET', '/order-entry/configuration')).body.dataset;
  const quotation = async () => {
    const created = await app.call('seller1', 'POST', '/orders', { ...body(), topCode: 9001 });
    expect(created.status).toBe(201);
    return created.body as { id: string; version: number };
  };

  type Send = (accepted: boolean | undefined) => Promise<{ status: number; body: { message?: string; details?: { reason?: string } } }>;
  const field = (accepted: boolean | undefined) => (accepted === undefined ? {} : { belowMinimumAccepted: accepted });
  const paths: Record<string, () => Promise<Send>> = {
    convert: async () => {
      const source = await quotation();
      const expectedDataset = await dataset();
      return (accepted) =>
        app.call('seller1', 'POST', `/orders/${source.id}/convert`, { clientRequestId: randomUUID(), expectedVersion: source.version, expectedDataset, topCode: 9000, ...field(accepted) });
    },
    duplicate: async () => {
      const source = await quotation();
      const expectedDataset = await dataset();
      return (accepted) => app.call('seller1', 'POST', `/orders/${source.id}/duplicate-as-order`, { clientRequestId: randomUUID(), expectedDataset, ...field(accepted) });
    },
    repeat: async () => {
      await quotation();
      const expectedDataset = await dataset();
      return (accepted) => app.call('seller1', 'POST', `/customers/${customer}/orders/repeat-last`, { clientRequestId: randomUUID(), expectedDataset, ...field(accepted) });
    },
  };

  describe.each(Object.keys(paths))('%s', (name) => {
    it('warn: asks only the client that wants to be asked, and goes on once confirmed', async () => {
      const send = await paths[name]!();
      await rule(0, '100000', 'warn');
      const asked = await send(false);
      expect(asked.status).toBe(409);
      expect(asked.body.details?.reason).toBe('minimum_order_warning');
      expect(asked.body.message).toBe(MESSAGE);
      expect((await send(true)).status).toBeLessThan(300);
    });

    it('block: refuses, confirmed or not', async () => {
      const send = await paths[name]!();
      await rule(0, '100000', 'block');
      for (const accepted of [false, true, undefined]) {
        const refused = await send(accepted);
        expect(refused.status).toBe(400);
        expect(refused.body.message).toBe(MESSAGE);
      }
    });
  });

  describe('customer link', () => {
    const open = async () => {
      await app.database.handle.pool.query("delete from sales_order where origin = 'customer_link'");
      await app.database.handle.pool.query('delete from customer_share_link');
      await app.database.handle.pool.query('delete from auth_throttle');
      const created = await app.call('seller1', 'POST', `/customers/${customer}/share-links`);
      expect(created.status).toBe(201);
      const url = `/api/v1/public/share/${created.body.token as string}`;
      const headers = { 'x-server-code': NO_SERVER_CODE, origin: TEST_ORIGIN, 'content-type': 'application/json' };
      const page = JSON.parse((await app.app.inject({ method: 'GET', url, headers: { 'x-server-code': NO_SERVER_CODE } })).body);
      const items = [{ productCode: page.items[0].code as number, quantity: '1' }];
      return async (accepted?: boolean) => {
        const response = await app.app.inject({ method: 'POST', url: `${url}/order`, headers, payload: JSON.stringify({ items, ...field(accepted) }) });
        return { status: response.statusCode, body: JSON.parse(response.body) };
      };
    };

    it('warn: asks the customer first, keeps the link, and receives the order once confirmed', async () => {
      const send = await open();
      await rule(0, '100000', 'warn');
      const asked = await send(false);
      expect(asked.status).toBe(400);
      expect(asked.body.details.issues).toEqual([{ path: 'items', code: 'minimum_order_warning', message: MESSAGE }]);
      expect((await send(true)).body).toEqual({ received: true });
    });

    it('block: refuses with the message and leaves the link usable', async () => {
      const send = await open();
      await rule(0, '100000', 'block');
      const refused = await send(true);
      expect(refused.status).toBe(400);
      expect(refused.body.details.issues).toEqual([{ path: 'items', code: 'minimum_order', message: MESSAGE }]);
      await app.database.handle.db.delete(minimumOrderRule);
      expect((await send(false)).body).toEqual({ received: true });
    });
  });
});

describe('minimum order by city and state', () => {
  beforeAll(async () => {
    const db = app.database.handle.db;
    // The demo customers have no address: one city of the registry is given to the one used here.
    await db.insert(erpCity).values({ code: 900001, name: 'CIDADE MARCADOR', uf: 'ZZ', contentHash: 'x', syncedAt: new Date() }).onConflictDoNothing();
    await db.update(erpCustomer).set({ city: 'CIDADE MARCADOR', state: 'ZZ' }).where(eq(erpCustomer.code, customer));
  });

  const placeOfTheCustomer = async (): Promise<{ state: string; city: string }> => (await app.call('seller1', 'GET', `/customers/${customer}`)).body.registry;
  const place = (values: { scope: 'state' | 'city'; state: string; city?: string; minimumValue: string; action: 'block' | 'warn' }) =>
    app.call('manager', 'POST', '/minimum-order/rules', values);

  it('takes one rule per state and per city of the mirrored registry', async () => {
    const { state, city } = await placeOfTheCustomer();
    expect((await place({ scope: 'state', state, minimumValue: '10', action: 'warn' })).status).toBe(201);
    expect((await place({ scope: 'state', state, minimumValue: '20', action: 'warn' })).status).toBe(409);
    const created = await place({ scope: 'city', state, city, minimumValue: '30', action: 'block' });
    expect(created.body).toMatchObject({ scope: 'city', sellerCode: null, state, city });
    expect((await place({ scope: 'city', state, city, minimumValue: '40', action: 'warn' })).status).toBe(409);
    expect((await place({ scope: 'city', state, city: 'CIDADE QUE NAO EXISTE', minimumValue: '1', action: 'warn' })).status).toBe(400);
    expect((await app.call('manager', 'POST', '/minimum-order/rules', { minimumValue: '1', action: 'warn' })).status).toBe(400);
    expect((await app.call('seller1', 'GET', '/minimum-order/mine')).body.places).toHaveLength(2);
    expect((await app.call('manager', 'GET', '/minimum-order/mine')).body.places).toEqual([]);
  });

  it('blocks a seller by the city rule, which wins over the state; the manager is not limited', async () => {
    const { state, city } = await placeOfTheCustomer();
    await place({ scope: 'state', state, minimumValue: '1', action: 'block' });
    await place({ scope: 'city', state, city, minimumValue: '500000', action: 'block' });
    const refused = await create('seller1');
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.message).toMatch(/^Pedido mínimo de R\$ 500\.000,00 para a cidade de .+\/[A-Z]{2}\.$/);
    expect((await create('manager')).status).toBe(201);
  });
});
