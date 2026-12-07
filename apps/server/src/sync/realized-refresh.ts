import type { RequestBudget } from '@salesforce/sankhya';
import type { Logger } from '../observability/logger.js';
import { describeSyncFailure } from './failure.js';
import type { MirrorEntity } from './mirror-entities.js';
import type { MirrorSyncService } from './mirror-sync.service.js';

/** The mirror entities that make up the "Realizado" of the goals (`sellerGoals` does not change with an order). */
export const REALIZED_ENTITIES = ['saleOrderTotals', 'positivationOrders'] as const satisfies readonly MirrorEntity[];
/** Changes arriving within this window become one read. */
export const REALIZED_DEBOUNCE_MS = 2_000;
/** Minimum time between the starts of two triggered reads (the Sankhya request limit is shared by every integration). */
export const REALIZED_MIN_INTERVAL_MS = 20_000;

export interface RealizedRefreshDeps {
  /** The mirror sync service: its mutex and per-entity advisory lock keep an entity from ever running in parallel. */
  readonly mirror: Pick<MirrorSyncService, 'run'>;
  /** Entities to reread; empty = disabled (the installation does not mirror them). */
  readonly entities: readonly MirrorEntity[];
  readonly logger: Logger;
  /** Tells the open clients to read again; called once after a batch that completed at least one entity. */
  readonly notify: () => Promise<void>;
  /** Request window of the order traffic; the triggered reads are counted and paced in it. */
  readonly budget?: RequestBudget;
  readonly debounceMs?: number;
  readonly minIntervalMs?: number;
}

/**
 * Owner ruling 2026-12-07 (decisions.md 3.39): when the Force notices a new, changed or deleted order, the sales behind the
 * "Realizado" are read from Sankhya at once instead of at the next cron tick (which stays as the safety net). Requests are
 * coalesced; one that arrives during a read schedules exactly one more, so no change is lost. In memory only: after a restart
 * the cron covers whatever was pending. A failure is only logged.
 */
export class RealizedRefresh {
  readonly #abort = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #pending = false;
  #lastStartedAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: RealizedRefreshDeps) {}

  /** Never blocks and never throws: safe to call from any order pass. */
  request(): void {
    if (this.#abort.signal.aborted || this.deps.entities.length === 0) return;
    this.#pending = true;
    this.#schedule();
  }

  async stop(): Promise<void> {
    this.#abort.abort();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  #schedule(): void {
    if (this.#timer !== undefined || this.#running !== undefined || this.#abort.signal.aborted) return;
    const spacing = this.#lastStartedAt + (this.deps.minIntervalMs ?? REALIZED_MIN_INTERVAL_MS) - Date.now();
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        this.#running = this.#read()
          .catch((error: unknown) => this.deps.logger.warn({ err: error }, 'Realizado reread failed; the scheduled sync covers it'))
          .finally(() => {
            this.#running = undefined;
            if (this.#pending) this.#schedule();
          });
      },
      Math.max(this.deps.debounceMs ?? REALIZED_DEBOUNCE_MS, spacing),
    );
    this.#timer.unref();
  }

  async #read(): Promise<void> {
    const { mirror, entities, logger, budget } = this.deps;
    this.#lastStartedAt = Date.now();
    // Window full: keep the request pending and try again after the spacing.
    if (budget?.exhausted === true) return;
    this.#pending = false;
    let completed = false;
    for (const entity of entities) {
      if (this.#abort.signal.aborted) return;
      try {
        const run = () => mirror.run(entity, { signal: this.#abort.signal });
        const result = await (budget === undefined ? run() : budget.run(run));
        if (result.outcome === 'completed') completed = true;
        // Another process holds the entity and may have read before this change: try again later.
        else if (result.outcome === 'skipped_locked') this.#pending = true;
      } catch (error) {
        const failure = describeSyncFailure(error);
        logger.warn({ entity, errorClass: failure.errorClass, errorCode: failure.errorCode }, 'Realizado reread failed; the scheduled sync covers it');
      }
    }
    if (completed) await this.deps.notify();
  }
}
