import { Module } from '@nestjs/common';
import { CustomerPriceVersionRepository } from './customer-price-version.repository.js';

/** Storage of the per-customer price version choice (PRICEVER-1); read by the pricing service, written by `PriceVersionModule`. */
@Module({ providers: [CustomerPriceVersionRepository], exports: [CustomerPriceVersionRepository] })
export class PriceVersionStoreModule {}
