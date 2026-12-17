import { Module } from '@nestjs/common';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { ForecastController } from './forecast.controller.js';
import { CalendarRepository } from './calendar.repository.js';
import { OwnerViewController } from '../owner-view/owner-view.controller.js';
import { OwnerViewRepository } from '../owner-view/owner-view.repository.js';
import { OwnerViewService } from '../owner-view/owner-view.service.js';
import { InsightController } from './insight.controller.js';
import { InsightRepository } from './insight.repository.js';
import { InsightService } from './insight.service.js';
import { ForecastService } from './forecast.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { CommissionController } from './commission.controller.js';
import { CommissionService } from './commission.service.js';
import { CommissionRulesRepository } from './commission-rules.repository.js';
import { ProductsRepository } from './products.repository.js';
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
  controllers: [OwnerViewController, InsightController,ProductsController, ForecastController, ManagementController, CustomersController, RegionsController, CommissionController, PortfolioController, DetailController],
  providers: [OwnerViewRepository, OwnerViewService, CalendarRepository,InsightRepository, InsightService, ForceConfigRepository, ProductsRepository, ProductsService, CommissionRulesRepository, ForecastService, PortfolioRepository, PortfolioService, ManagementRepository, ManagementContext, ManagementService, CustomersService, RegionsService, RegionsRepository, CommissionService, DetailRepository, DetailService],
})
export class ManagementModule {}
