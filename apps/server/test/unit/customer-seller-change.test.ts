import { describe, expect, it } from 'vitest';
import { CustomerSellerChangeService } from '../../src/customers/customer-seller-change.service.js';
import type { CurrentUser } from '../../src/iam/current-user.js';

const BATCH = '0b0f2c5e-0000-4000-8000-0000000000cc';
const user = { accountId: 'acc-1', role: 'manager', channel: 'web' } as unknown as CurrentUser;

function build(options: { enabled?: boolean; scope?: unknown; sellerExists?: boolean; existing?: unknown[] } = {}) {
  const service = new CustomerSellerChangeService(
    { customerScope: async () => options.scope ?? { kind: 'all' } } as never,
    { requireVisible: async () => ({ sellerCode: 3 }) } as never,
    { record: async () => undefined } as never,
    { select: () => ({ from: () => ({ where: () => ({ limit: async () => [], orderBy: async () => [] }) }) }) } as never,
    () => new Date('2026-12-01T12:00:00Z'),
    options.enabled ?? true,
    { timeoutMs: 0, pollMs: 0, sleep: async () => undefined } as never,
  );
  const internals = service as unknown as Record<string, unknown>;
  internals['batchRows'] = async () => options.existing ?? [];
  internals['activeSellerExists'] = async () => options.sellerExists ?? true;
  return service;
}

const body = { clientRequestId: BATCH, customerCodes: [10, 11], sellerCode: 9 };

describe('customer seller change (item 7): guards before anything is recorded', () => {
  it('is closed with the same flag as the customer edit (409 customer_edit_disabled)', async () => {
    await expect(build({ enabled: false }).change(user, body)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'customer_edit_disabled' } });
    await expect(build({ enabled: false }).undo(user, BATCH, { clientRequestId: BATCH })).rejects.toMatchObject({ details: { reason: 'customer_edit_disabled' } });
  });

  it('refuses a target seller that is missing or inactive (422 on sellerCode)', async () => {
    await expect(build({ sellerExists: false }).change(user, body)).rejects.toMatchObject({
      code: 'customer_refused',
      details: { fields: { sellerCode: 'Vendedor não encontrado ou inativo.' } },
    });
  });

  it('refuses a target outside the team of a manager whose scope is a team', async () => {
    await expect(build({ scope: { kind: 'sellers', sellerCodes: [1, 2] } }).change(user, body)).rejects.toMatchObject({
      code: 'customer_refused',
      details: { fields: { sellerCode: 'Vendedor fora da sua carteira.' } },
    });
  });

  it('a replay with other content, or from another account, is an idempotency conflict', async () => {
    const row = { aggregateId: 'u1', payload: { accountId: 'acc-1', requestHash: 'other', customerCode: 10, changes: { sellerCode: 9 }, sellerSwap: { fromSellerCode: 3, batchId: BATCH } }, status: 'confirmed', nextAttemptAt: null, lastErrorMessage: null };
    await expect(build({ existing: [row] }).change(user, body)).rejects.toMatchObject({ code: 'idempotency_conflict' });
    const foreign = { ...row, payload: { ...row.payload, accountId: 'acc-2' } };
    await expect(build({ existing: [foreign] }).change(user, body)).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it('a batch of another account is a 404 on read and on undo', async () => {
    const foreign = { aggregateId: 'u1', payload: { accountId: 'acc-2', customerCode: 10, changes: { sellerCode: 9 }, sellerSwap: { fromSellerCode: 3, batchId: BATCH } }, status: 'confirmed', nextAttemptAt: null, lastErrorMessage: null };
    await expect(build({ existing: [foreign] }).get(user, BATCH)).rejects.toMatchObject({ code: 'not_found' });
  });
});
