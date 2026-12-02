import { z } from 'zod';
import type { UserPhotoSyncService } from '../../media/user-photo-sync.service.js';
import type { JobContext, JobHandler } from '../job-contract.js';
import { QUEUE_NAMES } from '../queues.js';

/**
 * `media.user-photos`: one scheduled run of the ERP user photo synchronization (owner item 1b). Reads the ERP through the
 * user-photo read port only (no write), stores one normalized avatar per user in the object store. A user that no longer
 * has a photo in the ERP is pruned after a complete listing (guarded: an empty or mostly-vanished listing is refused).
 * Failures are recorded in `sync_state` by the service and rethrown, so the runner retries the retryable ones.
 */
export class UserPhotoSyncJob implements JobHandler<Record<string, never>> {
  readonly queue = QUEUE_NAMES.mediaUserPhotos;
  readonly payload = z.object({});

  constructor(private readonly service: UserPhotoSyncService) {}

  async handle(_payload: Record<string, never>, context: JobContext): Promise<void> {
    await this.service.run({ prune: true, ...(context.signal === undefined ? {} : { signal: context.signal }) });
  }
}
