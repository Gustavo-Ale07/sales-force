import { PortfolioRepository } from '../management/portfolio.repository.js';
import { ManagementRepository } from '../management/management.repository.js';
import { Module } from '@nestjs/common';
import { MirrorModule } from '../mirror/mirror.module.js';
import { GoalsController } from './goals.controller.js';
import { GoalsRepository } from './goals.repository.js';
import { GoalsService } from './goals.service.js';

@Module({
  imports: [MirrorModule],
  controllers: [GoalsController],
  providers: [GoalsRepository, PortfolioRepository, ManagementRepository, GoalsService],
})
export class GoalsModule {}
