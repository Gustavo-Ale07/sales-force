import type { OrderDocumentModel } from '@salesforce/domain';
import { describe, expect, it } from 'vitest';
import { orderPdfRows, renderOrderPdf } from '../../src/order-preview/order-pdf.js';
import { erpFigures, sealed, stillOpens } from '../../src/order-preview/order-preview.service.js';

const item = (lineNo: number, extra: Partial<OrderDocumentModel['items'][number]> = {}): OrderDocumentModel['items'][number] => ({
  lineNo,
  productCode: 100 + lineNo,
  productDescription: `Produto de exemplo ${lineNo}`,
  unit: 'UN',
  quantity: '2',
  unitListPrice: '10.00',
  discountPercent: '10',
  estimatedLineTotal: '18.00',
  ...extra,
});

const model = (items: OrderDocumentModel['items']): OrderDocumentModel => ({
  erpNumber: null,
  customerCode: 1,
  customerName: 'Cliente Exemplo',
  statusLabel: 'Enviado ao Sankhya',
  createdAt: '2026-12-16T10:00:00.000Z',
  notes: 'Entregar pela manhã',
  items,
  totals: { estimatedTotal: '18.00', isPartial: false, unpricedLineCount: 0 },
});

const pagesOf = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('order preview PDF', () => {
  it('is sealed by the stage: Não confirmado while assembled, number and situation afterwards', () => {
    expect(sealed(model([item(1)]), 'draft').statusLabel).toBe('Não confirmado');
    expect(sealed({ ...model([item(1)]), erpNumber: 123, statusLabel: 'Faturado' }, 'sent', { stage: 'invoiced', nunota: 123 }).statusLabel).toBe('Pedido nº 123 · Faturado');
    // Never an internal reason on the customer's document.
    for (const stage of ['barred', 'financial_check', 'in_review']) expect(sealed({ ...model([item(1)]), erpNumber: 123 }, 'sent', { stage, nunota: 123 }).statusLabel).toBe('Pedido nº 123 · Em análise');
    expect(sealed({ ...model([item(1)]), erpNumber: 123 }, 'sent', { stage: 'in_invoicing', nunota: 123 }).statusLabel).toBe('Pedido nº 123 · Em separação');
    expect(sealed({ ...model([item(1)]), erpNumber: null, statusLabel: 'Aguardando envio' }, 'queued').statusLabel).toBe('Recebido');
  });

  it('builds a real one-page PDF', async () => {
    const pdf = await renderOrderPdf(sealed(model([item(1)]), 'draft'), { brandName: 'MARCA', issuedAt: '2026-12-16T10:00:00.000Z' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pagesOf(pdf)).toBe(1);
  });

  it('breaks a long order into pages', async () => {
    const pdf = await renderOrderPdf(model(Array.from({ length: 90 }, (_, i) => item(i + 1))), { brandName: 'MARCA', issuedAt: '2026-12-16T10:00:00.000Z' });
    expect(pagesOf(pdf)).toBeGreaterThan(1);
    expect(pagesOf(pdf)).toBeLessThan(8);
  });

  it('writes a line without price as "Sem preço", never zero', () => {
    expect(orderPdfRows(model([item(1, { unitListPrice: null, estimatedLineTotal: null })]))[0]).toContain('Sem preço');
  });
});

describe('which order a link still opens', () => {
  const link = { customerCode: 10 };

  it('only the customer it was made for, in any stage', () => {
    expect(stillOpens({ customerCode: 10 }, link)).toBe(true);
    expect(stillOpens({ customerCode: 11 }, link)).toBe(false);
  });
});

describe('figures of an order born in Sankhya', () => {
  it('uses the ERP total and drops the local IPI estimate', () => {
    const local = { ...model([item(1)]), ipi: { ipiEstimated: '1.00', grandTotalEstimated: '19.00', isPartial: false } };
    const shown = erpFigures(local, { total: '17.50' });
    expect(shown.totals.estimatedTotal).toBe('17.50');
    expect(shown.ipi).toBeUndefined();
    expect(shown.notes).toBeNull();
    expect(erpFigures(local, undefined)).toBe(local);
  });
});
