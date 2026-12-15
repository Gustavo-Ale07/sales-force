import { describe, expect, it } from 'vitest';
import {
  isGenericLegacyCustomer,
  portfolioHistory,
  portfolioSituation,
  portfolioTally,
  portfolioTallyUpTo,
  previousMonthSameDay,
  usualMonthlyPurchase,
} from '../src/portfolio.js';

describe('same day of the previous month', () => {
  it.each([
    ['2026-12-15', '2026-11-15'],
    ['2026-12-31', '2026-11-30'],
    ['2026-03-31', '2026-02-28'],
    ['2028-03-30', '2028-02-29'],
    ['2026-01-10', '2025-12-10'],
  ])('%s is compared with %s', (reference, expected) => {
    expect(previousMonthSameDay(reference)).toBe(expected);
  });
});

describe('tally up to a day of the month', () => {
  const bought = (...rows: [string, string][]) => portfolioHistory(rows.map(([month, amount]) => ({ month, amount, documents: 1 })));
  const customers = [
    { history: bought(['2026-11', '10.00']), firstInvoiceDate: '2026-11-05' },
    { history: bought(['2026-10', '10.00'], ['2026-11', '10.00']), firstInvoiceDate: '2026-11-20' },
    { history: bought(['2025-01', '10.00'], ['2026-11', '10.00']), firstInvoiceDate: '2026-11-10' },
    { history: bought(['2026-11', '10.00']), firstInvoiceDate: undefined },
  ];
  it('counts only customers whose first invoice is on or before the day', () => {
    expect(portfolioTallyUpTo(customers, '2026-11', '2026-11-15')).toEqual({ served: 2, newCustomers: 1, reactivated: 1 });
    expect(portfolioTallyUpTo(customers, '2026-11', '2026-11-30')).toEqual({ served: 3, newCustomers: 1, reactivated: 1 });
  });
});

const history = (...rows: [string, string, number?][]) =>
  portfolioHistory(rows.map(([month, amount, documents]) => ({ month, amount, documents: documents ?? 1 })));

const at = (months: string[], reference = '2026-11') => portfolioSituation(history(...months.map((m): [string, string] => [m, '100.00'])), reference);

describe('situation at the reference month', () => {
  it.each([
    ['2026-11', 'active', 0],
    ['2026-09', 'active', 2],
    ['2026-08', 'atRisk', 3],
    ['2026-05', 'atRisk', 6],
    ['2026-04', 'stopped', 7],
    ['2024-11', 'stopped', 24],
  ])('last purchase in %s is %s (%i months)', (last, status, months) => {
    expect(at([last])).toMatchObject({ status, monthsSince: months });
  });

  it('leaves the portfolio after more than 24 months without buying', () => {
    expect(at(['2024-10'])).toBeNull();
    expect(at(['2018-01'])).toBeNull();
    expect(portfolioTally([history(['2024-10', '1.00']), history(['2024-11', '1.00'])], '2026-11').counts).toEqual({
      active: 0,
      atRisk: 0,
      stopped: 1,
      total: 1,
    });
    // Coming back is a reactivation, never a new customer.
    expect(at(['2020-01', '2026-11'])).toMatchObject({ status: 'active', isNew: false, reactivatedAfter: 81 });
  });

  it('is nothing for a customer that never bought, or only bought after the reference month', () => {
    expect(at([])).toBeNull();
    expect(at(['2026-12'])).toBeNull();
  });

  it('ignores purchases after the reference month', () => {
    expect(at(['2026-03', '2026-12'])).toMatchObject({ status: 'stopped', monthsSince: 8, purchased: null });
  });

  it('does not count an empty row (no document and no value) as a purchase', () => {
    expect(portfolioSituation(history(['2026-11', '0', 0]), '2026-11')).toBeNull();
  });

  it('is new when the first purchase ever is in the month', () => {
    expect(at(['2026-11'])).toMatchObject({ isNew: true, reactivatedAfter: null, purchased: '100.00' });
    expect(at(['2026-10', '2026-11'])).toMatchObject({ isNew: false });
    expect(at(['2026-10'])).toMatchObject({ isNew: false, purchased: null });
  });

  it('is reactivated when it was stopped at the end of the previous month and bought in the month', () => {
    // March: eight months before November, seven full months without a purchase.
    expect(at(['2026-03', '2026-11'])).toMatchObject({ status: 'active', isNew: false, reactivatedAfter: 7 });
    // April: it was only at risk at the end of October.
    expect(at(['2026-04', '2026-11'])).toMatchObject({ reactivatedAfter: null });
  });

  it('marks the one month in which a customer passes into stopped', () => {
    expect(at(['2026-04'])).toMatchObject({ justStopped: true });
    expect(at(['2026-03'])).toMatchObject({ justStopped: false });
    expect(at(['2026-05'])).toMatchObject({ justStopped: false });
  });
});

describe('usual monthly purchase', () => {
  it('sums the 12 months ending at the month of the last purchase and divides by 12', () => {
    // Last purchase 2026-06: window 2025-07..2026-06. 2025-06 is out. Purchases in 3 of the 12 months: 1200 + 600 + 300 = 2100 / 12.
    const rows = history(['2025-06', '9000.00'], ['2025-12', '1200.00'], ['2026-04', '600.00'], ['2026-06', '300.00']);
    expect(usualMonthlyPurchase(rows, '2026-11')).toBe('175.00');
  });

  it('includes the first month of the window and ignores purchases after the reference', () => {
    const rows = history(['2025-07', '1200.00'], ['2026-06', '600.00'], ['2026-12', '99999.00']);
    expect(usualMonthlyPurchase(rows, '2026-11')).toBe('150.00');
  });

  it('a single purchase is divided by 12, like a customer with less than 12 months of history', () => {
    expect(usualMonthlyPurchase(history(['2026-03', '1200.00']), '2026-11')).toBe('100.00');
  });

  it('is zero for a customer that never bought', () => {
    expect(usualMonthlyPurchase(history(), '2026-11')).toBe('0.00');
  });
});

describe('generic legacy customer', () => {
  it.each(['CLIENTE NAO IDENTIFICADO - LEGADO', 'Cliente Não Identificado', 'cliente legado', '  nao   identificado '])('%s is generic', (name) => {
    expect(isGenericLegacyCustomer(name)).toBe(true);
  });

  it.each(['PLAC INDUSTRIA LTDA', 'IDENTIFICADO COMERCIO', ''])('%s is a real customer', (name) => {
    expect(isGenericLegacyCustomer(name)).toBe(false);
  });

  it('checks every given name and tolerates missing ones', () => {
    expect(isGenericLegacyCustomer('Fantasia', null, 'CLIENTE LEGADO')).toBe(true);
    expect(isGenericLegacyCustomer(null, undefined)).toBe(false);
  });
});

describe('tally of a portfolio', () => {
  it('counts each situation and the movement of the month, leaving out who never bought', () => {
    const portfolio = [
      history(['2026-11', '1.00']), // new
      history(['2026-01', '1.00'], ['2026-11', '1.00']), // reactivated
      history(['2026-07', '1.00']), // at risk
      history(['2026-04', '1.00']), // stopped this month
      history(),
    ];
    expect(portfolioTally(portfolio, '2026-11')).toEqual({
      counts: { active: 2, atRisk: 1, stopped: 1, total: 4 },
      newCustomers: 1,
      reactivated: 1,
      justStopped: 1,
      served: 2,
    });
  });
});
