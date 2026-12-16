import type { OrderDocumentModel } from '@salesforce/domain';
import { describe, expect, it } from 'vitest';
import { orderPdfRows, renderOrderPdf } from '../../src/order-preview/order-pdf.js';
import { stillOpens, unconfirmed } from '../../src/order-preview/order-preview.service.js';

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
  it('is always sealed "Não confirmado", whatever the order state says', () => {
    expect(unconfirmed(model([item(1)])).statusLabel).toBe('Não confirmado');
  });

  it('builds a real one-page PDF', async () => {
    const pdf = await renderOrderPdf(unconfirmed(model([item(1)])), { brandName: 'MARCA', issuedAt: '2026-12-16T10:00:00.000Z' });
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

  it('only the customer it was made for, while the order is being assembled', () => {
    expect(stillOpens({ status: 'draft', customerCode: 10 }, link)).toBe(true);
    expect(stillOpens({ status: 'draft', customerCode: 11 }, link)).toBe(false);
    expect(stillOpens({ status: 'queued', customerCode: 10 }, link)).toBe(false);
    expect(stillOpens({ status: 'sent', customerCode: 10 }, link)).toBe(false);
  });
});
