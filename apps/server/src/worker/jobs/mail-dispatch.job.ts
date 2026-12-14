import { z } from 'zod';
import type { MailDispatchService } from '../../mail/mail-dispatch.service.js';
import type { JobHandler } from '../job-contract.js';
import { QUEUE_NAMES } from '../queues.js';

/** `mail.dispatch`: sends the due customer e-mails. Idempotent: the claim (`SKIP LOCKED`) and the unique dedupe key are the guards. */
export class MailDispatchJob implements JobHandler<Record<string, never>> {
  readonly queue = QUEUE_NAMES.mailDispatch;
  readonly payload = z.object({});

  constructor(private readonly service: MailDispatchService) {}

  async handle(): Promise<void> {
    await this.service.run();
  }
}
