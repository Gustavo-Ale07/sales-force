import { describe, expect, it } from 'vitest';
import {
  TOP_NAME_FALLBACK,
  canConvertQuote,
  convertTargetTopCodes,
  defaultNewDocumentTopCode,
  eligibleOrderTopCodesOf,
  isIpiFreeTop,
  isQuotationTopCode,
  isQuoteTopCode,
  orderTopOptions,
  topNameOf,
  resolveOrderTopCode,
  sellableNegotiationTypes,
  validateConfigurationConsistency,
  validateDraftInvariants,
  type InstallationConfiguration,
} from '../src/index.js';
import { makeConfig } from './fixtures.js';

const withSales = (patch: Partial<InstallationConfiguration['sales']>): InstallationConfiguration =>
  makeConfig((c) => ({ ...c, sales: { ...c.sales, ...patch } }));

describe('order TOP (D-A / D-B)', () => {
  const config = withSales({ orderTopCode: 3001, quotationTopCode: 1000, eligibleOrderTopCodes: [3001, 1000] });

  it('uses the configured default TOP when the request names none', () => {
    expect(resolveOrderTopCode(undefined, config.sales)).toEqual({ ok: true, value: 3001 });
    expect(resolveOrderTopCode(null, config.sales)).toEqual({ ok: true, value: 3001 });
  });

  it('accepts an eligible TOP and refuses any other', () => {
    expect(resolveOrderTopCode(1000, config.sales)).toEqual({ ok: true, value: 1000 });
    expect(resolveOrderTopCode(1051, config.sales)).toEqual({ ok: false, code: 'order_top_not_eligible' });
  });

  it('without an explicit list the eligible TOPs are the order and quotation TOPs', () => {
    const sales = withSales({ orderTopCode: 3001, quotationTopCode: 1000 }).sales;
    expect(eligibleOrderTopCodesOf(sales)).toEqual([3001, 1000]);
  });

  it('with no TOP configured at all there is nothing to store', () => {
    const sales = withSales({ orderTopCode: null, quotationTopCode: null }).sales;
    expect(resolveOrderTopCode(undefined, sales)).toEqual({ ok: true, value: null });
    expect(resolveOrderTopCode(3001, sales)).toEqual({ ok: false, code: 'order_top_not_eligible' });
  });

  it('a quotation is an order whose TOP is the quotation TOP', () => {
    expect(isQuotationTopCode(1000, config.sales)).toBe(true);
    expect(isQuotationTopCode(3001, config.sales)).toBe(false);
    expect(isQuotationTopCode(null, config.sales)).toBe(false);
  });
});

describe('TOP names and quote marks (owner 2026-11-30)', () => {
  const sales = withSales({
    orderTopCode: 1001,
    quotationTopCode: 1000,
    quoteTopCodes: [1000],
    eligibleOrderTopCodes: [1000, 1001, 2209],
    topLabels: [
      { code: 1000, label: 'ORÇAMENTO DE VENDA' },
      { code: 1001, label: ' PEDIDO DE VENDA ' },
      { code: 2209, label: '   ' },
    ],
  }).sales;

  it('the name is the trimmed Sankhya description; a blank or missing one gives the neutral fallback, never the code', () => {
    expect(topNameOf(1000, sales)).toBe('ORÇAMENTO DE VENDA');
    expect(topNameOf(1001, sales)).toBe('PEDIDO DE VENDA');
    expect(topNameOf(2209, sales)).toBe(TOP_NAME_FALLBACK);
    expect(topNameOf(9999, sales)).toBe(TOP_NAME_FALLBACK);
    expect(topNameOf(null, sales)).toBeNull();
    expect(TOP_NAME_FALLBACK).not.toMatch(/\d/);
  });

  it('a quote TOP is the quotation TOP or any TOP of the quote group', () => {
    expect(isQuoteTopCode(1000, sales)).toBe(true);
    expect(isQuoteTopCode(1001, sales)).toBe(false);
    expect(isQuoteTopCode(null, sales)).toBe(false);
    const group = withSales({ quotationTopCode: null, quoteTopCodes: [7] }).sales;
    expect(isQuoteTopCode(7, group)).toBe(true);
  });

  it('options list every eligible TOP with its name and quote mark', () => {
    expect(orderTopOptions(sales)).toEqual([
      { code: 1000, name: 'ORÇAMENTO DE VENDA', isQuote: true },
      { code: 1001, name: 'PEDIDO DE VENDA', isQuote: false },
      { code: 2209, name: TOP_NAME_FALLBACK, isQuote: false },
    ]);
  });

  it('the default for a new document is the sales order, never a quote (owner 2026-12-07); quotes stay in the list', () => {
    expect(defaultNewDocumentTopCode(sales)).toBe(1001);
    const quoteAsDefault = withSales({ orderTopCode: 1000, quotationTopCode: 1000, eligibleOrderTopCodes: [1000, 1001] }).sales;
    expect(defaultNewDocumentTopCode(quoteAsDefault)).toBe(1001);
    expect(orderTopOptions(sales).some((option) => option.isQuote)).toBe(true);
    const noQuote = withSales({ orderTopCode: 1001, quotationTopCode: null, quoteTopCodes: [], eligibleOrderTopCodes: [1001] }).sales;
    expect(defaultNewDocumentTopCode(noQuote)).toBe(1001);
    const notEligible = withSales({ orderTopCode: 1001, quotationTopCode: 1000, eligibleOrderTopCodes: [1001] }).sales;
    expect(defaultNewDocumentTopCode(notEligible)).toBe(1001);
  });

  it('conversion targets are the eligible TOPs that are not quotes', () => {
    expect(convertTargetTopCodes(sales)).toEqual([1001, 2209]);
  });

  it('canConvertQuote needs a quote, the edit rule satisfied and at least one target', () => {
    expect(canConvertQuote({ isQuote: true, canEdit: true, targetCount: 2 })).toBe(true);
    expect(canConvertQuote({ isQuote: false, canEdit: true, targetCount: 2 })).toBe(false);
    expect(canConvertQuote({ isQuote: true, canEdit: false, targetCount: 2 })).toBe(false);
    expect(canConvertQuote({ isQuote: true, canEdit: true, targetCount: 0 })).toBe(false);
  });
});

describe('sellable negotiation types', () => {
  it('lists only sellable types; absent flag means sellable', () => {
    const sales = withSales({
      negotiationTypes: [
        { code: 1, label: 'A' },
        { code: 23, label: 'DEVOLUCAO', sellable: false },
        { code: 3, label: 'C', sellable: true },
      ],
    }).sales;
    expect(sellableNegotiationTypes(sales).map((t) => t.code)).toEqual([1, 3]);
  });

  it('a draft with a non-sellable negotiation type is refused', () => {
    const config = withSales({
      defaultNegotiationTypeCode: null,
      negotiationTypes: [{ code: 23, label: 'DEVOLUCAO', sellable: false }, { code: 2, label: 'OK' }],
    });
    const base = { customerCode: 1, sellerCode: 1, status: 'draft' as const, notes: null, items: [], estimatedTotal: '0.00' };
    expect(validateDraftInvariants({ ...base, negotiationTypeCode: 23 }, config).map((i) => i.code)).toContain('negotiation_type_not_configured');
    expect(validateDraftInvariants({ ...base, negotiationTypeCode: 2 }, config).map((i) => i.code)).not.toContain('negotiation_type_not_configured');
  });
});

describe('configuration consistency for negotiation types', () => {
  it('a non-sellable default negotiation type is reported', () => {
    const config = withSales({ defaultNegotiationTypeCode: 23, negotiationTypes: [{ code: 23, label: 'DEVOLUCAO', sellable: false }] });
    expect(validateConfigurationConsistency(config).map((i) => i.code)).toContain('default_negotiation_type_not_sellable');
  });
});

describe('isIpiFreeTop (owner rule 2026-12-01: the mirrored rule, never the name)', () => {
  const rule = (code: number, hasIpi: boolean | null, addsIpiToTotal: boolean | null) => ({
    code,
    hasIpi,
    addsIpiToTotal,
    priceBase: 'P',
    bonus: false,
    quote: null,
    sharedDifal: null,
    alwaysRequiresRelease: null,
  });
  const sales = { topRules: [rule(31, false, false), rule(11, true, true), rule(21, null, null)] } as never;
  it('is IPI free when TEMIPI or SOMARIPI is N', () => {
    expect(isIpiFreeTop(sales, 31)).toBe(true);
    expect(isIpiFreeTop({ topRules: [rule(7, true, false)] } as never, 7)).toBe(true);
  });
  it('keeps the current estimate when the rule says IPI, was not read, or was not synced', () => {
    expect(isIpiFreeTop(sales, 11)).toBe(false);
    expect(isIpiFreeTop(sales, 21)).toBe(false);
    expect(isIpiFreeTop(sales, 9999)).toBe(false);
    expect(isIpiFreeTop({} as never, 31)).toBe(false);
    expect(isIpiFreeTop(sales, null)).toBe(false);
  });
});
