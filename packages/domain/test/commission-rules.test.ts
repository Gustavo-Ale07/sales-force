import { describe, expect, it } from 'vitest';
import { abcCurve, abcPeriodMonths } from '../src/abc.js';
import { billingCommission, checkCommissionLines, isBillingOnlySeller, itemCommission, type CommissionRule } from '../src/commission-rules.js';

const band = (rate: string, ceiling: string, basis: 'discount' | 'value' = 'discount') => ({ rate, ceiling, basis, rateType: 'percent' as const });
/** Shape of the registered rules (§9.79), synthetic names. */
const rules: CommissionRule[] = [
  { code: 1, name: 'Geral', kind: 'item', groups: [], sellers: [], bands: [band('10', '0'), band('7', '5.1'), band('6', '7.1'), band('5', '10.1'), band('3', '12.1')] },
  { code: 2, name: 'Grupo', kind: 'item', groups: [5800000], sellers: [], bands: [band('10', '0'), band('7', '10.1')] },
  { code: 4, name: 'Grupo e vendedor', kind: 'item', groups: [6700000], sellers: [32], bands: [band('7', '29.37')] },
  { code: 5, name: 'Faturamento', kind: 'billing', groups: [], sellers: [6], bands: [band('0.3', '50000', 'value'), band('0.5', '100000', 'value')] },
];
const of = (discountPercent: string, groupCode: number | null = null, sellerCode = 1, value = '1000.00') =>
  itemCommission(rules, { sellerCode, groupCode, value, discountPercent });

describe('billing-only seller', () => {
  const only: CommissionRule[] = [
    ...rules.slice(0, 3),
    { code: 5, name: 'Faturamento', kind: 'billing', groups: [], sellers: [6], bands: [band('0.3', '50000', 'value'), band('0.5', '100000', 'value'), band('0.7', '150000', 'value')] },
    { code: 9, name: 'Faturamento geral', kind: 'billing', groups: [], sellers: [], bands: [band('1', '1000', 'value')] },
  ];
  it('is only a seller listed on a billing rule', () => {
    expect(isBillingOnlySeller(only, 6)).toBe(true);
    expect(isBillingOnlySeller(only, 1)).toBe(false);
    expect(isBillingOnlySeller(only, 32)).toBe(false);
    expect(isBillingOnlySeller(only.filter((rule) => rule.code !== 5), 6)).toBe(false);
  });
  it('pays no item commission, rule null, rate 0; others unchanged', () => {
    expect(itemCommission(only, { sellerCode: 6, groupCode: null, value: '1000.00', discountPercent: '0' })).toMatchObject({ rule: null, ratePercent: '0', commission: '0.00' });
    expect(itemCommission(only, { sellerCode: 1, groupCode: null, value: '1000.00', discountPercent: '0' }).commission).toBe('100.00');
    expect(itemCommission(only, { sellerCode: 32, groupCode: 6700000, value: '1000.00', discountPercent: '0' }).commission).toBe('70.00');
  });
  it('billing commission of the synthetic month', () => {
    expect(billingCommission(only, 6, '26646.67')).toBe('79.94');
    expect(billingCommission(only, 6, '200000.00')).toBe('1400.00');
  });
  it('conference ignores their lines', () => {
    const wrong = { sellerCode: 6, groupCode: null, discountPercent: '0', items: 1, base: '1000.00', commission: '1.00' };
    expect(checkCommissionLines(only, [wrong])).toEqual({ checked: 0, mismatched: 0 });
    expect(checkCommissionLines(only, [{ ...wrong, sellerCode: 1 }])).toEqual({ checked: 1, mismatched: 1 });
  });
});

describe('item commission', () => {
  it('pays the first band whose ceiling covers the discount, ceiling included', () => {
    expect(of('0')).toMatchObject({ ratePercent: '10', floor: null, ceiling: '0', commission: '100.00' });
    expect(of('5.1')).toMatchObject({ ratePercent: '7', floor: '0', ceiling: '5.1' });
    expect(of('5.11')).toMatchObject({ ratePercent: '6', floor: '5.1' });
  });

  it('pays nothing above the last band', () => {
    expect(of('12.2')).toMatchObject({ ratePercent: '0', floor: '12.1', ceiling: null, commission: '0.00' });
  });

  it('uses the most specific rule of the group and seller: the same discount pays differently', () => {
    expect(of('9.99').ratePercent).toBe('5');
    expect(of('9.99', 5800000).ratePercent).toBe('7');
    expect(of('20', 6700000, 32).ratePercent).toBe('7');
    expect(of('9.99', 6700000, 1).rule?.code).toBe(1);
  });

  it('rounds half up to cents', () => {
    expect(of('0', null, 1, '0.05').commission).toBe('0.01');
  });
});

describe('billing commission', () => {
  it('only the listed seller; above the last band keeps the last rate', () => {
    expect(billingCommission(rules, 1, '60000')).toBe('0.00');
    expect(billingCommission(rules, 6, '50000')).toBe('150.00');
    expect(billingCommission(rules, 6, '200000')).toBe('1000.00');
  });
});

describe('check against the ERP', () => {
  const line = { sellerCode: 1, groupCode: null, discountPercent: '5', items: 3, base: '300.00', commission: '21.00' };

  it('accepts per-item rounding and returns, and counts a different rate', () => {
    expect(checkCommissionLines(rules, [line, { ...line, commission: '21.01' }, { ...line, base: '-300.00', commission: '-21.00' }])).toEqual({ checked: 3, mismatched: 0 });
    expect(checkCommissionLines(rules, [{ ...line, commission: '30.00' }])).toEqual({ checked: 1, mismatched: 1 });
  });
});

describe('ABC curve', () => {
  it('classes by cumulative value before the product', () => {
    const curve = abcCurve([
      { productCode: 2, value: '15' },
      { productCode: 1, value: '50' },
      { productCode: 1, value: '29' },
      { productCode: 3, value: '4' },
      { productCode: 4, value: '2' },
      { productCode: 5, value: '0' },
    ]);
    expect(curve.items.map((i) => [i.productCode, i.abc])).toEqual([[1, 'A'], [2, 'A'], [3, 'B'], [4, 'C']]);
    expect(curve.total).toBe('100.00');
    expect(curve.classes.map((c) => [c.count, c.value])).toEqual([[2, '94.00'], [1, '4.00'], [1, '2.00']]);
  });

  it('periods end at the month; year is to date', () => {
    expect(abcPeriodMonths('2026-02', 'quarter')).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(abcPeriodMonths('2026-02', 'year')).toEqual(['2026-01', '2026-02']);
  });
});
