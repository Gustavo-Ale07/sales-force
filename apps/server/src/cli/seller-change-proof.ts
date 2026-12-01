import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDb } from '@salesforce/db';
import { createApiApp } from '../api/create-app.js';
import { parseApiEnv } from '../config/api-env.js';
import { authConfigFromEnv } from '../iam/auth-config.js';
import type { CurrentUser } from '../iam/current-user.js';
import { createLogger } from '../observability/logger.js';
import { CustomerSellerChangeService } from '../customers/customer-seller-change.service.js';
import { runMain } from '../process.js';

/**
 * One-shot proof of the seller change of a customer (owner item 7, 2026-12-01), Sandbox only. Runs inside the API container with the real
 * `CustomerSellerChangeService` (the same one the routes call), as a real active manager/admin account; the worker delivers the change to
 * the Sandbox (TGFPAR.CODVEND) as always. The operator reads TGFPAR by SELECT before and after.
 *
 *   node dist/cli/seller-change-proof.js --apply change <customerCode,...> <sellerCode>      (prints the batch id)
 *   node dist/cli/seller-change-proof.js --apply undo <batchId> [<customerCode,...>]
 *   node dist/cli/seller-change-proof.js status <batchId>
 *
 * Writing needs --apply AND SF_DEPLOY_ENVIRONMENT=staging + SF_ERP_ENVIRONMENT=sandbox. Prints identifiers and states only.
 */

const POLL_MS = 3000;
const WAIT_MS = 120_000;

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const positional = args.filter((a) => !a.startsWith('--'));
  const phase = positional[0];
  if (phase !== 'change' && phase !== 'undo' && phase !== 'status') {
    process.stderr.write('usage: node dist/cli/seller-change-proof.js [--apply] change <customers> <sellerCode> | undo <batchId> [<customers>] | status <batchId>\n');
    process.exitCode = 2;
    return;
  }
  if (phase !== 'status' && !apply) {
    process.stderr.write('refused: this phase writes; pass --apply\n');
    process.exitCode = 2;
    return;
  }
  if (apply && (process.env.SF_DEPLOY_ENVIRONMENT !== 'staging' || process.env.SF_ERP_ENVIRONMENT !== 'sandbox')) {
    process.stderr.write('refused: --apply runs only when SF_DEPLOY_ENVIRONMENT=staging and SF_ERP_ENVIRONMENT=sandbox\n');
    process.exitCode = 2;
    return;
  }
  const env = parseApiEnv(process.env);
  const handle = createDb(env.DATABASE_URL.reveal(), { max: 4, applicationName: 'seller-change-proof' });
  const app = await createApiApp({
    logger: createLogger({ level: 'error', service: 'seller-change-proof' }),
    db: handle,
    auth: authConfigFromEnv(env),
    dataset: env.dataset,
    readinessCacheTtlMs: env.READINESS_CACHE_TTL_MS,
    eventStreamEnabled: false,
    orderEnqueueEnabled: false,
    customerEnqueueEnabled: env.ERP_CUSTOMER_ENQUEUE_ENABLED,
    customerEditEnabled: env.ERP_CUSTOMER_EDIT_ENABLED,
    customerConfirmWait: { timeoutMs: 1000 },
    profilePhotoErpWriteEnabled: false,
    trustProxy: env.TRUST_PROXY,
  });
  try {
    await app.init();
    const service = app.get(CustomerSellerChangeService, { strict: false });
    const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> => (await handle.pool.query(sql, params)).rows as T[];
    const [row] = await q<{ id: string; email: string; display_name: string; role: 'manager' | 'admin' }>(
      "select id, email, display_name, role from account where role in ('manager','admin') and status = 'active' order by (role = 'admin') desc, created_at limit 1",
    );
    if (row === undefined) throw new Error('no active manager/admin account');
    const actor: CurrentUser = {
      accountId: row.id,
      username: row.email,
      displayName: row.display_name,
      role: row.role,
      sellerCodes: [],
      sessionId: 'seller-change-proof',
      sessionExpiresAt: new Date(Date.now() + 3_600_000),
      channel: 'web',
    };
    out(`actor role=${row.role} editEnabled=${String(env.ERP_CUSTOMER_EDIT_ENABLED)}`);

    const waitDone = async (batchId: string): Promise<void> => {
      const until = Date.now() + WAIT_MS;
      for (;;) {
        const view = await service.get(actor, batchId);
        const states = view.items.map((i) => `${i.customerCode}:${i.fromSellerCode}->${i.toSellerCode}:${i.state}`);
        out(`batch ${batchId} ${states.join(' ')}`);
        if (view.items.every((i) => i.state !== 'pending') || Date.now() > until) return;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    };

    if (phase === 'status') {
      await waitDone(positional[1] as string);
      return;
    }
    if (phase === 'change') {
      const customerCodes = (positional[1] ?? '').split(',').map(Number);
      const sellerCode = Number(positional[2]);
      const clientRequestId = randomUUID();
      await service.change(actor, { clientRequestId, customerCodes, sellerCode });
      out(`change requested batch=${clientRequestId}`);
      await waitDone(clientRequestId);
      return;
    }
    const clientRequestId = randomUUID();
    const customerCodes = positional[2] === undefined ? undefined : positional[2].split(',').map(Number);
    await service.undo(actor, positional[1] as string, { clientRequestId, ...(customerCodes === undefined ? {} : { customerCodes }) });
    out(`undo requested batch=${clientRequestId}`);
    await waitDone(clientRequestId);
  } finally {
    await app.close();
    await handle.close();
  }
}

runMain('seller-change-proof', main);
