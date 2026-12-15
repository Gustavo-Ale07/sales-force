import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module.js';
import { OrderPreviewController, PublicOrderPreviewController } from './order-preview.controller.js';
import { OrderPreviewService } from './order-preview.service.js';

/** "Enviar para o cliente" before saving. API process only; never writes to the ERP. */
@Module({
  imports: [CustomersModule],
  controllers: [OrderPreviewController, PublicOrderPreviewController],
  providers: [OrderPreviewService],
})
export class OrderPreviewModule {}
