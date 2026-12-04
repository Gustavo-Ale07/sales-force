import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/observability/logger.js';
import { EXTERNAL_ORDERS_EVERY_MS as MIRROR_EVERY_MS } from '../../src/integration/external-order-mirror.service.js';
import { EXTERNAL_ORDERS_EVERY_MS, OrderStatusCycle } from '../../src/worker/order-status-cycle.js';

const logger = createLogger({ level: 'silent', service: 'test' });

function pool() {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return Promise.resolve({ rows: [{ locked: true }] });
    },
    release: () => undefined,
  };
  return { queries, db: { pool: { connect: () => Promise.resolve(client), query: (sql: string, params: unknown[]) => (queries.push({ sql, params }), Promise.resolve({ rows: [] })) } } as never };
}
const run = (updated: number) => ({ checked: 1, updated });
const idle = () => ({ runOnce: vi.fn().mockResolvedValue(run(0)), runReleaseOnce: vi.fn().mockResolvedValue(run(0)), runStageOnce: vi.fn().mockResolvedValue(run(0)) });
const notifies = (queries: { sql: string }[]) => queries.filter((q) => q.sql.includes('pg_notify')).length;

describe('OrderStatusCycle external orders step', () => {
  it('uses the same 5 minute period as the mirror declares', () => {
    expect(EXTERNAL_ORDERS_EVERY_MS).toBe(5 * 60_000);
    expect(MIRROR_EVERY_MS).toBe(EXTERNAL_ORDERS_EVERY_MS);
  });

  it('runs on the first cycle and again only after 5 minutes (injected clock)', async () => {
    const { db } = pool();
    const external = { runOnce: vi.fn().mockResolvedValue(run(0)) };
    let now = 10_000_000;
    const cycle = new OrderStatusCycle({ db, status: idle(), logger, external, now: () => new Date(now) });
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(1);
    now += 30_000;
    await cycle.runCycle();
    now += 4 * 60_000; // 4m30s since the last read
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(1);
    now += 30_000; // exactly 5 min
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(2);
    now += 299_999;
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(2);
    now += 1;
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(3);
  });

  it('its updated > 0 alone sends ONE content-free NOTIFY; updated 0 sends none', async () => {
    const { queries, db } = pool();
    const external = { runOnce: vi.fn().mockResolvedValueOnce(run(3)).mockResolvedValue(run(0)) };
    let now = 20_000_000;
    const cycle = new OrderStatusCycle({ db, status: idle(), logger, external, now: () => new Date(now) });
    await cycle.runCycle();
    expect(notifies(queries)).toBe(1);
    const notify = queries.find((q) => q.sql.includes('pg_notify'))!;
    expect(notify.params).toEqual(['sf_events', '{"topic":"orders"}']);
    now += 5 * 60_000;
    await cycle.runCycle();
    expect(external.runOnce).toHaveBeenCalledTimes(2);
    expect(notifies(queries)).toBe(1);
  });

  it('without an external pass the cycle is unchanged and a failing external pass keeps the next tick alive', async () => {
    const { queries, db } = pool();
    expect(await new OrderStatusCycle({ db, status: idle(), logger }).runCycle()).toBe(true);
    expect(notifies(queries)).toBe(0);

    const external = { runOnce: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(run(0)) };
    let now = 30_000_000;
    const cycle = new OrderStatusCycle({ db, status: idle(), logger, external, now: () => new Date(now) });
    expect(await cycle.runCycle()).toBe(false); // logged, never thrown
    now += 30_000;
    expect(await cycle.runCycle()).toBe(true); // not busy-locked after the failure
  });
});

describe('OrderStatusCycle immediate notification sweep', () => {
  it('runs the sweep right after a pass changed an order, never when nothing changed, and survives a failing sweep', async () => {
    const { db } = pool();
    const onOrdersChanged = vi.fn().mockResolvedValue(undefined);
    const status = { runOnce: vi.fn().mockResolvedValue(run(0)), runReleaseOnce: vi.fn().mockResolvedValue(run(0)), runStageOnce: vi.fn().mockResolvedValueOnce(run(1)).mockResolvedValue(run(0)) };
    const cycle = new OrderStatusCycle({ db, status, logger, onOrdersChanged, now: () => new Date(30_000_000) });
    await cycle.runCycle();
    expect(onOrdersChanged).toHaveBeenCalledTimes(1);
    await cycle.runCycle();
    expect(onOrdersChanged).toHaveBeenCalledTimes(1);

    const failing = vi.fn().mockRejectedValue(new Error('sweep down'));
    const status2 = { runOnce: vi.fn().mockResolvedValue(run(0)), runReleaseOnce: vi.fn().mockResolvedValue(run(0)), runStageOnce: vi.fn().mockResolvedValue(run(2)) };
    const cycle2 = new OrderStatusCycle({ db, status: status2, logger, onOrdersChanged: failing, now: () => new Date(31_000_000) });
    await expect(cycle2.runCycle()).resolves.toBe(true);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
