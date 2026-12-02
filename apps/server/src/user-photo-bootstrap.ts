import { createDb } from '@salesforce/db';
import { loadWorkerConfig } from './config/worker-env.js';
import { BOOTSTRAP_USAGE, BootstrapArgsError, parseBootstrapArgs } from './media/bootstrap-args.js';
import { FilesystemObjectStore } from './media/object-store.js';
import { SharpUserPhotoRenderer } from './media/user-photo-renderer.js';
import { UserPhotoSyncService } from './media/user-photo-sync.service.js';
import { createLogger } from './observability/logger.js';
import { runMain } from './process.js';

/**
 * One-shot ERP user photo synchronization / initial load
 * (`pnpm --filter @salesforce/server run user-photo:bootstrap -- [--limit N] [--concurrency N] [--dry-run] [--force-verify] [--prune] [--allow-large-prune]`).
 * Runs the same `UserPhotoSyncService` as the scheduled job, once, without pg-boss. Safe next to a running worker (advisory
 * lock: the second runner skips). Read-only towards the ERP; the gateway comes from the worker environment. Needs
 * PRODUCT_MEDIA_DIR; it does not need USER_PHOTO_SYNC_ENABLED (that switch governs the schedule only). Exit code 1 on a run-level failure.
 */
runMain('user-photo-bootstrap', async () => {
  let args;
  try {
    args = parseBootstrapArgs(process.argv.slice(2));
    if (args.productCodes !== undefined) throw new BootstrapArgsError('--codprod does not apply to user photos.');
  } catch (error) {
    if (error instanceof BootstrapArgsError) {
      process.stdout.write(`${error.message}\n${BOOTSTRAP_USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  const { env, gateway, gatewayDescription } = loadWorkerConfig(process.env);
  if (env.PRODUCT_MEDIA_DIR === undefined) {
    throw new Error('PRODUCT_MEDIA_DIR is required (absolute path of the persistent photo directory).');
  }
  const logger = createLogger({ level: env.LOG_LEVEL, service: 'user-photo-bootstrap' });
  const db = createDb(env.DATABASE_URL.reveal(), { max: 4, applicationName: 'salesforce-user-photo-bootstrap' });
  const out = (line: string) => process.stdout.write(`${line}\n`);
  try {
    out(`gateway: ${gatewayDescription.mode} (${gatewayDescription.environmentKind})${args.dryRun ? ' [dry run]' : ''}`);
    const service = new UserPhotoSyncService({
      db,
      gateway,
      store: new FilesystemObjectStore(env.PRODUCT_MEDIA_DIR),
      renderer: new SharpUserPhotoRenderer(),
      logger,
      now: () => new Date(),
      settings: {
        maxBytes: env.USER_PHOTO_MAX_BYTES,
        verifyObjects: env.PRODUCT_MEDIA_VERIFY_OBJECTS,
        pageSize: 100,
        concurrency: env.USER_PHOTO_SYNC_CONCURRENCY,
        allowFakeGateway: env.PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY,
      },
    });
    try {
      const result = await service.run({
        dryRun: args.dryRun,
        forceVerify: args.forceVerify,
        prune: args.prune,
        allowLargePrune: args.allowLargePrune,
        ...(args.limit === undefined ? {} : { limit: args.limit }),
        ...(args.concurrency === undefined ? {} : { concurrency: args.concurrency }),
      });
      if (result.stats === null) {
        out(`user photos: ${result.outcome}`);
      } else {
        const s = result.stats;
        out(
          `user photos: ${result.outcome} complete=${result.complete} examined=${s.examined} created=${s.created} updated=${s.updated} ` +
            `unchanged=${s.unchanged} repaired=${s.repaired} failed=${s.failed} pruned=${s.pruned} wouldDownload=${s.wouldDownload}`,
        );
        if (result.prune !== null) {
          const p = result.prune;
          out(
            `prune: candidates=${p.candidates} of ${p.total} stored` +
              `${p.refusal === null ? '' : ` REFUSED (${p.refusal})`}${result.dryRun ? ' [dry run: nothing removed]' : ''}`,
          );
        }
      }
    } catch (error) {
      out(`user photos: FAILED ${error instanceof Error ? error.message : 'unknown error'}`);
      process.exitCode = 1;
    }
  } finally {
    await db.close();
  }
});
