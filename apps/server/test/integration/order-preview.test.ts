import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { DEMO_ACCOUNT_EMAILS, getDemoDataset } from '@salesforce/sankhya';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** The public PDF link of an order, against real PostgreSQL: it opens for its own order only, while its owner still has access. */
const dataset = getDemoDataset();

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer: number;

const sql = (text: string, params: unknown[] = []) => ctx.database.handle.pool.query(text, params);

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  customer = dataset.customers.find((c) => c.sellerCode === 103 && c.active && !c.blocked && c.priceTableCode === 21)!.code;
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});
beforeEach(async () => {
  await sql('delete from sales_order');
  await sql('delete from auth_throttle');
  await sql('update erp_customer set seller_code = 103 where code = $1', [customer]);
  await sql(`update account set status = 'active' where email = $1`, [DEMO_ACCOUNT_EMAILS.seller1]);
});

async function seedOrder(erpNumber: number): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, negotiation_type_code, client_request_id, config_version_id, dataset_origin, erp_environment, external_origin_id, erp_number, estimated_total, created_at, updated_at, origin)
     VALUES ($1, $2, 103, $3, 'sent', 2, $4, $5, 'sankhya', 'sandbox', $7, $6, '1000.00', now(), now(), 'seller')`,
    [id, customer, ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.seller1], randomUUID(), ctx.accounts.configVersionId, erpNumber, id],
  );
  await sql(
    `INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, unit, quantity, price_state, unit_list_price, estimated_line_total)
     VALUES ($1, $2, 1, 1001, 'Parafuso sextavado', 'UN', '10', 'priced', 100, '1000.00')`,
    [randomUUID(), id],
  );
  return id;
}

async function linkOf(orderId: string): Promise<string> {
  const created = await ctx.call('seller1', 'POST', `/orders/${orderId}/preview-link`);
  expect(created.status).toBe(201);
  return created.body.path as string;
}

/** The customer: no session, no server code. */
const open = (path: string) => ctx.app.inject({ method: 'GET', url: path, headers: { 'x-server-code': NO_SERVER_CODE } });

/** The words printed in the PDF (pdfkit writes them as hex strings inside compressed streams). */
function textOf(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  let text = '';
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try {
      content = inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const line of content.split('\n')) {
      for (const hex of line.matchAll(/<([0-9a-f]+)>/g)) text += Buffer.from(hex[1]!, 'hex').toString('latin1');
      text += ' ';
    }
  }
  return text;
}

describe('public order PDF link', () => {
  it('opens with a valid token, showing its own order and the neutral situation', async () => {
    const first = await seedOrder(9601);
    const second = await seedOrder(9602);
    await sql(
      `insert into sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at) values ($1, 9601, 'barred', 'Barrado', 'h', now(), now())`,
      [first],
    );
    const firstPath = await linkOf(first);
    const secondPath = await linkOf(second);

    const answer = await open(firstPath);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers['content-type']).toContain('application/pdf');
    const words = textOf(answer.rawPayload);
    expect(words).toContain('9601');
    expect(words).not.toContain('9602');
    expect(words).toContain('Em análise');
    expect(words).not.toContain('Barrado');
    expect(textOf((await open(secondPath)).rawPayload)).toContain('9602');
  });

  it('does not open with an expired or altered token', async () => {
    const path = await linkOf(await seedOrder(9603));
    const altered = path.slice(0, -1) + (path.endsWith('A') ? 'B' : 'A');
    expect((await open(altered)).statusCode).toBe(404);
    await sql(`update order_preview_link set created_at = '2000-01-01', expires_at = '2000-01-08'`);
    expect((await open(path)).statusCode).toBe(404);
  });

  it('a token never opens another order: with its own order gone it opens nothing', async () => {
    const first = await seedOrder(9604);
    const firstPath = await linkOf(first);
    await linkOf(await seedOrder(9605));
    await sql('delete from sales_order where id = $1', [first]);
    expect((await open(firstPath)).statusCode).toBe(404);
  });

  it('does not open once the seller lost access to the customer or was deactivated', async () => {
    const path = await linkOf(await seedOrder(9606));
    await sql('update erp_customer set seller_code = 999 where code = $1', [customer]);
    expect((await open(path)).statusCode).toBe(404);
    await sql('update erp_customer set seller_code = 103 where code = $1', [customer]);
    expect((await open(path)).statusCode).toBe(200);
    await sql(`update account set status = 'disabled' where email = $1`, [DEMO_ACCOUNT_EMAILS.seller1]);
    expect((await open(path)).statusCode).toBe(404);
  });
});
