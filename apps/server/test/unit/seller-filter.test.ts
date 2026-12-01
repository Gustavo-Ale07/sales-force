import { CustomersQuerySchema, ReleaseQueueQuerySchema } from '@salesforce/contracts';
import { describe, expect, it } from 'vitest';
import { sellerFilterCodes } from '../../src/platform/sql.js';

describe('seller filter (one value and the additive list)', () => {
  it('no filter when neither is given; the single one alone; the union without repeats', () => {
    expect(sellerFilterCodes(undefined, undefined)).toBeUndefined();
    expect(sellerFilterCodes(7, undefined)).toEqual([7]);
    expect(sellerFilterCodes(undefined, [3, 4])).toEqual([3, 4]);
    expect(sellerFilterCodes(7, [7, 9])).toEqual([7, 9]);
  });

  it('the customers and release-queue queries accept sellerCodes as a comma list and still accept sellerCode', () => {
    expect(CustomersQuerySchema.parse({ sellerCodes: '3,4' }).sellerCodes).toEqual([3, 4]);
    expect(CustomersQuerySchema.parse({ sellerCode: '3' }).sellerCode).toBe(3);
    expect(ReleaseQueueQuerySchema.parse({ sellerCodes: '5,6,5' }).sellerCodes).toEqual([5, 6]);
    expect(() => CustomersQuerySchema.parse({ sellerCodes: 'a,b' })).toThrow();
  });
});
