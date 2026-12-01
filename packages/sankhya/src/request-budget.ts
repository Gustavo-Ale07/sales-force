import { AsyncLocalStorage } from 'node:async_hooks';
import { SankhyaGatewayError } from './errors.js';
import type { HttpTransport } from './real/transport.js';

/** Stable error code of a refused request; the order delivery parks the row on it (M3). */
export const BUDGET_EXHAUSTED_CODE = 'request_budget_exhausted';
/** Stable error code of the circuit breaker: one command repeating requests abnormally. */
export const BUDGET_CIRCUIT_OPEN_CODE = 'request_circuit_open';

/**
 * Requests allowed per window. Sankhya's own limit is 1,000 requests/minute PER CLIENT (all of the customer's
 * integrations share it), so the Force keeps well below it (about 30%): 300 per minute.
 */
export const DEFAULT_LIVE_REQUEST_BUDGET = 300;
export const DEFAULT_REQUEST_WINDOW_MS = 60_000;
/** One command (one outbox row) never needs more than this many requests inside a window; beyond it, it is looping. */
export const DEFAULT_REPEAT_LIMIT = 60;
/** A request waits at most this long for a free slot (pacing); a longer wait is refused and the row is retried later. */
export const DEFAULT_MAX_PACING_WAIT_MS = 20_000;

export interface RequestBudgetOptions {
  readonly windowMs?: number;
  /** Requests of ONE command (`run(fn, key)`) inside the window before the breaker opens. */
  readonly repeatLimit?: number;
  readonly maxWaitMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface Active {
  readonly budget: RequestBudget;
  readonly key: string | undefined;
}

const active = new AsyncLocalStorage<Active>();

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * M3: a time-window cap on the HTTP requests the order delivery makes to Sankhya. It counts every request made while
 * `run()` is on the call stack (token, origin lookups, includes, confirmations, rereads), whatever its outcome.
 *
 *  - Pacing: when the window is full the request WAITS for the oldest one to leave the window (up to `maxWaitMs`);
 *    nothing is lost, the delivery is only slower. Past the maximum wait it is refused locally (no network) and the
 *    caller retries later. The window refills with time: no restart is ever needed.
 *  - Circuit breaker: one command (the `key` given to `run`) that issues more than `repeatLimit` requests inside the
 *    window is looping by error; its requests are refused until the window forgets them. Other commands go on.
 *
 * Reads of the mirror sync run outside `run()` and are not counted. The state lives in memory.
 */
export class RequestBudget {
  private readonly stamps: number[] = [];
  private readonly perKey = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly repeatLimit: number;
  private readonly maxWaitMs: number;
  private readonly clock: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private reserved = 0;

  constructor(readonly limit: number, options: RequestBudgetOptions = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('The request budget must be a positive integer.');
    this.windowMs = options.windowMs ?? DEFAULT_REQUEST_WINDOW_MS;
    this.repeatLimit = options.repeatLimit ?? DEFAULT_REPEAT_LIMIT;
    this.maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_PACING_WAIT_MS;
    this.clock = options.now ?? Date.now;
    this.sleep = options.sleep ?? realSleep;
  }

  /** Requests inside the current window. */
  get used(): number {
    this.prune();
    return this.stamps.length;
  }

  /** The window is full right now (it frees by itself). */
  get exhausted(): boolean {
    return this.used >= this.limit;
  }

  /** How long until the window has room again (0 when it has). */
  get retryInMs(): number {
    this.prune();
    if (this.stamps.length < this.limit) return 0;
    const oldest = this.stamps[this.stamps.length - this.limit] as number;
    return Math.max(0, oldest + this.windowMs - this.clock());
  }

  run<T>(fn: () => Promise<T>, key?: string): Promise<T> {
    return active.run({ budget: this, key }, fn);
  }

  /** @internal Called by `budgetedTransport` before each request. Waits for a slot (pacing) or throws. */
  async charge(key?: string): Promise<void> {
    for (;;) {
      this.prune();
      if (key !== undefined) this.checkBreaker(key);
      if (this.stamps.length + this.reserved < this.limit) break;
      const wait = Math.max(1, this.retryInMs || 1);
      if (wait > this.maxWaitMs) {
        throw new SankhyaGatewayError('temporary', {
          code: BUDGET_EXHAUSTED_CODE,
          message: `The Sankhya request window (${this.limit} per ${Math.round(this.windowMs / 1000)}s) is full; the request was not sent and is retried when the window frees.`,
          retryAfterMs: wait,
        });
      }
      await this.sleep(wait);
    }
    const at = this.clock();
    this.stamps.push(at);
    if (key !== undefined) {
      const list = this.perKey.get(key) ?? [];
      list.push(at);
      this.perKey.set(key, list);
    }
  }

  private checkBreaker(key: string): void {
    const list = this.perKey.get(key);
    if (list !== undefined && list.length >= this.repeatLimit) {
      throw new SankhyaGatewayError('temporary', {
        code: BUDGET_CIRCUIT_OPEN_CODE,
        message: `The same command made ${list.length} Sankhya requests within ${Math.round(this.windowMs / 1000)}s (limit ${this.repeatLimit}); it is paused until the window passes.`,
        retryAfterMs: Math.max(1000, (list[0] as number) + this.windowMs - this.clock()),
      });
    }
  }

  private prune(): void {
    const cutoff = this.clock() - this.windowMs;
    while (this.stamps.length > 0 && (this.stamps[0] as number) <= cutoff) this.stamps.shift();
    for (const [key, list] of this.perKey) {
      while (list.length > 0 && (list[0] as number) <= cutoff) list.shift();
      if (list.length === 0) this.perKey.delete(key);
    }
  }
}

export function isBudgetExhaustedError(error: unknown): boolean {
  return error instanceof SankhyaGatewayError && (error.code === BUDGET_EXHAUSTED_CODE || error.code === BUDGET_CIRCUIT_OPEN_CODE);
}

/** Wraps a transport so requests made inside `RequestBudget.run()` are counted, paced and capped. A no-op outside it. */
export function budgetedTransport(inner: HttpTransport): HttpTransport {
  return async (request) => {
    const store = active.getStore();
    if (store !== undefined) await store.budget.charge(store.key);
    return inner(request);
  };
}
