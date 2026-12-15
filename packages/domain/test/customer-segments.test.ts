import { describe, expect, it } from 'vitest';
import { customerPurchaseSegments, customerSegmentWindows } from '../src/customer-segments.js';

describe('customerSegmentWindows (America/Sao_Paulo)', () => {
  it('uses the Sao Paulo calendar day, not the UTC one', () => {
    // 2026-12-14 (Monday) 01:00 UTC is still Sunday 22:00 in Sao Paulo.
    const w = customerSegmentWindows(new Date('2026-12-14T01:00:00Z'));
    expect(w.today).toBe('2026-12-13');
    expect(w.weekStart).toBe('2026-12-07');
    expect(w.monthStart).toBe('2026-12-01');
    expect(w.thirtyDaysAgo).toBe('2026-11-13');
  });

  it('week starts Monday', () => {
    const w = customerSegmentWindows(new Date('2026-12-15T15:00:00Z')); // Tuesday
    expect(w.weekStart).toBe('2026-12-14');
  });
});

describe('customerPurchaseSegments', () => {
  const w = customerSegmentWindows(new Date('2026-12-15T15:00:00Z'));
  it('today implies week and month', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: '2026-12-15', boughtThisMonthByTotals: false, everBought: true }, w);
    expect(s).toMatchObject({ today: true, week: true, month: true, noOrders30d: false, never: false });
  });
  it('bought last Sunday: not this week', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: '2026-12-13', boughtThisMonthByTotals: false, everBought: true }, w);
    expect(s).toMatchObject({ today: false, week: false, month: true });
  });
  it('more than 30 days without buying', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: '2026-11-01', boughtThisMonthByTotals: false, everBought: true }, w);
    expect(s).toMatchObject({ month: false, noOrders30d: true, never: false });
  });
  it('exactly 30 days ago still counts as recent', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: '2026-11-15', boughtThisMonthByTotals: false, everBought: true }, w);
    expect(s.noOrders30d).toBe(false);
  });
  it('never bought', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: null, boughtThisMonthByTotals: false, everBought: false }, w);
    expect(s).toMatchObject({ never: true, noOrders30d: false, month: false });
  });
  it('monthly totals alone mark the month', () => {
    const s = customerPurchaseSegments({ lastPurchaseDate: null, boughtThisMonthByTotals: true, everBought: true }, w);
    expect(s).toMatchObject({ month: true, noOrders30d: false });
  });
});
