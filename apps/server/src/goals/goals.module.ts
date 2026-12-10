import { PortfolioRepository } from '../management/portfolio.repository.js';
import { Module } from '@nestjs/common';
import { MirrorModule } from '../mirror/mirror.module.js';
import { GoalsController } from './goals.controller.js';
import { GoalsRepository } from './goals.repository.js';
import { GoalsService } from './goals.service.js';

@Module({
  imports: [MirrorModule],
  controllers: [GoalsController],
  providers: [GoalsRepository, PortfolioRepository, GoalsService],
})
export class GoalsModule {}
