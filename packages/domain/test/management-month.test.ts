import { describe, expect, it } from 'vitest';
import { dayOfWorked, invoiceLeadTimes, monthForecast, overdueCustomers, workedDays, workWeight, daysOfMonth, type WorkCalendar } from '../src/management-month.js';

// December 2026 starts on a Tuesday.
const calendar: WorkCalendar = new Map([
  ['2026-12-02', 'holiday'],
  ['2026-12-03', 'half'],
]);

describe('work calendar', () => {
  it('weighs weekends and holidays as nothing and half days as half', () => {
    expect(workWeight('2026-12-05', calendar)).toBe(0);
    expect(workWeight('2026-12-02', calendar)).toBe(0);
    expect(workWeight('2026-12-03', calendar)).toBe(0.5);
    expect(workedDays(daysOfMonth('2026-12').slice(0, 7), calendar)).toBe(3.5);
  });

  it('finds the day on which a number of worked days is complete', () => {
    expect(dayOfWorked('2026-12', 1, calendar)).toBe('2026-12-01');
    expect(dayOfWorked('2026-12', 2.5, calendar)).toBe('2026-12-04');
    expect(dayOfWorked('2026-12', 99, calendar)).toBe('2026-12-31');
  });
});

describe('monthForecast', () => {
  const base = {
    month: '2026-12',
    today: '2026-12-04',
    current: [
      { day: '2026-12-01', value: '100.00' },
      { day: '2026-12-03', value: '50.00' },
    ],
    previous: [{ day: '2026-11-03', value: '80.00' }],
    goal: '1000.00',
    calendar,
  };

  it('projects the average of the closed worked days over the days still to work', () => {
    // Closed: 1 (day 1) + 0.5 (day 3) = 1.5 days, 150 => 100 a day. Remaining from the 4th: 20 days.
    const result = monthForecast(base);
    expect(result).toMatchObject({ expected: '2150.00', closedDays: 1.5, remainingDays: 20, goalPercent: '215.0', low: null, high: null });
  });

  it('never closes below what is already invoiced', () => {
    const result = monthForecast({ ...base, today: '2026-12-31', current: [...base.current, { day: '2026-12-31', value: '999999.00' }] });
    expect(Number(result?.expected)).toBeGreaterThanOrEqual(1000149);
  });

  it('gives a range once three worked days are closed, and accumulates by worked day', () => {
    const result = monthForecast({ ...base, today: '2026-12-08' });
    expect(Number(result?.low)).toBeLessThan(Number(result?.expected));
    expect(Number(result?.high)).toBeGreaterThan(Number(result?.expected));
    expect(result?.curve[0]).toEqual({ workDay: 1, current: '100.00', previous: '0.00' });
    expect(result?.curve[1]).toEqual({ workDay: 2, current: '150.00', previous: '80.00' });
  });

  it('is nothing for a closed month or before the first closed day', () => {
    expect(monthForecast({ ...base, month: '2026-11' })).toBeNull();
    expect(monthForecast({ ...base, today: '2026-12-01' })).toBeNull();
  });
});

describe('invoiceLeadTimes', () => {
  it('takes the median per invoice month and ignores unknown orders', () => {
    expect(
      invoiceLeadTimes([
        { invoiceDay: '2026-12-10', orderDay: '2026-12-08' },
        { invoiceDay: '2026-12-11', orderDay: '2026-12-01' },
        { invoiceDay: '2026-12-12', orderDay: null },
      ]),
    ).toEqual([{ month: '2026-12', medianDays: 6, invoices: 2 }]);
  });
});

describe('overdueCustomers', () => {
  const invoices = (customerCode: number, days: string[]) => days.map((day) => ({ customerCode, day, value: '100.00' }));

  it('lists only who has four purchases and passed the own interval', () => {
    const result = overdueCustomers(
      [
        ...invoices(1, ['2026-01-01', '2026-01-11', '2026-01-21', '2026-01-31']),
        ...invoices(2, ['2026-01-01', '2026-01-11', '2026-01-21']),
        ...invoices(3, ['2026-02-01', '2026-02-11', '2026-02-21', '2026-03-03']),
      ],
      '2026-03-05',
    );
    expect(result).toEqual([{ customerCode: 1, lastPurchase: '2026-01-31', intervalDays: 10, lateDays: 23, averageOrder: '100.00' }]);
  });
});
