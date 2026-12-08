import { describe, expect, it } from 'vitest';
import {
  commissionBucketsFromNotes,
  invoicedWeeksFromDocuments,
  orderBalancesFromDocuments,
  type PanelCommissionNote,
  type PanelDocument,
} from '../src/index.js';

/** Synthetic documents only. */
const doc = (over: Partial<PanelDocument> = {}): PanelDocument => ({
  documentId: 1,
  number: 1,
  sellerCode: 7,
  customerCode: 10,
  date: '2026-11-03',
  month: '2026-11',
  weekStart: '2026-11-02',
  amount: '0',
  orderId: null,
  fromEarlier: false,
  billedMonth: null,
  ...over,
});

const note = (over: Partial<PanelCommissionNote> = {}): PanelCommissionNote => ({
  documentId: 1,
  number: 1,
  sellerCode: 7,
  customerCode: 10,
  date: '2026-11-03',
  month: '2026-11',
  ratePercent: '2',
  promo: false,
  discountFrom: '0',
  discountTo: '0',
  base: '0',
  discountWeight: '0',
  commission: '0',
  ...over,
});

describe('invoiced weeks from documents', () => {
  it('sums exactly per seller, month and week, with the part from earlier orders', () => {
    const rows = invoicedWeeksFromDocuments([
      doc({ documentId: 1, amount: '0.10' }),
      doc({ documentId: 2, amount: '0.20', fromEarlier: true }),
      doc({ documentId: 3, amount: '5', month: '2026-10', weekStart: '2026-09-28' }),
      doc({ documentId: 4, amount: '1', sellerCode: 8 }),
    ]);
    expect(rows).toEqual([
      { sellerCode: 7, month: '2026-10', weekStart: '2026-09-28', invoiced: '5', invoicedFromEarlier: '0' },
      { sellerCode: 7, month: '2026-11', weekStart: '2026-11-02', invoiced: '0.3', invoicedFromEarlier: '0.2' },
      { sellerCode: 8, month: '2026-11', weekStart: '2026-11-02', invoiced: '1', invoicedFromEarlier: '0' },
    ]);
  });

  it('clamps only the sums at zero, a negative document still counting inside them', () => {
    expect(invoicedWeeksFromDocuments([doc({ amount: '10' }), doc({ documentId: 2, amount: '-4' })])[0]?.invoiced).toBe('6');
    expect(invoicedWeeksFromDocuments([doc({ amount: '-4', fromEarlier: true })])[0]).toMatchObject({ invoiced: '0', invoicedFromEarlier: '0' });
  });
});

describe('order balances from documents', () => {
  it('sums per seller, order month and billed month, open ones apart', () => {
    expect(
      orderBalancesFromDocuments([
        doc({ documentId: 1, amount: '3', billedMonth: null }),
        doc({ documentId: 2, amount: '4.5', billedMonth: '2026-12' }),
        doc({ documentId: 3, amount: '1.5', billedMonth: null }),
        doc({ documentId: 4, amount: '-9', sellerCode: 8 }),
      ]),
    ).toEqual([
      { sellerCode: 7, orderMonth: '2026-11', billedMonth: '2026-12', amount: '4.5' },
      { sellerCode: 7, orderMonth: '2026-11', billedMonth: null, amount: '4.5' },
      { sellerCode: 8, orderMonth: '2026-11', billedMonth: null, amount: '0' },
    ]);
  });
});

describe('commission buckets from notes', () => {
  it('sums by seller, month, rate and promo, keeping negatives and the discount range', () => {
    expect(
      commissionBucketsFromNotes([
        note({ documentId: 1, ratePercent: '2', discountFrom: '5', discountTo: '10', base: '100', discountWeight: '750.5000', commission: '2' }),
        note({ documentId: 2, ratePercent: '2.00', discountFrom: '0', discountTo: '3', base: '-300', discountWeight: '-100.2500', commission: '-6' }),
        note({ documentId: 3, ratePercent: '2', promo: true, base: '1', commission: '0.02' }),
      ]),
    ).toEqual([
      { sellerCode: 7, month: '2026-11', ratePercent: '2', promo: false, discountFrom: '0', discountTo: '10', base: '-200', discountWeight: '650.25', commission: '-4' },
      { sellerCode: 7, month: '2026-11', ratePercent: '2', promo: true, discountFrom: '0', discountTo: '0', base: '1', discountWeight: '0', commission: '0.02' },
    ]);
  });

  it('returns nothing for no rows', () => {
    expect(commissionBucketsFromNotes([])).toEqual([]);
    expect(invoicedWeeksFromDocuments([])).toEqual([]);
    expect(orderBalancesFromDocuments([])).toEqual([]);
  });
});
