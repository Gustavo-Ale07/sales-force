import { describe, expect, it } from 'vitest';
import { documentKindOfOrder, documentKindOf, documentVocabulary, type DocumentTopRules } from '../src/document-kind.js';

const rules: DocumentTopRules = { quoteTopCodes: [10, 11], quotationTopCode: 12 };

describe('documentKindOf (J3: the header TOP decides the vocabulary)', () => {
  it.each([
    ['a TOP in quoteTopCodes', 10, 'quote'],
    ['another TOP in quoteTopCodes', 11, 'quote'],
    ['the configured quotation TOP', 12, 'quote'],
    ['any other TOP', 99, 'order'],
    ['no TOP yet', null, 'order'],
  ])('%s', (_name, top, kind) => {
    expect(documentKindOf(top, rules)).toBe(kind);
  });

  it('works with no quote list configured', () => {
    expect(documentKindOf(10, { quoteTopCodes: undefined, quotationTopCode: null })).toBe('order');
  });
});

describe('documentVocabulary', () => {
  it('orders', () => {
    expect(documentVocabulary('order', 7)).toEqual({
      save: 'Confirmar pedido',
      send: 'Enviar ao Sankhya',
      title: 'Pedido nº 7',
      heading: 'PEDIDO Nº 7',
      notSent: 'não enviado',
    });
  });

  it('quotes', () => {
    expect(documentVocabulary('quote', 7)).toEqual({
      save: 'Confirmar orçamento',
      send: 'Enviar orçamento ao Sankhya',
      title: 'Orçamento nº 7',
      heading: 'ORÇAMENTO Nº 7',
      notSent: 'não enviado',
    });
  });

  it('without a number the title has no "nº"', () => {
    expect(documentVocabulary('order', null).title).toBe('Pedido');
    expect(documentVocabulary('quote', null).heading).toBe('ORÇAMENTO');
  });
});

describe('documentKindOfOrder (one name everywhere)', () => {
  const rules = { quoteTopCodes: [1000], quotationTopCode: 1000 };
  it('the current operation decides, even against an older stage', () => {
    expect(documentKindOfOrder(1001, rules, 'quotation')).toBe('order');
    expect(documentKindOfOrder(1000, rules, 'in_dispatch')).toBe('quote');
  });
  it('without the operation or the quote list, the stage read from Sankhya decides', () => {
    expect(documentKindOfOrder(null, rules, 'quotation')).toBe('quote');
    expect(documentKindOfOrder(1000, null, 'in_dispatch')).toBe('order');
  });
});
