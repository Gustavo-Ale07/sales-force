import { describe, expect, it } from 'vitest';
import { BUDGET_CIRCUIT_OPEN_CODE, BUDGET_EXHAUSTED_CODE, RequestBudget, budgetedTransport, isBudgetExhaustedError } from '../src/request-budget.js';

function clock() {
  const state = { now: 0 };
  return {
    state,
    now: () => state.now,
    sleep: async (ms: number) => {
      state.now += ms;
    },
  };
}

describe('RequestBudget (time window, pacing, circuit breaker)', () => {
  it('the window refills with time: no restart needed', async () => {
    const c = clock();
    const budget = new RequestBudget(3, { windowMs: 1000, maxWaitMs: 0, now: c.now, sleep: c.sleep });
    await budget.charge();
    await budget.charge();
    await budget.charge();
    expect(budget.exhausted).toBe(true);
    await expect(budget.charge()).rejects.toMatchObject({ code: BUDGET_EXHAUSTED_CODE, kind: 'temporary' });
    c.state.now += 1001;
    expect(budget.exhausted).toBe(false);
    await expect(budget.charge()).resolves.toBeUndefined();
  });

  it('pacing waits for a slot instead of refusing, and never exceeds the limit per window', async () => {
    const c = clock();
    const budget = new RequestBudget(2, { windowMs: 1000, maxWaitMs: 5000, now: c.now, sleep: c.sleep });
    const times: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      await budget.charge();
      times.push(c.state.now);
    }
    for (let i = 2; i < times.length; i += 1) expect((times[i] as number) - (times[i - 2] as number)).toBeGreaterThanOrEqual(1000);
  });

  it('the circuit breaker opens for one looping command and leaves the others alone', async () => {
    const c = clock();
    const budget = new RequestBudget(1000, { windowMs: 60_000, repeatLimit: 5, now: c.now, sleep: c.sleep });
    for (let i = 0; i < 5; i += 1) await budget.charge('loop');
    await expect(budget.charge('loop')).rejects.toMatchObject({ code: BUDGET_CIRCUIT_OPEN_CODE });
    await expect(budget.charge('other')).resolves.toBeUndefined();
    try {
      await budget.charge('loop');
    } catch (error) {
      expect(isBudgetExhaustedError(error)).toBe(true);
    }
  });

  it('the transport only counts requests made inside run()', async () => {
    const budget = new RequestBudget(1, { windowMs: 60_000, maxWaitMs: 0 });
    const inner = async () => ({ status: 200, headers: {}, body: '' });
    const transport = budgetedTransport(inner as never);
    await transport({} as never);
    await transport({} as never);
    expect(budget.used).toBe(0);
    await budget.run(async () => {
      await transport({} as never);
      await expect(transport({} as never)).rejects.toMatchObject({ code: BUDGET_EXHAUSTED_CODE });
    }, 'cmd');
    expect(budget.used).toBe(1);
  });
});
