import { createHash } from 'node:crypto';
import { erpCustomer } from '@salesforce/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** The customer ficha shows the address the ERP mirror holds (erp_customer): detail and list carry `registry` (synthetic values). */

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
const CODE = 7296;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await ctx.database.handle.db.insert(erpCustomer).values({
    code: CODE,
    name: 'ENDERECO SINTETICO LTDA',
    active: true,
    isCustomer: true,
    blockedRaw: 'N',
    sellerCode: 103,
    street: 'Rua GEORGE OHM',
    addressNumber: '206',
    complement: 'TORRE A SALA 141 E 142',
    postalCode: '04576020',
    city: 'Sao Paulo',
    state: 'SP',
    neighborhood: 'CIDADE MONCOES',
    contentHash: createHash('sha256').update(String(CODE)).digest('hex'),
    syncedAt: new Date('2026-11-20T00:00:00.000Z'),
  });
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const expected = {
  postalCode: '04576020',
  street: 'Rua GEORGE OHM',
  number: '206',
  complement: 'TORRE A SALA 141 E 142',
  neighborhood: 'CIDADE MONCOES',
  city: 'Sao Paulo',
  state: 'SP',
};

describe('customer registry address comes from the ERP mirror', () => {
  it('detail carries the mirrored address, with the state', async () => {
    const res = await ctx.call('manager', 'GET', `/customers/${CODE}`);
    expect(res.status).toBe(200);
    expect(res.body.registry).toMatchObject(expected);
  });

  it('list (the device source) carries the same address', async () => {
    const res = await ctx.call('manager', 'GET', `/customers?search=${CODE}&pageSize=10`);
    const item = (res.body.items as Json[]).find((c) => c.code === CODE);
    expect(item?.registry).toMatchObject(expected);
  });
});
