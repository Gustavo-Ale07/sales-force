import { describe, expect, it } from 'vitest';
import {
  commissionBaseTotal,
  commissionPanel,
  discountedValue,
  forecastCommission,
  isCommissionOutsideSeller,
  type CommissionItemBucket,
  type CommissionLine,
} from '../src/commission-panel.js';
import type { CommissionRule } from '../src/commission-rules.js';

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

const line = (over: Partial<CommissionLine>): CommissionLine => ({
  sellerCode: 1,
  productGroup: 0,
  discountPercent: '0',
  promo: false,
  items: 1,
  base: '0.00',
  commission: '0.00',
  ...over,
});

const percent = (rate: string, ceiling: string) => ({ rate, rateType: 'percent' as const, basis: 'discount' as const, ceiling });

/** Synthetic rules in the shape of the mirrored ones. */
const RULES: CommissionRule[] = [
  { code: 1, name: 'Geral', kind: 'item', groups: [], sellers: [], bands: [percent('10.0000', '0.0000'), percent('7.0000', '5.1000')] },
  { code: 2, name: 'Grupo', kind: 'item', groups: [500], sellers: [], bands: [percent('10.0000', '0.0000'), percent('7.0000', '10.1000')] },
  {
    code: 5,
    name: 'Faturamento',
    kind: 'billing',
    groups: [],
    sellers: [6],
    bands: [
      { rate: '0.3', rateType: 'percent', basis: 'value', ceiling: '5000' },
      { rate: '0.5', rateType: 'percent', basis: 'value', ceiling: '10000' },
    ],
  },
];

describe('billing-only seller (panel)', () => {
  const only: CommissionRule[] = [
    ...RULES.filter((rule) => rule.kind === 'item'),
    {
      code: 7,
      name: 'Faturamento',
      kind: 'billing',
      groups: [],
      sellers: [6],
      bands: [
        { rate: '0.3', rateType: 'percent', basis: 'value', ceiling: '50000' },
        { rate: '0.5', rateType: 'percent', basis: 'value', ceiling: '100000' },
      ],
    },
  ];
  const input = {
    items: [
      row({ sellerCode: 6, base: '26646.67', commission: '2664.67' }),
      row({ sellerCode: 6, promo: true, base: '100.00', commission: '9.00' }),
      row({ sellerCode: 32, base: '1000.00', commission: '70.00' }),
    ],
    billing: [{ sellerCode: 6, commission: '79.94' }],
    invoiced: [{ sellerCode: 6, invoiced: '26646.67' }],
    lines: [line({ sellerCode: 6, base: '26646.67', commission: '2664.67' }), line({ sellerCode: 32, base: '1000.00', commission: '70.00' })],
    open: [{ sellerCode: 6, base: '1000.00', commission: '100.00' }],
    rules: only,
  };
  it('zeroes item figures, bands and open item commission; payable is billing only', () => {
    const six = commissionPanel(input).sellers.find((seller) => seller.sellerCode === 6)!;
    expect(six).toMatchObject({ conventional: '0.00', promo: '0.00', billing: '79.94', payable: '79.94', invoiced: '26646.67', bands: [], averageDiscountPercent: null });
    expect(Number(six.forecast)).toBeGreaterThan(79);
    expect(Number(six.forecast)).toBeLessThan(90);
  });
  it('leaves a seller with an own item rule untouched', () => {
    const other = commissionPanel(input).sellers.find((seller) => seller.sellerCode === 32)!;
    expect(other).toMatchObject({ conventional: '70.00', payable: '70.00' });
  });
  it('a billing rule without sellers does not make anyone exclusive', () => {
    const general = only.map((rule) => (rule.kind === 'billing' ? { ...rule, sellers: [] } : rule));
    expect(commissionPanel({ ...input, rules: general }).sellers.find((seller) => seller.sellerCode === 6)!.conventional).toBe('2664.67');
  });
  it('forecastCommission is zero for them', () => {
    const out = forecastCommission(only, 6, [{ groupCode: null, base: '1000.00', discountPercent: '0' }]);
    expect(out.commission).toBe('0.00');
    expect(out.lines[0]).toMatchObject({ ratePercent: '0.00', ruleName: null });
  });
});

describe('commissionPanel', () => {
  it('sums conventional, promo and billing exactly', () => {
    const { sellers, total } = commissionPanel({
      items: [
        row({ ratePercent: '3.00', base: '1000.00', discountWeight: '11000.0000', commission: '0.10' }),
        row({ ratePercent: '10.00', base: '3000.00', discountWeight: '6000.0000', commission: '0.20' }),
        row({ ratePercent: '3.00', promo: true, base: '500.00', discountWeight: '10000.0000', commission: '15.00' }),
      ],
      billing: [{ sellerCode: 1, commission: '100.00' }],
      invoiced: [
        { sellerCode: 1, invoiced: '4000.10' },
        { sellerCode: 1, invoiced: '500.20' },
        // Invoiced without any commission: not listed, not in the total.
        { sellerCode: 9, invoiced: '777.00' },
      ],
    });
    const amounts = { invoiced: '4500.30', conventional: '0.30', promo: '15.00', billing: '100.00', payable: '115.30', forecast: '115.30' };
    expect(total).toEqual(amounts);
    // 27000 / 4500
    expect(sellers).toEqual([{ sellerCode: 1, outsideForce: false, ...amounts, averageDiscountPercent: '6.0', bands: [], promoBase: '500.00' }]);
  });

  it('groups the invoiced items by the registered band of the rule that covers each, general rule first', () => {
    const { sellers } = commissionPanel({
      items: [row({})],
      billing: [],
      invoiced: [],
      rules: RULES,
      groupNames: new Map([[500, 'Tintas']]),
      lines: [
        line({ discountPercent: '3', base: '100.00', commission: '7.00' }),
        line({ discountPercent: '5.1', base: '200.00', commission: '14.00' }),
        line({ discountPercent: '0', base: '50.00', commission: '5.00' }),
        line({ discountPercent: '9', base: '10.00', commission: '0.00' }),
        line({ productGroup: 500, discountPercent: '9', base: '40.00', commission: '2.80' }),
        line({ discountPercent: '0', promo: true, base: '999.00', commission: '9.00' }),
      ],
    });
    const general = { ruleCode: 1, ruleName: 'Geral', groups: [] };
    expect(sellers[0]?.bands).toEqual([
      { ...general, floorPercent: null, ceilingPercent: '0.00', ratePercent: '10.00', base: '50.00', value: '5.00' },
      { ...general, floorPercent: '0.00', ceilingPercent: '5.10', ratePercent: '7.00', base: '300.00', value: '21.00' },
      { ...general, floorPercent: '5.10', ceilingPercent: null, ratePercent: '0.00', base: '10.00', value: '0.00' },
      { ruleCode: 2, ruleName: 'Grupo', groups: ['Tintas'], floorPercent: '0.00', ceilingPercent: '10.10', ratePercent: '7.00', base: '40.00', value: '2.80' },
    ]);
  });

  it('forecasts the open orders and recomputes the billing rule over invoiced plus open value', () => {
    const { sellers, total } = commissionPanel({
      items: [row({ sellerCode: 6, base: '4000.00', commission: '40.00' }), row({ sellerCode: 2, base: '4000.00', commission: '40.00' })],
      billing: [{ sellerCode: 6, commission: '12.00' }],
      invoiced: [],
      rules: RULES,
      open: [
        { sellerCode: 6, base: '2000.00', commission: '200.00' },
        { sellerCode: 2, base: '2000.00', commission: '200.00' },
        { sellerCode: 3, base: '10.00', commission: '1.00' },
      ],
    });
    // Seller 6 is billing-only: no item part, forecast = 0.5 % of 6000. Seller 2 has no billing rule. Seller 3 only has open orders.
    expect(sellers.map((s) => [s.sellerCode, s.payable, s.forecast])).toEqual([
      [2, '40.00', '240.00'],
      [3, '0.00', '1.00'],
      [6, '12.00', '30.00'],
    ]);
    expect(total).toMatchObject({ payable: '52.00', forecast: '271.00' });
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
    expect(total).toEqual({ invoiced: '0.00', conventional: '-5.00', promo: '0.00', billing: '2.50', payable: '-2.50', forecast: '-2.50' });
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
      total: { invoiced: '0.00', conventional: '0.00', promo: '0.00', billing: '0.00', payable: '0.00', forecast: '0.00' },
    });
  });
});

describe('commission outside the Force', () => {
  const outside = new Set([1]);
  const items = [
    row({ sellerCode: 1, base: '1000.00', discountWeight: '30000.0000', commission: '70.00' }),
    row({ sellerCode: 2, base: '1000.00', discountWeight: '10000.0000', commission: '100.00' }),
  ];
  const panel = commissionPanel({
    items,
    billing: [{ sellerCode: 1, commission: '5.00' }],
    invoiced: [
      { sellerCode: 1, invoiced: '1000.00' },
      { sellerCode: 2, invoiced: '1000.00' },
    ],
    lines: [line({ sellerCode: 1, base: '1000.00', commission: '70.00' })],
    open: [{ sellerCode: 1, base: '50.00', commission: '2.00' }],
    rules: RULES,
    outsideSellerCodes: outside,
  });

  it('lists the seller with invoiced and average discount, without any commission or band', () => {
    expect(panel.sellers[0]).toMatchObject({
      sellerCode: 1,
      outsideForce: true,
      invoiced: '1000.00',
      averageDiscountPercent: '30.0',
      conventional: null,
      promo: null,
      billing: null,
      payable: null,
      forecast: null,
      bands: [],
    });
    expect(panel.sellers[1]).toMatchObject({ sellerCode: 2, outsideForce: false, conventional: '100.00', payable: '100.00' });
  });

  it('keeps the seller out of the commission totals but not out of the invoiced total', () => {
    expect(panel.total).toEqual({ invoiced: '2000.00', conventional: '100.00', promo: '0.00', billing: '0.00', payable: '100.00', forecast: '100.00' });
  });

  it('is decided by the code in the set', () => {
    expect(isCommissionOutsideSeller(outside, 1)).toBe(true);
    expect(isCommissionOutsideSeller(outside, 2)).toBe(false);
    expect(isCommissionOutsideSeller(new Set(), 1)).toBe(false);
  });

  it('prevails over a billing-only rule and gives no forecast', () => {
    const only = commissionPanel({
      items: [row({ sellerCode: 6, base: '100.00' })],
      billing: [{ sellerCode: 6, commission: '9.00' }],
      invoiced: [],
      rules: RULES,
      outsideSellerCodes: new Set([6]),
    });
    expect(only.sellers[0]).toMatchObject({ outsideForce: true, billing: null, payable: null });
    expect(only.total.billing).toBe('0.00');
    expect(forecastCommission(RULES, 1, [{ groupCode: null, base: '100.00', discountPercent: '3' }], outside)).toMatchObject({
      commission: '0.00',
      ratePercent: '0.00',
      lines: [{ ratePercent: '0.00', commission: '0.00', ruleName: null }],
    });
  });
});

describe('forecast of lines the ERP has not computed', () => {
  it('prices each line by its rule and gives the effective rate', () => {
    const result = forecastCommission(RULES, 1, [
      { groupCode: null, base: '100.00', discountPercent: '3' },
      { groupCode: 500, base: '300.00', discountPercent: '0' },
    ]);
    expect(result).toEqual({
      lines: [
        { ratePercent: '7.00', commission: '7.00', ruleName: 'Geral' },
        { ratePercent: '10.00', commission: '30.00', ruleName: 'Grupo' },
      ],
      base: '400.00',
      commission: '37.00',
      ratePercent: '9.25',
    });
    expect(forecastCommission(RULES, 1, []).ratePercent).toBeNull();
  });

  it('applies the discount in cents', () => {
    expect(discountedValue('100.00', '5.1')).toBe('94.90');
    expect(discountedValue('0.05', '50')).toBe('0.03');
    expect(discountedValue('10', '100')).toBe('0.00');
  });
});
