import { Module } from '@nestjs/common';
import { ManagementController } from './management.controller.js';
import { ManagementRepository } from './management.repository.js';
import { ManagementService } from './management.service.js';

/** API only. `AuditService` comes from the identity module, exactly as the other exports use it. */
@Module({
  controllers: [ManagementController],
  providers: [ManagementRepository, ManagementService],
})
export class ManagementModule {}
