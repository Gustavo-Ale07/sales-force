import { defaultUnconfiguredConfiguration, type InstallationConfiguration } from '@salesforce/domain';
import { buildIncluirNotaBody, usesInformedPrice, type WrittenOrder } from '@salesforce/sankhya';
import { describe, expect, it } from 'vitest';
import {
  applyPriceOverride,
  buildOrderRequest,
  businessDate,
  dryRunRecord,
  erpPricedLines,
  resolveHeader,
  verifyWrittenOrder,
  type DeliveryItem,
  type DeliveryOrder,
} from '../../src/integration/order-request.js';

const ORDER: DeliveryOrder = {
  id: '018f0000-0000-7000-8000-000000000001',
  customerCode: 77,
  sellerCode: 9,
  negotiationTypeCode: 11,
  topCode: null,
  carrierCode: null,
  freightType: 'FOB',
  expedicao: false,
  notes: 'Entregar pela manhã, falar com Maria 11 99999-0000',
  createdAt: new Date('2026-10-30T02:30:00Z'),
};
const ITEM: DeliveryItem = { productCode: 4158, unit: 'PT', quantity: '0.2000', unitListPrice: '10.500000', discountPercent: '8.00', priceState: 'priced' };

function config(over: Partial<InstallationConfiguration['sales']> = {}, company: number | null = 1): InstallationConfiguration {
  const base = defaultUnconfiguredConfiguration();
  return {
    ...base,
    general: { ...base.general, enabledCompanyCodes: [1], defaultCompanyCode: company },
    sales: { ...base.sales, orderTopCode: 1001, eligibleOrderTopCodes: [1000, 1001], orderStockLocationCode: 209, ...over },
  };
}

describe('resolveHeader (D-8: nothing literal)', () => {
  it('takes company, TOP and stock location from the configuration and the date in the business zone', () => {
    const header = resolveHeader(ORDER, config());
    expect(header).toEqual({ ok: true, value: { v: 1, companyCode: 1, topCode: 1001, stockLocationCode: 209, carrierCode: null, orderDate: '2026-10-29' } });
  });

  it('prefers the order TOP and refuses one that is not eligible', () => {
    expect(resolveHeader({ ...ORDER, topCode: 1000 }, config())).toMatchObject({ ok: true, value: { topCode: 1000 } });
    expect(resolveHeader({ ...ORDER, topCode: 1051 }, config())).toMatchObject({ ok: false, code: 'top_not_eligible' });
  });

  it.each([
    [config({}, null), 'missing_company'],
    [config({ orderTopCode: null }), 'missing_top'],
    [config({ orderStockLocationCode: null }), 'missing_stock_location'],
  ] as const)('refuses an incomplete configuration (%#)', (cfg, code) => {
    expect(resolveHeader(ORDER, cfg)).toMatchObject({ ok: false, code });
  });

  it('businessDate uses America/Sao_Paulo', () => {
    expect(businessDate(new Date('2026-10-30T02:59:00Z'))).toBe('2026-10-29');
    expect(businessDate(new Date('2026-10-30T03:00:00Z'))).toBe('2026-10-30');
  });
});

describe('buildOrderRequest', () => {
  const header = { v: 1 as const, companyCode: 1, topCode: 1001, stockLocationCode: 209, carrierCode: null, orderDate: '2026-10-29' };

  it('maps every field from the order, canonical decimals, zero discount as none', () => {
    const built = buildOrderRequest(ORDER, [ITEM, { ...ITEM, productCode: 1440, quantity: '2.0000', discountPercent: '0.00' }], header, 'AD_TESTE');
    expect(built).toMatchObject({
      ok: true,
      value: {
        originId: ORDER.id,
        originField: 'AD_TESTE',
        customerCode: 77,
        sellerCode: 9,
        negotiationTypeCode: 11,
        items: [
          { productCode: 4158, quantity: '0.2', unit: 'PT', discountPercent: '8' },
          { productCode: 1440, quantity: '2', unit: 'PT', discountPercent: null },
        ],
      },
    });
  });

  it.each([
    [{ ...ORDER, negotiationTypeCode: null }, [ITEM], 'missing_negotiation_type'],
    [ORDER, [], 'no_items'],
    [ORDER, [{ ...ITEM, unit: null }], 'missing_unit'],
    [ORDER, [{ ...ITEM, priceState: 'none', unitListPrice: null }], 'no_price'],
    [ORDER, [{ ...ITEM, priceState: 'zero' }], 'no_price'],
  ] as const)('refuses an order that cannot be sent (%#)', (order, items, code) => {
    expect(buildOrderRequest(order, items, header, 'AD_TESTE')).toMatchObject({ ok: false, code });
  });
});

describe('PRICEVER-1: explicit price for a customer with a chosen price version', () => {
  const header = { v: 1 as const, companyCode: 1, topCode: 1001, stockLocationCode: 209, carrierCode: null, orderDate: '2026-10-29' };
  const plain = { ...ITEM, discountPercent: '0.00' };

  it('sends VLRUNIT of every line (INFORMARPRECO True) even without a discount, only when the flag is on', () => {
    const off = buildOrderRequest(ORDER, [plain], header, 'AD_TESTE');
    const on = buildOrderRequest(ORDER, [plain], header, 'AD_TESTE', true);
    expect(off.ok && usesInformedPrice(off.value)).toBe(false);
    expect(on.ok && usesInformedPrice(on.value)).toBe(true);
    if (on.ok) expect(JSON.stringify(buildIncluirNotaBody(on.value))).toContain('"INFORMARPRECO":"True"');
    if (off.ok) expect(JSON.stringify(buildIncluirNotaBody(off.value))).toContain('"INFORMARPRECO":"False"');
  });

  it('verifies against the chosen version price: a stored price from the current version is a price divergence', () => {
    const written = (price: string): WrittenOrder => ({ items: [{ productCode: 4158, quantity: '0.2', unitPrice: price, discountPercent: null, discountAmount: null, ipiAmount: null }], ipiAmount: null, totalAmount: null }) as unknown as WrittenOrder;
    const chosen = new Map([[4158, '10.5']]);
    expect(verifyWrittenOrder([plain], written('10.5'), new Map(), chosen, 'force')).toEqual({ ok: true });
    expect(verifyWrittenOrder([plain], written('11'), new Map(), chosen, 'force')).toMatchObject({ ok: false, code: 'price_divergence' });
  });
});

describe('PRICEVER-1: applyPriceOverride', () => {
  const stored = { ...ITEM, discountPercent: '0.00', unitListPrice: '7.900000' };
  it('is a no-op without an override', () => {
    expect(applyPriceOverride([stored], null, 'force')).toEqual({ ok: true, items: [stored] });
  });
  it('turns a product missing from the chosen version into Sem preco (no_price at build), never the old price', () => {
    const result = applyPriceOverride([stored], new Map([[1, '1']]), 'force');
    expect(result).toMatchObject({ ok: true, items: [{ unitListPrice: null, priceState: 'none' }] });
  });
  it('force mode: a stored price different from the chosen version is a price change, not adopted', () => {
    expect(applyPriceOverride([{ ...stored, unitListPrice: '8.300000' }], new Map([[4158, '7.9']]), 'force')).toEqual({ ok: false, productCode: 4158 });
    expect(applyPriceOverride([stored], new Map([[4158, '7.9']]), 'force')).toMatchObject({ ok: true });
  });
  it('erp mode (Editar/Transformar): the chosen price is sent explicitly even when the stored one differs', () => {
    expect(applyPriceOverride([{ ...stored, unitListPrice: '8.300000' }], new Map([[4158, '7.9']]), 'erp')).toMatchObject({
      ok: true,
      items: [{ unitListPrice: '7.9', priceState: 'priced' }],
    });
  });
});

describe('dryRunRecord (D-6)', () => {
  const header = { v: 1 as const, companyCode: 1, topCode: 1001, stockLocationCode: 209, carrierCode: null, orderDate: '2026-10-29' };
  const built = buildOrderRequest(ORDER, [ITEM], header, 'AD_TESTE');
  if (!built.ok) throw new Error('fixture');

  it('keeps codes and values but replaces the note by its hash', () => {
    const record = dryRunRecord(built.value);
    const text = JSON.stringify(record.payload);
    expect(text).not.toContain('Maria');
    expect(text).not.toContain('99999');
    expect(text).toMatch(/"OBSERVACAO":\{"\$":"sha256:[0-9a-f]{64}"\}/);
    expect(text).toContain(ORDER.id);
    expect(text).toContain('"CODTIPOPER":{"$":"1001"}');
    expect(record.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic', () => {
    expect(dryRunRecord(built.value)).toEqual(dryRunRecord(built.value));
  });

  it('shows AD_EXPEDICAO as N for an unmarked order and as S for a marked one (D-O)', () => {
    const text = JSON.stringify(dryRunRecord(built.value).payload);
    expect(text).toContain('"AD_EXPEDICAO":{"$":"N"}');
    const marked = buildOrderRequest({ ...ORDER, expedicao: true }, [ITEM], header, 'AD_TESTE');
    if (!marked.ok) throw new Error('fixture');
    expect(JSON.stringify(dryRunRecord(marked.value).payload)).toContain('"AD_EXPEDICAO":{"$":"S"}');
  });
});

describe('verifyWrittenOrder (D-7)', () => {
  const written = (over: Partial<WrittenOrder['items'][number]> = {}): WrittenOrder => ({
    erpOrderNumber: 5000,
    confirmed: true,
    totalAmount: null,
    ipiAmount: null,
    items: [{ productCode: 4158, quantity: '0.2', unitPrice: '10.5', discountPercent: '8', discountAmount: '0.17', ipiAmount: null, ...over }],
  });

  it('accepts equal price and discount regardless of trailing zeros', () => {
    expect(verifyWrittenOrder([ITEM], written())).toEqual({ ok: true });
  });

  it('flags a different unit price, an ignored discount and a missing line', () => {
    expect(verifyWrittenOrder([ITEM], written({ unitPrice: '11' }))).toMatchObject({ ok: false, code: 'price_divergence', productCode: 4158 });
    expect(verifyWrittenOrder([ITEM], written({ discountPercent: null }))).toMatchObject({ ok: false, code: 'discount_divergence' });
    expect(verifyWrittenOrder([ITEM], { ...written(), items: [] })).toMatchObject({ ok: false, code: 'item_mismatch' });
    expect(verifyWrittenOrder([], written())).toMatchObject({ ok: false, code: 'item_mismatch' });
  });

  it('treats a null discount as zero when none was sent', () => {
    expect(verifyWrittenOrder([{ ...ITEM, discountPercent: '0.00' }], written({ discountPercent: null, discountAmount: null }))).toEqual({ ok: true });
  });

  it('D-AK addendum: a line without discount stored as PERCDESC 0 / VLRDESC 0 (what the ERP keeps now) is not a discount divergence', () => {
    const plain = { ...ITEM, discountPercent: '0.00' };
    expect(verifyWrittenOrder([plain], written({ discountPercent: '0', discountAmount: '0' }))).toEqual({ ok: true });
    expect(verifyWrittenOrder([plain], written({ discountPercent: '0.00', discountAmount: '0.00' }))).toEqual({ ok: true });
    expect(verifyWrittenOrder([plain], written({ discountPercent: '5', discountAmount: '0.53' }))).toMatchObject({ ok: false, code: 'discount_divergence' });
  });

  it('D-AK: VLRDESC 0 with PERCDESC 8 is a discount divergence (the note 2499 case)', () => {
    expect(verifyWrittenOrder([ITEM], written({ discountAmount: '0' }))).toMatchObject({ ok: false, code: 'discount_divergence' });
    expect(verifyWrittenOrder([ITEM], written({ discountAmount: null }))).toMatchObject({ ok: false, code: 'discount_divergence' });
  });

  it('D-AK: a stored price equal to the sent one is still rejected when today\'s table price differs', () => {
    expect(verifyWrittenOrder([ITEM], written(), new Map(), new Map([[4158, '10.5']]))).toEqual({ ok: true });
    expect(verifyWrittenOrder([ITEM], written(), new Map(), new Map([[4158, '11']]))).toEqual({ ok: false, code: 'price_divergence', productCode: 4158, priceChanged: true });
  });

  describe('owner rule 2026-12-01: Editar/Transformar do not reprice, Sankhya prices (pricing "erp")', () => {
    const plain = { ...ITEM, discountPercent: '0.00' };
    const note = (unitPrice: string, over: Partial<WrittenOrder['items'][number]> = {}): WrittenOrder => ({
      erpOrderNumber: 5001,
      confirmed: false,
      totalAmount: null,
      ipiAmount: null,
      items: [{ productCode: 4158, quantity: '0.2', unitPrice, discountPercent: '0', discountAmount: '0', ipiAmount: null, ...over }],
    });

    it('a different ERP price on a line without discount is accepted (no price_divergence, no priceChanged)', () => {
      expect(verifyWrittenOrder([plain], note('11'), new Map(), new Map([[4158, '12']]), 'erp')).toEqual({ ok: true });
      // creation keeps the old guard
      expect(verifyWrittenOrder([plain], note('11'), new Map(), new Map(), 'force')).toMatchObject({ ok: false, code: 'price_divergence' });
    });

    it('a discounted line (sent with the fallback VLRUNIT, F-46a) is still checked against what was sent, but not against today\'s mirror price', () => {
      expect(verifyWrittenOrder([ITEM], written(), new Map(), new Map([[4158, '11']]), 'erp')).toEqual({ ok: true });
      expect(verifyWrittenOrder([ITEM], written({ unitPrice: '11' }), new Map(), new Map(), 'erp')).toMatchObject({ ok: false, code: 'price_divergence' });
    });

    it('IPI and total are compared against the ERP unit price, not the Force one', () => {
      const refs = new Map([[4158, { status: 'rate', percentual: '10' } as const]]);
      const erp: WrittenOrder = { ...note('20', { quantity: '1' }), totalAmount: '22.00', ipiAmount: '2.00', items: [{ productCode: 4158, quantity: '1', unitPrice: '20', discountPercent: '0', discountAmount: '0', ipiAmount: '2.00' }] };
      const one = { ...plain, quantity: '1' };
      expect(verifyWrittenOrder([one], erp, refs, new Map(), 'erp')).toEqual({ ok: true });
      expect(verifyWrittenOrder([one], erp, refs, new Map(), 'force')).toMatchObject({ ok: false, code: 'price_divergence' });
    });

    it('owner rule 2026-12-01: Sankhya IPI and total are adopted (ZFM zero IPI), never rejected, in erp pricing and on an IPI-free TOP', () => {
      const refs = new Map([[4158, { status: 'rate', percentual: '10' } as const]]);
      const zfm: WrittenOrder = { ...note('20', { quantity: '1' }), totalAmount: '20.00', ipiAmount: '0', items: [{ productCode: 4158, quantity: '1', unitPrice: '20', discountPercent: '0', discountAmount: '0', ipiAmount: '0' }] };
      const one = { ...plain, quantity: '1', unitListPrice: '20' };
      expect(verifyWrittenOrder([one], zfm, refs, new Map(), 'erp')).toEqual({ ok: true });
      expect(verifyWrittenOrder([one], zfm, refs, new Map(), 'force')).toMatchObject({ ok: false, code: 'ipi_divergence' });
      expect(verifyWrittenOrder([one], zfm, refs, new Map(), 'force', { erpTaxes: true })).toEqual({ ok: true });
    });

    it('PRICEVER-1: a price explicitly sent in this include is still compared in erp pricing; a resumed note is adopted', () => {
      const sent = { ...plain, unitListPrice: '7.9' };
      expect(verifyWrittenOrder([sent], note('8.3'), new Map(), new Map(), 'erp', { explicitPrices: true })).toMatchObject({ ok: false, code: 'price_divergence' });
      expect(verifyWrittenOrder([sent], note('7.9'), new Map(), new Map(), 'erp', { explicitPrices: true })).toEqual({ ok: true });
      expect(verifyWrittenOrder([plain], note('8.3'), new Map(), new Map(), 'erp')).toEqual({ ok: true });
    });

    it('erpPricedLines returns the values the ERP stored, paired by product and quantity, and their net total', () => {
      const lines = erpPricedLines([plain], note('11', { discountAmount: '0.00' }));
      expect(lines).toEqual({ lines: [{ index: 0, unitPrice: '11', netTotal: '2.20' }], estimatedTotal: '2.20' });
      expect(erpPricedLines([plain], { ...note('11'), items: [] })).toBeNull();
    });
  });

  it('D-AK: VLRDESC follows qty x round2(VLRUNIT x PERCDESC / 100) within cents', () => {
    const four = { ...ITEM, productCode: 4158, quantity: '10', unitListPrice: '28.94', discountPercent: '8' };
    const line = { productCode: 4158, quantity: '10', unitPrice: '28.94', discountPercent: '8', ipiAmount: null };
    const note = (discountAmount: string) => ({ erpOrderNumber: 1, confirmed: false, totalAmount: null, ipiAmount: null, items: [{ ...line, discountAmount }] });
    expect(verifyWrittenOrder([four], note('23.20'))).toEqual({ ok: true });
    expect(verifyWrittenOrder([four], note('23.15'))).toEqual({ ok: true }); // within the cent tolerance
    expect(verifyWrittenOrder([four], note('20.00'))).toMatchObject({ ok: false, code: 'discount_divergence' });
  });

  it('D-AK: IPI and note total are compared with their own codes, only when the IPI of every line is known', () => {
    const four = { ...ITEM, productCode: 4158, quantity: '10', unitListPrice: '28.94', discountPercent: '8' };
    const refs = new Map([[4158, { status: 'rate', percentual: '3.25' } as const]]);
    const note = (over: { lineIpi?: string; ipi?: string; total?: string }): WrittenOrder => ({
      erpOrderNumber: 2500,
      confirmed: false,
      totalAmount: over.total ?? '274.85',
      ipiAmount: over.ipi ?? '8.65',
      items: [{ productCode: 4158, quantity: '10', unitPrice: '28.94', discountPercent: '8', discountAmount: '23.20', ipiAmount: over.lineIpi ?? '8.65' }],
    });
    expect(verifyWrittenOrder([four], note({}), refs)).toEqual({ ok: true });
    expect(verifyWrittenOrder([four], note({ lineIpi: '9.41', ipi: '9.41', total: '275.61' }), refs)).toMatchObject({ ok: false, code: 'ipi_divergence' });
    expect(verifyWrittenOrder([four], note({ total: '300.00' }), refs)).toMatchObject({ ok: false, code: 'total_divergence' });
    // no IPI reference (or a tariff line): nothing to compare
    expect(verifyWrittenOrder([four], note({ lineIpi: '9.41', total: '300.00' }))).toEqual({ ok: true });
    expect(verifyWrittenOrder([four], note({ total: '300.00' }), new Map([[4158, { status: 'tariff' } as const]]))).toEqual({ ok: true });
  });
});

describe('freight type', () => {
  it.each(['CIF', 'FOB', 'SEM_FRETE'] as const)('flows from the order into the write request: %s', (freightType) => {
    const header = resolveHeader({ ...ORDER, freightType }, config());
    if (!header.ok) throw new Error('header');
    const built = buildOrderRequest({ ...ORDER, freightType }, [ITEM], header.value, 'AD_TESTE');
    expect(built).toMatchObject({ ok: true, value: { freightType } });
  });

  it('refuses to build the request without a freight type', () => {
    const header = resolveHeader(ORDER, config());
    if (!header.ok) throw new Error('header');
    expect(buildOrderRequest({ ...ORDER, freightType: null }, [ITEM], header.value, 'AD_TESTE')).toMatchObject({ ok: false, code: 'missing_freight_type' });
  });
});

describe('carrier (D-C, D-8)', () => {
  it('flows from the order into the frozen header and the write request (CODPARCTRANSP) when set', () => {
    const header = resolveHeader({ ...ORDER, carrierCode: 1234 }, config());
    expect(header).toMatchObject({ ok: true, value: { carrierCode: 1234 } });
    if (!header.ok) return;
    const built = buildOrderRequest({ ...ORDER, carrierCode: 1234 }, [ITEM], header.value, 'AD_TESTE');
    expect(built).toMatchObject({ ok: true, value: { carrierCode: 1234 } });
  });

  it('stays null when the order has no carrier', () => {
    const header = resolveHeader(ORDER, config());
    expect(header).toMatchObject({ ok: true, value: { carrierCode: null } });
  });
});
