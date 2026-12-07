import { RequestBudget } from '@salesforce/sankhya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/observability/logger.js';
import { REALIZED_DEBOUNCE_MS, REALIZED_ENTITIES, REALIZED_MIN_INTERVAL_MS, RealizedRefresh } from '../../src/sync/realized-refresh.js';

const logger = createLogger({ level: 'silent', service: 'test' });

/** A mirror whose reads take 1 s and that records how many ran at the same time. */
function mirror(outcomes: ('completed' | 'skipped_locked' | 'fail')[] = []) {
  const calls: string[] = [];
  let active = 0;
  let maxActive = 0;
  const run = vi.fn(async (entity: string) => {
    calls.push(entity);
    maxActive = Math.max(maxActive, (active += 1));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    active -= 1;
    const outcome = outcomes.shift() ?? 'completed';
    if (outcome === 'fail') throw new Error('erp down');
    return { entity, outcome, stats: null };
  });
  return { calls, run: run as never, maxActive: () => maxActive };
}

const make = (source: ReturnType<typeof mirror>, over: Partial<ConstructorParameters<typeof RealizedRefresh>[0]> = {}) => {
  const notify = vi.fn().mockResolvedValue(undefined);
  return { notify, refresh: new RealizedRefresh({ mirror: { run: source.run }, entities: REALIZED_ENTITIES, logger, notify, ...over }) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('RealizedRefresh', () => {
  it('coalesces changes that arrive together into one read of the two entities, then tells the clients once', async () => {
    const source = mirror();
    const { refresh, notify } = make(source);
    for (let i = 0; i < 5; i += 1) refresh.request();
    await vi.advanceTimersByTimeAsync(REALIZED_DEBOUNCE_MS - 1);
    expect(source.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(source.calls).toEqual(['saleOrderTotals', 'positivationOrders']);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('a change during the read schedules exactly one more, spaced and never in parallel', async () => {
    const source = mirror();
    const { refresh } = make(source);
    refresh.request();
    await vi.advanceTimersByTimeAsync(REALIZED_DEBOUNCE_MS + 500);
    refresh.request();
    refresh.request();
    await vi.advanceTimersByTimeAsync(REALIZED_MIN_INTERVAL_MS - 1_000);
    expect(source.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(source.calls).toHaveLength(4);
    expect(source.maxActive()).toBe(1);
  });

  it('a failure is only logged, and an entity locked elsewhere is read again later', async () => {
    const failing = mirror(['fail', 'fail']);
    const a = make(failing);
    a.refresh.request();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(failing.calls).toHaveLength(2);
    expect(a.notify).not.toHaveBeenCalled();

    const locked = mirror(['skipped_locked']);
    const b = make(locked);
    b.refresh.request();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(locked.calls).toHaveLength(4);
  });

  it('waits while the request window is full, and does nothing without entities or after stop', async () => {
    const source = mirror();
    const budget = new RequestBudget(1, { windowMs: 30_000 });
    await budget.charge();
    const { refresh } = make(source, { budget });
    refresh.request();
    await vi.advanceTimersByTimeAsync(REALIZED_DEBOUNCE_MS);
    expect(source.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(source.calls).toHaveLength(2);

    const idle = mirror();
    make(idle, { entities: [] }).refresh.request();
    const stopped = make(idle).refresh;
    stopped.request();
    await stopped.stop();
    stopped.request();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(idle.calls).toEqual([]);
  });
});
