import { describe, expect, it } from 'vitest';
import { commissionBaseTotal, commissionPanel, type CommissionItemBucket } from '../src/commission-panel.js';

const row = (over: Partial<CommissionItemBucket>): CommissionItemBucket => ({
  sellerCode: 1,
  ratePercent: '5.00',
  promo: false,
  discountFrom: '0.00',
  discountTo: '0.00',
  base: '0.00',
  discountWeight: '0.0000',
  commission: '0.00',
  ...over,
});

describe('commissionPanel', () => {
  it('sums conventional, promo and billing exactly, with bands from the highest rate', () => {
    const { sellers, total } = commissionPanel({
      items: [
        row({ ratePercent: '3.00', discountFrom: '10.10', discountTo: '12.00', base: '1000.00', discountWeight: '11000.0000', commission: '0.10' }),
        row({ ratePercent: '10.00', discountTo: '5.00', base: '3000.00', discountWeight: '6000.0000', commission: '0.20' }),
        row({ ratePercent: '3.00', promo: true, discountTo: '20.00', base: '500.00', discountWeight: '10000.0000', commission: '15.00' }),
      ],
      billing: [{ sellerCode: 1, commission: '100.00' }],
      invoiced: [
        { sellerCode: 1, invoiced: '4000.10' },
        { sellerCode: 1, invoiced: '500.20' },
        // Invoiced without any commission: not listed, not in the total.
        { sellerCode: 9, invoiced: '777.00' },
      ],
    });
    const amounts = { invoiced: '4500.30', conventional: '0.30', promo: '15.00', billing: '100.00', payable: '115.30' };
    expect(total).toEqual(amounts);
    expect(sellers).toEqual([
      {
        sellerCode: 1,
        ...amounts,
        // 27000 / 4500
        averageDiscountPercent: '6.0',
        bands: [
          { ratePercent: '10.00', discountFrom: '0.00', discountTo: '5.00', base: '3000.00', value: '0.20' },
          { ratePercent: '3.00', discountFrom: '10.10', discountTo: '12.00', base: '1000.00', value: '0.10' },
        ],
        promoBase: '500.00',
      },
    ]);
  });

  it('keeps negative values from returns and lists a seller that has only a billing row', () => {
    const { sellers, total } = commissionPanel({
      items: [row({ sellerCode: 2, base: '-100.00', discountWeight: '-500.0000', commission: '-5.00' })],
      billing: [{ sellerCode: 3, commission: '2.50' }],
      invoiced: [],
    });
    expect(sellers.map((s) => s.sellerCode)).toEqual([2, 3]);
    expect(sellers[0]).toMatchObject({ invoiced: '0.00', conventional: '-5.00', payable: '-5.00', averageDiscountPercent: '5.0' });
    expect(sellers[1]).toMatchObject({ billing: '2.50', payable: '2.50', averageDiscountPercent: null, bands: [], promoBase: '0.00' });
    expect(total).toEqual({ invoiced: '0.00', conventional: '-5.00', promo: '0.00', billing: '2.50', payable: '-2.50' });
  });

  it('has no average discount when the base nets to zero, and no negative zero', () => {
    const { sellers } = commissionPanel({
      items: [
        row({ ratePercent: '5.00', base: '10.00', discountWeight: '50.0000', commission: '0.50' }),
        row({ ratePercent: '4.00', base: '-10.00', discountWeight: '-40.0000', commission: '-0.50' }),
      ],
      billing: [],
      invoiced: [],
    });
    expect(sellers[0]).toMatchObject({ averageDiscountPercent: null, conventional: '0.00', payable: '0.00' });
  });

  it('adds the band bases exactly, returns included', () => {
    expect(commissionBaseTotal([{ base: '0.10' }, { base: '0.20' }, { base: '-1.00' }])).toBe('-0.70');
    expect(commissionBaseTotal([])).toBe('0.00');
  });

  it('is empty without rows', () => {
    expect(commissionPanel({ items: [], billing: [], invoiced: [{ sellerCode: 1, invoiced: '1.00' }] })).toEqual({
      sellers: [],
      total: { invoiced: '0.00', conventional: '0.00', promo: '0.00', billing: '0.00', payable: '0.00' },
    });
  });
});
