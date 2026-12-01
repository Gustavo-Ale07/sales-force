import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDb } from '@salesforce/db';
import { convertTargetTopCodes, isQuoteTopCode } from '@salesforce/domain';
import { createApiApp } from '../api/create-app.js';
import { parseApiEnv } from '../config/api-env.js';
import { AccountRepository } from '../iam/account.repository.js';
import { authConfigFromEnv } from '../iam/auth-config.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { createLogger } from '../observability/logger.js';
import { OrdersService } from '../orders/orders.service.js';
import { operatorIdentity } from './operator-identity.js';
import { runMain } from '../process.js';

/**
 * One-shot proof of "Transformar em pedido" (owner ruling 2026-11-30), Sandbox only. Runs inside the API container (the role that
 * enqueues) with the real `OrdersService` and no HTTP listener. Nothing here bypasses a control: it calls the same service methods
 * the routes call, as a real seller account of the installation, and the worker delivers to the Sandbox as always.
 *
 *   node dist/cli/order-convert-proof.js plan                                   (report only: actor, quote TOP, targets, sample customer and lines)
 *   node dist/cli/order-convert-proof.js --apply send [--customer N --products A,B]
 *       creates a quote (2 lines), sends it and waits until it has an ERP number; prints the order id and NUNOTA
 *   node dist/cli/order-convert-proof.js --apply convert <orderId> <topCode> [<clientRequestId>]
 *       calls convertQuote and waits for the new note; repeat with the SAME clientRequestId to test idempotency
 *
 * `--customer 1531 --products A,B` pins the customer and the two products. Owner rule 2026-12-01: convert does NOT reprice; the new note is
 * priced by Sankhya and the order then adopts its VLRUNIT / VLRDESC (the `force(...)` lines are the numbers the Force holds).
 *
 * Writing needs --apply AND SF_DEPLOY_ENVIRONMENT=staging + SF_ERP_ENVIRONMENT=sandbox in the runtime (as order-edit-proof). The
 * Sankhya side is read separately (SELECT) by the operator. Prints identifiers and results only: never tokens, cookies or secrets.
 */

const POLL_MS = 3000;
const WAIT_MS = 180_000;

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && (args[i - 1] === '--customer' || args[i - 1] === '--products')));
  const phase = positional[0];
  if (phase !== 'plan' && phase !== 'send' && phase !== 'convert') {
    process.stderr.write('usage: node dist/cli/order-convert-proof.js [--apply] plan | send [--customer N --products A,B] | convert <orderId> <topCode> [<clientRequestId>]\n');
    process.exitCode = 2;
    return;
  }
  if (phase !== 'plan' && !apply) {
    process.stderr.write('refused: this phase writes; pass --apply\n');
    process.exitCode = 2;
    return;
  }
  if (apply && (process.env.SF_DEPLOY_ENVIRONMENT !== 'staging' || process.env.SF_ERP_ENVIRONMENT !== 'sandbox')) {
    process.stderr.write('refused: --apply runs only when SF_DEPLOY_ENVIRONMENT=staging and SF_ERP_ENVIRONMENT=sandbox\n');
    process.exitCode = 2;
    return;
  }
  const operator = operatorIdentity(process.env);
  const env = parseApiEnv(process.env);
  const handle = createDb(env.DATABASE_URL.reveal(), { max: 12, applicationName: 'order-convert-proof' });
  const app = await createApiApp({
    logger: createLogger({ level: 'error', service: 'order-convert-proof' }),
    db: handle,
    auth: authConfigFromEnv(env),
    dataset: env.dataset,
    readinessCacheTtlMs: env.READINESS_CACHE_TTL_MS,
    eventStreamEnabled: false,
    orderEnqueueEnabled: env.ERP_ORDER_ENQUEUE_ENABLED,
    customerEnqueueEnabled: false,
    customerEditEnabled: false,
    customerConfirmWait: { timeoutMs: 1000 },
    profilePhotoErpWriteEnabled: false,
    trustProxy: env.TRUST_PROXY,
  });
  try {
    await app.init();
    const orders = app.get(OrdersService, { strict: false });
    const policy = app.get(PolicyService, { strict: false });
    const accounts = app.get(AccountRepository, { strict: false });
    const dataset = env.dataset;
    if (dataset === null) throw new Error('the installation declares no dataset identity');
    const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> => (await handle.pool.query(sql, params)).rows as T[];

    // Actor: a real, active seller account with a seller link (the order is then in its own scope, as for a seller using the site).
    const sellerAccounts = await q<{ id: string; username: string; display_name: string }>(
      "select id, email as username, display_name from account where role = 'seller' and status = 'active' order by created_at",
    );
    let actor: CurrentUser | null = null;
    for (const row of sellerAccounts) {
      const sellerCodes = await accounts.sellerCodesOf(row.id);
      if (sellerCodes.length === 0) continue;
      actor = { accountId: row.id, username: row.username, displayName: row.display_name, role: 'seller', sellerCodes, sessionId: 'order-convert-proof', sessionExpiresAt: new Date(Date.now() + 3_600_000), channel: 'web' };
      break;
    }
    if (actor === null) throw new Error('no active seller account with a seller link');
    const sales = (await policy.accessContext(actor)).configuration.sales;
    const quoteTop = sales.quotationTopCode;
    const targets = convertTargetTopCodes(sales);
    const names = Object.fromEntries((sales.topLabels ?? []).map((l) => [l.code, l.label]));
    out(`operator=${operator} actor=${actor.username} sellers=${actor.sellerCodes.join(',')} quoteTop=${String(quoteTop)} targets=${targets.map((t) => `${t}:${names[t] ?? '?'}`).join(' | ')}`);

    // A known-good shape: the customer, negotiation type, freight and lines of this seller's latest SENT order.
    const sample = await q<{ id: string; customer_code: number; negotiation_type_code: number | null; freight_type: string | null; carrier_code: number | null }>(
      `select o.id, o.customer_code, o.negotiation_type_code, o.freight_type, o.carrier_code from sales_order o
        where o.status = 'sent' and o.erp_number is not null and o.seller_code = any($1) and (select count(*) from sales_order_item i where i.order_id = o.id) >= 2
        order by o.updated_at desc limit 1`,
      [actor.sellerCodes],
    );

    if (phase === 'plan') {
      const lines = sample[0] === undefined ? [] : await q<{ product_code: number }>('select product_code from sales_order_item where order_id = $1 order by line_no limit 2', [sample[0].id]);
      out(sample[0] === undefined ? 'sample: none (pass --customer and --products to send)' : `sample: customer=${sample[0].customer_code} negotiation=${String(sample[0].negotiation_type_code)} freight=${String(sample[0].freight_type)} products=${lines.map((l) => l.product_code).join(',')}`);
      return;
    }

    const waitFor = async (orderId: string, ready: (row: { status: string; erp_number: number | null; top_code: number | null }) => boolean): Promise<{ status: string; erp_number: number | null; top_code: number | null; version: number }> => {
      const until = Date.now() + WAIT_MS;
      for (;;) {
        const [row] = await q<{ status: string; erp_number: number | null; top_code: number | null; version: number }>('select status, erp_number::int as erp_number, top_code, version from sales_order where id = $1', [orderId]);
        if (row === undefined) throw new Error('order not found');
        if (ready(row)) return row;
        if (Date.now() > until) return row;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    };

    // Owner rule 2026-12-01: print what the Force holds per line (unit price, net line) and the order total, so the operator can compare
    // them with TGFITE.VLRUNIT / TGFCAB.VLRNOTA before and after a convert.
    const showLines = async (label: string, orderId: string): Promise<void> => {
      const lines = await q<{ line_no: number; product_code: number; quantity: string; unit_list_price: string | null; discount_percent: string; estimated_line_total: string | null }>(
        'select line_no, product_code, quantity::text as quantity, unit_list_price::text as unit_list_price, discount_percent::text as discount_percent, estimated_line_total::text as estimated_line_total from sales_order_item where order_id = $1 order by line_no',
        [orderId],
      );
      const [head] = await q<{ estimated_total: string }>('select estimated_total::text as estimated_total from sales_order where id = $1', [orderId]);
      out(`${label} total=${String(head?.estimated_total)} lines: ${lines.map((l) => `#${l.line_no} prod=${l.product_code} qty=${l.quantity} vlrunit=${String(l.unit_list_price)} desc%=${l.discount_percent} net=${String(l.estimated_line_total)}`).join(' | ')}`);
    };

    if (phase === 'send') {
      const customerCode = flag(args, '--customer') !== undefined ? Number(flag(args, '--customer')) : sample[0]?.customer_code;
      const productsArg = flag(args, '--products');
      let products: number[] = productsArg === undefined ? [] : productsArg.split(',').map(Number);
      if (products.length === 0 && sample[0] !== undefined) {
        products = (await q<{ product_code: number }>('select product_code from sales_order_item where order_id = $1 order by line_no limit 2', [sample[0].id])).map((l) => l.product_code);
      }
      if (customerCode === undefined || products.length < 2 || quoteTop === null || quoteTop === undefined) throw new Error('need a customer and 2 products (pass --customer and --products), and a quotation TOP');
      // Volume proofs (test notes only): `--count N` items per order and `--burst M` orders created and submitted together.
      const itemCount = flag(args, '--count') !== undefined ? Number(flag(args, '--count')) : 2;
      const burst = flag(args, '--burst') !== undefined ? Number(flag(args, '--burst')) : 1;
      const createOne = () =>
        orders.create(actor, {
          clientRequestId: randomUUID(),
          expectedDataset: dataset,
          customerCode,
          topCode: quoteTop,
          carrierCode: sample[0]?.carrier_code ?? null,
          freightType: (sample[0]?.freight_type as 'CIF' | 'FOB' | 'SEM_FRETE' | null | undefined) ?? 'SEM_FRETE',
          negotiationTypeCode: sample[0]?.negotiation_type_code ?? null,
          notes: null,
          items: products.slice(0, itemCount).map((productCode) => ({ productCode, quantity: '1' })),
        });
      if (burst > 1) {
        const startedAt = Date.now();
        const ids = (await Promise.all(Array.from({ length: burst }, createOne))).map((c) => c.order.id);
        // Several sellers submitting at nearly the same time: a few at once (the pool of this process is small), the rest right behind.
        const queue = [...ids];
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
              try {
                await orders.submit(actor, id);
              } catch (error) {
                out(`submit failed for ${id}: ${error instanceof Error ? error.message : String(error)}`);
              }
            }
          }),
        );
        out(`burst submitted=${ids.length} in ${Date.now() - startedAt} ms`);
        const finished = await Promise.all(ids.map((id) => waitFor(id, (row) => row.status === 'sent' && row.erp_number !== null)));
        const numbers = finished.map((f) => f.erp_number);
        out(`burst done in ${Date.now() - startedAt} ms: sent=${finished.filter((f) => f.status === 'sent').length}/${ids.length} notes=${numbers.join(',')}`);
        out(`burst other statuses: ${finished.filter((f) => f.status !== 'sent').map((f) => f.status).join(',') || 'none'}`);
        return;
      }
      const created = await createOne();
      const id = created.order.id;
      out(`created order=${id} top=${String(created.order.topCode)} status=${created.order.status} version=${created.order.version}`);
      const submitted = await orders.submit(actor, id);
      out(`submit status=${submitted.status}`);
      const done = await waitFor(id, (row) => row.status === 'sent' && row.erp_number !== null);
      out(`after send: order=${id} status=${done.status} nunota=${String(done.erp_number)} top=${String(done.top_code)} version=${done.version}`);
      await showLines('force(after send)', id);
      return;
    }

    // convert
    const orderId = positional[1];
    const topCode = Number(positional[2]);
    const requestId = positional[3] ?? randomUUID();
    if (orderId === undefined || !Number.isInteger(topCode)) throw new Error('convert needs <orderId> <topCode>');
    const [before] = await q<{ status: string; erp_number: number | null; top_code: number | null; version: number }>('select status, erp_number::int as erp_number, top_code, version from sales_order where id = $1', [orderId]);
    if (before === undefined) throw new Error('order not found');
    out(`before: order=${orderId} status=${before.status} nunota=${String(before.erp_number)} top=${String(before.top_code)} version=${before.version} isQuote=${String(isQuoteTopCode(before.top_code, sales))} requestId=${requestId}`);
    await showLines('force(before convert)', orderId);
    try {
      const detail = await orders.convertQuote(actor, orderId, { clientRequestId: requestId, expectedVersion: before.version, expectedDataset: dataset, topCode });
      out(`convert answered: status=${detail.status} top=${String(detail.topCode)} topName=${String(detail.topName)} canConvert=${String(detail.canConvert)}`);
    } catch (error) {
      const e = error as { code?: string; details?: { reason?: string } };
      out(`convert refused: code=${String(e.code ?? 'error')} reason=${String(e.details?.reason ?? '')} message=${error instanceof Error ? error.message.slice(0, 200) : ''}`);
      return;
    }
    const done = await waitFor(orderId, (row) => (row.status === 'sent' && row.erp_number !== before.erp_number && row.erp_number !== null) || row.status === 'rejected' || (before.erp_number === null && row.top_code === topCode));
    out(`after convert: order=${orderId} status=${done.status} nunota=${String(done.erp_number)} top=${String(done.top_code)} version=${done.version}`);
    await showLines('force(after convert)', orderId);
    const [last] = await q<{ status: string; last_error_class: string | null; last_error_message: string | null }>(
      "select status, last_error_class, left(coalesce(last_error_message,''), 300) as last_error_message from integration_outbox where aggregate_id = $1 order by created_at desc limit 1",
      [orderId],
    );
    if (last !== undefined) out(`outbox(last): status=${last.status} errorClass=${String(last.last_error_class)} message=${String(last.last_error_message)}`);
  } finally {
    await app.close();
    await handle.close();
  }
}

runMain('order-convert-proof', main);
