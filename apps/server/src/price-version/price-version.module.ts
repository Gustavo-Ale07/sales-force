import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module.js';
import { MirrorModule } from '../mirror/mirror.module.js';
import { CustomerPriceVersionController } from './customer-price-version.controller.js';
import { CustomerPriceVersionService } from './customer-price-version.service.js';
import { PriceVersionStoreModule } from './price-version-store.module.js';

/** PRICEVER-1: choose a price table version per customer until a date; the exception prices for the offline app. API process only. */
@Module({
  imports: [MirrorModule, CustomersModule, PriceVersionStoreModule],
  controllers: [CustomerPriceVersionController],
  providers: [CustomerPriceVersionService],
})
export class PriceVersionModule {}
