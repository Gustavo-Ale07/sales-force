import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../configuration/configuration.module.js';
import { OrderPreviewController, PublicOrderPreviewController } from './order-preview.controller.js';
import { OrderPreviewService } from './order-preview.service.js';

/** "Enviar para o cliente" before confirming. API process only; never writes to the ERP. */
@Module({
  imports: [ConfigurationModule],
  controllers: [OrderPreviewController, PublicOrderPreviewController],
  providers: [OrderPreviewService],
})
export class OrderPreviewModule {}
