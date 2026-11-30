import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ConfigurationModule } from '../configuration/configuration.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { MirrorModule } from '../mirror/mirror.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { CustomerShareController, PublicShareController } from './customer-share.controller.js';
import { CustomerShareRepository } from './customer-share.repository.js';
import { CustomerShareService } from './customer-share.service.js';

/** "Enviar para o cliente" (SHARE-1). API process only: no queue, no outbox, no gateway; it never writes to the ERP. */
@Module({
  imports: [MirrorModule, CustomersModule, CatalogModule, ConfigurationModule, OrdersModule],
  controllers: [CustomerShareController, PublicShareController],
  providers: [CustomerShareRepository, CustomerShareService],
})
export class CustomerShareModule {}
