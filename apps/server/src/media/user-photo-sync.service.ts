import { createHash } from 'node:crypto';
import { syncState, type DbHandle } from '@salesforce/db';
import {
  isSankhyaGatewayError,
  type GatewayDescription,
  type SankhyaGatewayError,
  type SankhyaUserPhotoReadPort,
  type UserPhotoSignature,
} from '@salesforce/sankhya';
import { inspectImage } from '../catalog/product-image.js';
import { errorLogFields, type Logger } from '../observability/logger.js';
import type { Clock } from '../platform/tokens.js';
import { withAdvisoryLock } from '../sync/entity-lock.js';
import { describeSyncFailure } from '../sync/failure.js';
import { PermanentJobError, TransientJobError } from '../worker/job-contract.js';
import { isObjectStoreError, type ObjectStore } from './object-store.js';
import {
  countUserPhotos,
  deleteUserPhotoRow,
  listAllUserPhotoKeys,
  loadUserPhotoRows,
  touchUserPhoto,
  upsertUserPhoto,
  type ErpUserPhotoRow,
} from './user-photo.repository.js';
import { isUserPhotoRenderError, USER_PHOTO_MAX_OUTPUT_BYTES, type UserPhotoRenderer } from './user-photo-renderer.js';

/** `sync_state.entity` of the user photo pipeline. The `worker.` prefix is reserved: the mirror summary ignores it. */
export const USER_PHOTO_ENTITY = 'worker.user-photo';

/** First advisory-lock key of the user photo pipeline (`SFUP`); the product photos use `SFPM`, the mirror `SFMS`. */
export const USER_PHOTO_LOCK_NAMESPACE = 0x53465550;
const USER_PHOTO_LOCK_OBJECT = 1;

/** A prune that would remove more than this share of the stored rows is refused (the listing is probably wrong). */
const LARGE_PRUNE_RATIO = 0.5;

const MAX_CONCURRENCY = 8;

/**
 * What the user photo sync may call: the user-photo read port only (the signature list and the bytes of one user).
 * Nothing is written to the ERP (the profile photo write path is a different, flag-gated service).
 */
export type UserPhotoGateway = SankhyaUserPhotoReadPort & { describe(): GatewayDescription };

export interface UserPhotoSettings {
  /** Largest ERP photo downloaded. Bigger announced sizes are refused WITHOUT downloading. */
  readonly maxBytes: number;
  /** Confirm that the object of an unchanged photo still exists, and store it again when it does not. */
  readonly verifyObjects: boolean;
  /** Signatures per page (1..200). */
  readonly pageSize: number;
  /** Simultaneous downloads. */
  readonly concurrency: number;
  /** Only a LIVE gateway's photos are stored unless the fake gateway is explicitly allowed. */
  readonly allowFakeGateway: boolean;
}

export interface UserPhotoSyncDeps {
  readonly db: DbHandle;
  readonly gateway: UserPhotoGateway;
  readonly store: ObjectStore;
  readonly renderer: UserPhotoRenderer;
  readonly logger: Logger;
  readonly now: Clock;
  readonly settings: UserPhotoSettings;
}

export interface UserPhotoRunOptions {
  /** Examine at most this many photos (a partial run: never prunes). */
  readonly limit?: number;
  readonly concurrency?: number;
  /** Read and compare only: nothing is downloaded, stored, deleted or recorded. */
  readonly dryRun?: boolean;
  /** Download every listed photo and compare, even when its signature did not change. */
  readonly forceVerify?: boolean;
  /** After a COMPLETE listing from a LIVE gateway, remove the photos of users that no longer have one in the ERP. */
  readonly prune?: boolean;
  /** Let a prune remove more than half of the stored rows. Never allows pruning an empty listing. */
  readonly allowLargePrune?: boolean;
  readonly signal?: AbortSignal;
}

export interface UserPhotoStats {
  examined: number;
  created: number;
  updated: number;
  unchanged: number;
  /** The stored object had gone missing and was written again. */
  repaired: number;
  /** Photos refused (too large, not an image, not decodable, ERP error for that user); the run continued. */
  failed: number;
  pruned: number;
  /** Dry run only: photos a real run would download. */
  wouldDownload: number;
}

export interface UserPhotoPruneReport {
  readonly candidates: number;
  readonly total: number;
  /** Why the prune was (or, in a dry run, would be) refused; null = it is allowed. */
  readonly refusal: string | null;
}

export interface UserPhotoRunResult {
  readonly outcome: 'completed' | 'skipped_locked';
  readonly dryRun: boolean;
  /** The whole listing was read (no `limit` cut it short). */
  readonly complete: boolean;
  readonly stats: UserPhotoStats | null;
  /** Present only when `prune` was requested. */
  readonly prune: UserPhotoPruneReport | null;
}

function emptyStats(): UserPhotoStats {
  return { examined: 0, created: 0, updated: 0, unchanged: 0, repaired: 0, failed: 0, pruned: 0, wouldDownload: 0 };
}

/**
 * ERP user photo synchronization (worker only, owner item 1b). Per run: lists the users that have a photo in the ERP with a
 * cheap signature (length + sampled fingerprint, no transfer), downloads only the new or changed ones, validates the bytes
 * (png/jpeg/webp, size cap), renders ONE normalized WebP avatar, stores it content-addressed and records the metadata in
 * `erp_user_photo`.
 *
 * - READ-ONLY towards the ERP; the API never calls it (it serves what this stores, as a fallback for accounts without an own photo).
 * - Includes the technical user 0 (the listing starts below it), without touching the directory mirror.
 * - Only a live gateway is stored unless the fake gateway is explicitly allowed.
 * - Safe to repeat and to run next to a second runner: an advisory lock makes the loser skip.
 * - A photo that fails never stops the others; a failed refresh never removes the previously stored photo. Run-level
 *   conditions (listing failing, rejected credentials, rate limit, ERP down, object store down, cancellation) abort the run.
 */
export class UserPhotoSyncService {
  constructor(private readonly deps: UserPhotoSyncDeps) {}

  async run(options: UserPhotoRunOptions = {}): Promise<UserPhotoRunResult> {
    const { limit, concurrency } = options;
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new RangeError('limit must be a positive integer');
    if (concurrency !== undefined && (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY)) {
      throw new RangeError(`concurrency must be an integer between 1 and ${MAX_CONCURRENCY}`);
    }
    if (options.prune === true && limit !== undefined) throw new RangeError('prune needs the complete listing: it cannot be combined with a limit');
    this.#preflight(options);

    const { logger, db } = this.deps;
    const locked = await withAdvisoryLock(db.pool, USER_PHOTO_LOCK_NAMESPACE, USER_PHOTO_LOCK_OBJECT, async () => {
      const startedAt = this.deps.now();
      try {
        return await this.#execute(options, startedAt);
      } catch (raised) {
        const error = this.#classify(raised, options.signal);
        const failure = describeSyncFailure(error);
        logger.warn({ errorClass: failure.errorClass, errorCode: failure.errorCode, retry: failure.retry }, 'user photo sync failed');
        if (options.dryRun !== true) {
          await this.#recordFailed(startedAt, failure).catch((recordError: unknown) =>
            logger.error(errorLogFields(recordError), 'could not record the user photo failure in sync_state'),
          );
        }
        throw error;
      }
    });
    if (!locked.acquired) {
      logger.info('user photo sync skipped: another run is in progress');
      return { outcome: 'skipped_locked', dryRun: options.dryRun === true, complete: false, stats: null, prune: null };
    }
    return locked.value;
  }

  #preflight(options: UserPhotoRunOptions): void {
    const mode = this.deps.gateway.describe().mode;
    if (mode !== 'live' && !this.deps.settings.allowFakeGateway) {
      throw new PermanentJobError(
        'User photo sync stores only what a live gateway returned; the current gateway is not live. ' +
          'Set PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY=true (only where the fake gateway is allowed) to store its synthetic images.',
      );
    }
    if (options.prune === true && mode !== 'live') {
      throw new PermanentJobError('Prune is refused unless the gateway is live: a fake or empty source would delete real photos.');
    }
  }

  #classify(raised: unknown, signal: AbortSignal | undefined): unknown {
    if (isSankhyaGatewayError(raised)) return raised;
    if (signal?.aborted === true) return new TransientJobError('The user photo run was cancelled before it finished.', { cause: raised });
    if (isObjectStoreError(raised)) {
      return raised.code === 'unavailable'
        ? new TransientJobError(raised.message, { cause: raised })
        : new PermanentJobError(raised.message, { cause: raised });
    }
    return raised;
  }

  async #execute(options: UserPhotoRunOptions, startedAt: Date): Promise<UserPhotoRunResult> {
    const { gateway, logger, settings } = this.deps;
    const dryRun = options.dryRun === true;
    const signal = options.signal;
    signal?.throwIfAborted();
    if (!dryRun) await this.#recordRunning(startedAt);

    const stats = emptyStats();
    const seen = new Set<number>();
    const limit = options.limit;
    // -1 so the technical user 0 is listed (the listing is strictly after this code).
    let after = -1;
    let complete = true;
    for (;;) {
      signal?.throwIfAborted();
      const remaining = limit === undefined ? settings.pageSize : Math.min(settings.pageSize, limit - stats.examined);
      if (remaining <= 0) {
        complete = false;
        break;
      }
      const page = await gateway.readUserPhotoSignatures({ afterCode: after, limit: remaining, ...(signal === undefined ? {} : { signal }) });
      if (page.length === 0) break;
      for (const signature of page) seen.add(signature.userCode);
      await this.#processPage(page, options, stats);
      stats.examined += page.length;
      after = page[page.length - 1]?.userCode ?? after;
      if (page.length < remaining) break;
    }

    let prune: UserPhotoPruneReport | null = null;
    if (options.prune === true && complete) {
      prune = await this.#pruneReport(seen, options.allowLargePrune === true);
      if (prune.refusal === null) await this.#prune(seen, dryRun, stats);
      else logger.warn({ candidates: prune.candidates, total: prune.total }, `user photo prune refused: ${prune.refusal}`);
    }

    if (!dryRun) await this.#recordSucceeded(startedAt, stats, complete);
    logger.info({ ...stats, dryRun, complete }, 'user photo sync completed');
    return { outcome: 'completed', dryRun, complete, stats, prune };
  }

  async #processPage(page: readonly UserPhotoSignature[], options: UserPhotoRunOptions, stats: UserPhotoStats): Promise<void> {
    const rows = await loadUserPhotoRows(this.deps.db.db, page.map((signature) => signature.userCode));
    await runBounded(page, options.concurrency ?? this.deps.settings.concurrency, async (signature) => {
      options.signal?.throwIfAborted();
      const row = rows.get(signature.userCode);
      const sameSignature = row !== undefined && row.sourceLength === signature.byteLength && row.sourceFingerprint === signature.fingerprint;
      let repair = false;
      if (sameSignature && options.forceVerify !== true) {
        if (this.deps.settings.verifyObjects && !(await this.deps.store.has(row.storageKey))) {
          repair = true;
        } else {
          stats.unchanged += 1;
          return;
        }
      }
      if (options.dryRun === true) {
        stats.wouldDownload += 1;
        return;
      }
      await this.#download(signature, row, stats, repair, options.signal);
    });
  }

  async #download(
    signature: UserPhotoSignature,
    row: ErpUserPhotoRow | undefined,
    stats: UserPhotoStats,
    repair: boolean,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const { gateway, store, db, logger, settings } = this.deps;
    const { userCode } = signature;
    const fail = (reason: string): void => {
      stats.failed += 1;
      logger.warn({ userCode, reason }, 'user photo not stored');
    };

    // The announced size is checked before any transfer: an oversized photo is never downloaded.
    if (signature.byteLength > settings.maxBytes) {
      fail('media_too_large');
      return;
    }

    let source: Uint8Array;
    try {
      source = await gateway.readUserPhotoBytes({
        userCode,
        expectedLength: signature.byteLength,
        maxBytes: settings.maxBytes,
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (!isSankhyaGatewayError(error)) throw error;
      // Rate limiting, rejected credentials and an unavailable ERP concern the whole run, not this user.
      if (error.kind === 'rate_limit' || error.kind === 'auth' || error.kind === 'unavailable') throw error as SankhyaGatewayError;
      fail(error.kind === 'temporary' ? (error.code === 'media_changed_during_read' ? error.code : 'gateway_temporary') : `gateway_${error.kind}`);
      return;
    }

    const inspected = inspectImage(source, settings.maxBytes);
    // 'corrupt' (a missing end marker, common with photos stored in the ERP with trailing bytes) is not final here: the renderer decodes
    // and re-encodes the image, so a truly broken file still fails below ('render_failed'). Other rejections stay final.
    if (!inspected.ok && inspected.reason !== 'corrupt') {
      fail(inspected.reason);
      return;
    }
    let rendered;
    try {
      rendered = await this.deps.renderer.render(source);
    } catch (error) {
      fail(isUserPhotoRenderError(error) ? error.code : 'render_failed');
      return;
    }
    // The port is policed too (an injected or future renderer): never store an empty or oversized rendition.
    if (rendered.bytes.length === 0 || rendered.bytes.length > USER_PHOTO_MAX_OUTPUT_BYTES) {
      fail('render_out_of_bounds');
      return;
    }
    const checked = inspectImage(rendered.bytes, USER_PHOTO_MAX_OUTPUT_BYTES);
    if (!checked.ok || checked.contentType !== 'image/webp') {
      fail('render_invalid');
      return;
    }

    const contentHash = createHash('sha256').update(rendered.bytes).digest('hex');
    const storageKey = `user-photos/${userCode}/${contentHash}`;
    const sameObject = row?.storageKey === storageKey && row.contentHash === contentHash;
    if (!sameObject || repair || !(await store.has(storageKey))) await store.put(storageKey, rendered.bytes);

    const at = this.deps.now();
    if (sameObject && row?.sourceLength === signature.byteLength && row.sourceFingerprint === signature.fingerprint) {
      // Verified identical (forced check or lost object written back): nothing changes but the check time.
      await touchUserPhoto(db.db, userCode, at);
      if (repair) stats.repaired += 1;
      else stats.unchanged += 1;
      return;
    }
    await upsertUserPhoto(db.db, {
      userCode,
      contentType: 'image/webp',
      byteLength: rendered.bytes.length,
      contentHash,
      storageKey,
      sourceLength: signature.byteLength,
      sourceFingerprint: signature.fingerprint,
      at,
    });
    if (row === undefined) stats.created += 1;
    else if (sameObject) stats.unchanged += 1; // only the source signature moved: same picture
    else stats.updated += 1;

    // The superseded object is removed only after the new row is committed. Failure leaves an orphan, never a broken row.
    if (row !== undefined && row.storageKey !== storageKey) {
      await store.delete(row.storageKey).catch((error: unknown) => logger.warn({ ...errorLogFields(error), userCode }, 'superseded user photo object not removed'));
    }
  }

  async #pruneReport(seen: ReadonlySet<number>, allowLargePrune: boolean): Promise<UserPhotoPruneReport> {
    const all = await listAllUserPhotoKeys(this.deps.db.db);
    const candidates = all.filter((entry) => !seen.has(entry.userCode)).length;
    let refusal: string | null = null;
    if (seen.size === 0 && all.length > 0) {
      refusal = 'Prune refused: the complete listing is empty (an empty source would delete every stored photo).';
    } else if (!allowLargePrune && candidates > all.length * LARGE_PRUNE_RATIO) {
      refusal = `Prune refused: it would remove ${candidates} of ${all.length} stored photos (more than 50%). Use --allow-large-prune if that is intended.`;
    }
    return { candidates, total: all.length, refusal };
  }

  async #prune(seen: ReadonlySet<number>, dryRun: boolean, stats: UserPhotoStats): Promise<void> {
    const { db, store, logger } = this.deps;
    for (const { userCode, storageKey } of await listAllUserPhotoKeys(db.db)) {
      if (seen.has(userCode)) continue;
      stats.pruned += 1;
      if (dryRun) continue;
      // Row first: the API stops serving the photo, then the object goes (an orphan object is harmless).
      await deleteUserPhotoRow(db.db, userCode);
      await store.delete(storageKey).catch((error: unknown) => logger.warn({ ...errorLogFields(error), userCode }, 'pruned user photo object not removed'));
    }
  }

  async #recordRunning(at: Date): Promise<void> {
    await this.deps.db.db
      .insert(syncState)
      .values({ entity: USER_PHOTO_ENTITY, status: 'running', lastAttemptAt: at })
      .onConflictDoUpdate({ target: syncState.entity, set: { status: 'running', lastAttemptAt: at } });
  }

  async #recordSucceeded(startedAt: Date, stats: UserPhotoStats, complete: boolean): Promise<void> {
    const finishedAt = this.deps.now();
    const rowCount = await countUserPhotos(this.deps.db.db);
    const values = {
      status: 'succeeded',
      lastSuccessAt: finishedAt,
      lastAttemptAt: startedAt,
      ...(complete ? { lastFullReconcileAt: finishedAt } : {}),
      cursor: {
        strategy: 'user_photo_signatures',
        lastRun: {
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
          complete,
          stats,
        },
      },
      rowCount,
      lastErrorClass: null,
      lastErrorMessage: null,
    };
    await this.deps.db.db
      .insert(syncState)
      .values({ entity: USER_PHOTO_ENTITY, ...values })
      .onConflictDoUpdate({ target: syncState.entity, set: values });
  }

  async #recordFailed(at: Date, failure: { errorClass: string; message: string }): Promise<void> {
    const values = { status: 'failed', lastAttemptAt: at, lastErrorClass: failure.errorClass, lastErrorMessage: failure.message };
    await this.deps.db.db
      .insert(syncState)
      .values({ entity: USER_PHOTO_ENTITY, ...values })
      .onConflictDoUpdate({ target: syncState.entity, set: values });
  }
}

/** Runs `task` over `items` with at most `limit` in flight; the first failure stops new work and is rethrown after the running ones finish. */
async function runBounded<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | undefined;
  const lane = async (): Promise<void> => {
    while (failure === undefined && next < items.length) {
      const item = items[next++] as T;
      try {
        await task(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failure !== undefined) throw failure.error;
}
