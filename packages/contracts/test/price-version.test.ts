import { describe, expect, it } from 'vitest';
import { UpdateCustomerPriceVersionRequestSchema } from '../src/price-version.js';
import { routes } from '../src/routes.js';

describe('PRICEVER-1 contract', () => {
  it('accepts a choice, a reset (both null) and refuses unknown keys', () => {
    expect(UpdateCustomerPriceVersionRequestSchema.safeParse({ versionId: 11, validUntil: '2026-12-31', expectedVersion: null }).success).toBe(true);
    expect(UpdateCustomerPriceVersionRequestSchema.safeParse({ versionId: null, validUntil: null, expectedVersion: 2 }).success).toBe(true);
    expect(UpdateCustomerPriceVersionRequestSchema.safeParse({ versionId: 11, validUntil: '31/12/2026', expectedVersion: null }).success).toBe(false);
    expect(UpdateCustomerPriceVersionRequestSchema.safeParse({ versionId: 11, validUntil: '2026-12-31', expectedVersion: 0 }).success).toBe(false);
    expect(UpdateCustomerPriceVersionRequestSchema.safeParse({ versionId: 11, validUntil: '2026-12-31', expectedVersion: null, extra: 1 }).success).toBe(false);
  });

  it('registers the four routes', () => {
    expect(routes.getCustomerPriceVersion.path).toBe('/customers/{code}/price-version');
    expect(routes.updateCustomerPriceVersion.method).toBe('put');
    expect(routes.listPriceExceptions.path).toBe('/price-exceptions');
    expect(routes.getPriceExceptionPrices.path).toBe('/price-exceptions/{versionId}/prices');
  });
});
