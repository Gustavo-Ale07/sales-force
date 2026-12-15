import { describe, expect, it } from 'vitest';
import {
  businessDaysOfMonth,
  displayName,
  managementCalendar,
  managementMonthRows,
  managementSellerAnalysis,
  managementTotal,
  shiftMonth,
  type ManagementData,
} from '../src/management.js';

const sale = (sellerCode: number, month: string, weekStart: string, invoiced: string, invoicedFromEarlier = '0') => ({
  sellerCode,
  month,
  weekStart,
  invoiced,
  invoicedFromEarlier,
});
const order = (sellerCode: number, orderMonth: string, billedMonth: string | null, amount: string) => ({ sellerCode, orderMonth, billedMonth, amount });
const goal = (sellerCode: number, month: string, revenueTarget: string, scope: 'general' | 'products' = 'general') => ({
  sellerCode,
  month,
  revenueTarget,
  quantityTarget: '0',
  scope,
});

describe('management calendar', () => {
  it('uses today for the current month and the last day otherwise; the week starts on Monday', () => {
    expect(managementCalendar('2026-12', '2026-12-08')).toMatchObject({ referenceDate: '2026-12-08', weekStart: '2026-12-07' });
    expect(managementCalendar('2026-11', '2026-12-08')).toMatchObject({ referenceDate: '2026-11-30', weekStart: '2026-11-30' });
    // Sunday belongs to the week of the previous Monday, even across months.
    expect(managementCalendar('2026-11', '2026-11-01')).toMatchObject({ referenceDate: '2026-11-01', weekStart: '2026-10-26' });
  });

  it('offers the last twelve months, newest first', () => {
    const { availableMonths } = managementCalendar('2026-12', '2026-12-08');
    expect(availableMonths).toHaveLength(12);
    expect(availableMonths[0]).toBe('2026-12');
    expect(availableMonths[11]).toBe('2026-01');
    // Months before the first month the ERP has are not offered.
    expect(managementCalendar('2026-12', '2026-12-08', '2026-07').availableMonths).toEqual(['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07']);
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('management month figures', () => {
  const data: ManagementData = {
    sales: [
      sale(10, '2026-11', '2026-11-02', '600.10', '999'),
      sale(10, '2026-11', '2026-11-30', '39.90'),
      sale(10, '2026-10', '2026-10-05', '999'),
      sale(20, '2026-11', '2026-11-30', '50'),
    ],
    orders: [
      order(10, '2026-11', null, '100'),
      order(10, '2026-09', '2026-12', '60'),
      // Billed inside the month: not open at its end.
      order(10, '2026-10', '2026-11', '100'),
      order(10, '2026-10', '2026-10', '300'),
      // Placed after the month.
      order(10, '2026-12', null, '7000'),
      order(40, '2025-01', null, '5'),
    ],
    goals: [goal(10, '2026-11', '1000'), goal(10, '2026-11', '5', 'products'), goal(20, '2026-11', '0'), goal(30, '2026-11', '200'), goal(10, '2026-10', '77')],
  };
  const rows = managementMonthRows(data, '2026-11', '2026-11-30');

  it('computes every figure of one seller with decimal arithmetic', () => {
    expect(rows.find((r) => r.sellerCode === 10)?.figures).toEqual({
      goal: '1000.00',
      week: '39.90',
      invoiced: '640.00',
      openOrders: '160.00',
      total: '800.00',
      previousBalance: '160.00',
      monthSales: '640.00',
      missing: '200.00',
      invoicedPercent: '64.0',
      openPercent: '16.0',
      missingPercent: '20.0',
      totalPercent: '80.0',
      attainedPercent: '64.0',
    });
  });

  it('treats a zero or missing goal as no goal: no percents, no missing', () => {
    expect(rows.find((r) => r.sellerCode === 20)?.figures).toMatchObject({
      goal: null,
      missing: null,
      invoicedPercent: null,
      totalPercent: null,
      attainedPercent: null,
      invoiced: '50.00',
    });
  });

  it('lists sellers with a goal or any value, including a very old open order', () => {
    expect(rows.map((r) => r.sellerCode).sort((a, b) => a - b)).toEqual([10, 20, 30, 40]);
    expect(rows.find((r) => r.sellerCode === 30)?.figures).toMatchObject({ goal: '200.00', total: '0.00', missing: '200.00', attainedPercent: '0.0' });
  });

  it('totals the given rows; the goal is the sum of the non-null goals', () => {
    expect(managementTotal(rows)).toMatchObject({ goal: '1200.00', invoiced: '690.00', openOrders: '165.00', total: '855.00', previousBalance: '165.00', monthSales: '690.00', missing: '345.00' });
    expect(managementTotal(rows.filter((r) => r.sellerCode === 20))).toMatchObject({ goal: null, missing: null });
  });

  const december = (orders: ManagementData['orders'], sales: ManagementData['sales'] = [], frozen: ManagementData['frozen'] = null) =>
    managementMonthRows({ sales, orders, goals: [], frozen }, '2026-12', '2026-12-10')[0]?.figures;

  it('previous balance: everything ordered before the month, of any earlier month, not invoiced at its turn', () => {
    const balanceOf = (orderMonth: string, billedMonth: string | null) => december([order(1, orderMonth, billedMonth, '20')])?.previousBalance;
    expect(balanceOf('2026-11', null)).toBe('20.00');
    expect(balanceOf('2026-11', '2026-12')).toBe('20.00');
    expect(balanceOf('2026-08', null)).toBe('20.00');
    expect(balanceOf('2026-08', '2026-12')).toBe('20.00');
    expect(balanceOf('2026-08', '2026-10')).toBeUndefined();
    expect(balanceOf('2026-11', '2026-11')).toBeUndefined();
  });

  it('month sales are the orders of the month: an old order invoiced now is not counted again, and only the invoiced part of it leaves', () => {
    // 80 of this month still open; an August order of which 30 was invoiced now and 70 stays open.
    const figures = december(
      [order(1, '2026-12', null, '80'), order(1, '2026-08', '2026-12', '30'), order(1, '2026-08', null, '70')],
      [sale(1, '2026-12', '2026-12-07', '30')],
    );
    expect(figures).toMatchObject({ invoiced: '30.00', openOrders: '150.00', previousBalance: '100.00', monthSales: '80.00' });
  });

  it('shows the balance taken at the turn; sales still leave out only what is really there of the earlier orders', () => {
    const frozen = { month: '2026-12', rows: [{ sellerCode: 1, amount: '100' }] };
    // The earlier order of 100 was cut to 40 after the balance was taken.
    expect(december([order(1, '2026-12', null, '80'), order(1, '2026-11', null, '40')], [], frozen)).toMatchObject({
      previousBalance: '100.00',
      monthSales: '80.00',
    });
    // A balance taken for another month is ignored.
    expect(december([order(1, '2026-11', null, '40')], [], { ...frozen, month: '2026-11' })).toMatchObject({ previousBalance: '40.00' });
    // A seller with only a frozen balance (the order is gone) is still listed.
    expect(december([], [], frozen)).toMatchObject({ previousBalance: '100.00', monthSales: '0.00' });
  });

  it('never reports a negative missing value', () => {
    const over = managementMonthRows({ sales: [sale(1, '2026-11', '2026-11-02', '300')], orders: [], goals: [goal(1, '2026-11', '100')] }, '2026-11', '2026-11-30');
    expect(over[0]?.figures).toMatchObject({ missing: '0.00', missingPercent: '0.0', attainedPercent: '300.0' });
  });
});

describe('management seller analysis', () => {
  const monthly = (month: string, value: string) => sale(10, month, `${month}-02`, value);
  const sales = [
    // six months before November 2026: average 100
    ...['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) => monthly(m, '100')),
    monthly('2026-11', '120'),
    monthly('2025-11', '80'),
  ];
  const analysis = managementSellerAnalysis(
    {
      sales,
      orders: [],
      goals: [goal(10, '2026-11', '150'), goal(10, '2026-12', '10')],
      products: [
        { sellerCode: 10, month: '2026-11', productCode: 1, value: '5' },
        { sellerCode: 10, month: '2026-11', productCode: 2, value: '50' },
        { sellerCode: 10, month: '2026-11', productCode: 3, value: '0' },
        { sellerCode: 10, month: '2026-10', productCode: 1, value: '9' },
        { sellerCode: 99, month: '2026-11', productCode: 9, value: '9999' },
      ],
    },
    10,
    '2026-11',
    '2026-11-30',
  );

  it('rates performance against the average of the six previous months', () => {
    expect(analysis.performance).toEqual({ level: 'high', percent: '20.0' });
  });

  it('keeps the middle band within five percent and has no rating without history', () => {
    const rate = (value: string) =>
      managementSellerAnalysis({ sales: [...sales.slice(0, 6), monthly('2026-11', value)], orders: [], goals: [], products: [] }, 10, '2026-11', '2026-11-30').performance;
    expect(rate('105')).toEqual({ level: 'medium', percent: '5.0' });
    expect(rate('95')).toEqual({ level: 'medium', percent: '-5.0' });
    expect(rate('94')).toEqual({ level: 'low', percent: '-6.0' });
    expect(managementSellerAnalysis({ sales: [monthly('2026-11', '1')], orders: [], goals: [], products: [] }, 10, '2026-11', '2026-11-30').performance).toEqual({ level: null, percent: null });
  });

  it('counts distinct products with value and compares with the previous month', () => {
    expect(analysis.productCount).toBe(2);
    expect(analysis.productCountDelta).toBe(1);
    expect(analysis.topProducts).toEqual([
      { productCode: 2, value: '50.00' },
      { productCode: 1, value: '5.00' },
    ]);
  });

  it('builds the two-year evolution, leaving the months after the selected one empty', () => {
    expect(analysis.evolution.year).toBe(2026);
    expect(analysis.evolution.previousYear).toBe(2025);
    expect(analysis.evolution.months).toHaveLength(12);
    expect(analysis.evolution.months[10]).toEqual({ month: 11, current: '120.00', previous: '80.00', goal: '150.00' });
    expect(analysis.evolution.months[11]).toEqual({ month: 12, current: null, previous: '0.00', goal: '10.00' });
  });

  it('compares quarter, semester and year', () => {
    expect(analysis.comparisons.quarter).toEqual({ value: '320.00', percent: '6.7', againstFrom: '2026-06', againstTo: '2026-08' });
    expect(analysis.comparisons.semester).toEqual({ value: '620.00', percent: '520.0', againstFrom: '2025-12', againstTo: '2026-05' });
    expect(analysis.comparisons.year).toEqual({ value: '720.00', percent: '800.0', againstFrom: '2025-01', againstTo: '2025-11' });
  });
});

describe('display names', () => {
  it('title-cases in pt-BR keeping short connectors lowercase', () => {
    expect(displayName('MARIA DAS DORES DE ÁVILA E SILVA')).toBe('Maria das Dores de Ávila e Silva');
    expect(displayName('  JOAO.SOUZA ')).toBe('Joao.Souza');
    expect(displayName('DA SILVA-NETO')).toBe('Da Silva-Neto');
  });
});

describe('months before the history of the ERP', () => {
  it('are unknown, never zero, and give no variation', () => {
    const sales = ['2026-07', '2026-08', '2026-11'].map((month) => ({ sellerCode: 10, month, weekStart: `${month}-01`, invoiced: '100', invoicedFromEarlier: '0' }));
    const result = managementSellerAnalysis({ sales, orders: [], goals: [], products: [] }, 10, '2026-11', '2026-11-30', '2026-07');
    expect(result.evolution.months[0]).toMatchObject({ current: null, previous: null });
    expect(result.evolution.months[6]).toMatchObject({ current: '100.00', previous: null });
    expect(result.comparisons.year.percent).toBeNull();
    expect(result.comparisons.semester.percent).toBeNull();
    // Average of the four known months before November: (100 + 100 + 0 + 0) / 4.
    expect(result.performance).toEqual({ level: 'high', percent: '100.0' });
  });
});

describe('performance against the average while the month is in progress', () => {
  const monthly = (month: string, value: string) => sale(10, month, `${month}-01`, value);
  const run = (months: string[], current: string, month: string, today: string | null) =>
    managementSellerAnalysis(
      { sales: [...months.map((of) => monthly(of, '1000')), monthly(month, current)], orders: [], goals: [], products: [] },
      10,
      month,
      `${month}-01`,
      null,
      today,
    );
  const sixBefore = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

  it('counts business days of the month in progress', () => {
    expect(businessDaysOfMonth('2026-12', '2026-12-15')).toEqual({ elapsed: 11, total: 23 });
    expect(businessDaysOfMonth('2026-12', '2026-12-31')).toEqual({ elapsed: 23, total: 23 });
    expect(businessDaysOfMonth('2026-12', '2026-12-05')).toEqual({ elapsed: 4, total: 23 });
    expect(businessDaysOfMonth('2026-11', '2026-12-15')).toBeNull();
  });

  it('mid-month: the average is prorated by business days passed', () => {
    const analysis = run(sixBefore, '500', '2026-12', '2026-12-15');
    expect(analysis.performanceBase.average).toBe('478.26');
    expect(analysis.performance.percent).toBe('4.5');
  });

  it('last day of the month: the whole average', () => {
    expect(run(sixBefore, '1000', '2026-12', '2026-12-31').performance.percent).toBe('0.0');
  });

  it('closed month: whole average, as before', () => {
    expect(run(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'], '500', '2026-11', '2026-12-15').performance.percent).toBe('-50.0');
  });

  it('january looks at the months of the year before', () => {
    const analysis = run(['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'], '500', '2026-01', '2026-01-15');
    expect(analysis.performanceBase.average).toBe('500.00');
    expect(analysis.performance.percent).toBe('0.0');
  });
});
