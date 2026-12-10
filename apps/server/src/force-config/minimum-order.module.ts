import { Module } from '@nestjs/common';
import { ForceConfigRepository } from './force-config.repository.js';
import { MinimumOrderController } from './minimum-order.controller.js';
import { MinimumOrderService } from './minimum-order.service.js';

/** Minimum order rules (owner 2026-12-10). API process only; the orders module uses the service to refuse a blocked order. */
@Module({
  controllers: [MinimumOrderController],
  providers: [ForceConfigRepository, MinimumOrderService],
  exports: [MinimumOrderService],
})
export class MinimumOrderModule {}
