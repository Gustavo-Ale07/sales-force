import { Module } from '@nestjs/common';
import { MailRequestsController } from './mail-requests.controller.js';
import { MailRequestsService } from './mail-requests.service.js';

/** E-mail asked for by a person. API process only; the worker sends (`mail/order-email-request.ts`). */
@Module({
  controllers: [MailRequestsController],
  providers: [MailRequestsService],
})
export class MailRequestsModule {}
