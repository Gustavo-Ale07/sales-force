import { Module } from '@nestjs/common';
import { PublicTrackingController } from './order-tracking.controller.js';
import { OrderTrackingRepository } from './order-tracking.repository.js';
import { OrderTrackingService } from './order-tracking.service.js';

/** Public order tracking page. API process only: read-only, no queue, no outbox, no gateway. */
@Module({
  controllers: [PublicTrackingController],
  providers: [OrderTrackingRepository, OrderTrackingService],
  exports: [OrderTrackingService],
})
export class OrderTrackingModule {}
