import { Module } from '@nestjs/common';
import { CommissionController } from './commission.controller.js';
import { CommissionService } from './commission.service.js';
import { ManagementContext } from './context.service.js';
import { DetailController } from './detail.controller.js';
import { DetailRepository } from './detail.repository.js';
import { DetailService } from './detail.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { PortfolioController } from './portfolio.controller.js';
import { PortfolioRepository } from './portfolio.repository.js';
import { PortfolioService } from './portfolio.service.js';
import { RegionsController } from './regions.controller.js';
import { RegionsRepository } from './regions.repository.js';
import { RegionsService } from './regions.service.js';
import { ManagementController } from './management.controller.js';
import { ManagementRepository } from './management.repository.js';
import { ManagementService } from './management.service.js';

/** API only. `AuditService` comes from the identity module, exactly as the other exports use it. */
@Module({
  controllers: [ManagementController, CustomersController, RegionsController, CommissionController, PortfolioController, DetailController],
  providers: [PortfolioRepository, PortfolioService, ManagementRepository, ManagementContext, ManagementService, CustomersService, RegionsService, RegionsRepository, CommissionService, DetailRepository, DetailService],
})
export class ManagementModule {}
