import { OrderPreviewTokenPathSchema, routes, type OrderPreviewDocument } from '@salesforce/contracts';
import { describe, expect, it } from 'vitest';
import { ORDER_PREVIEW_SEAL, renderOrderPreviewHtml } from '../../src/order-preview/order-preview.service.js';

const document: OrderPreviewDocument = {
  customerCode: 10,
  customerName: 'Cliente de Teste',
  createdAt: '2026-12-15T10:00:00.000Z',
  notes: null,
  items: [
    {
      lineNo: 1,
      productCode: 5,
      productDescription: 'Copo <b>200</b> ml',
      unit: 'UN',
      quantity: '2',
      unitListPrice: '10.000000',
      discountPercent: '0',
      estimatedLineTotal: '20.00',
    },
  ],
  totals: { estimatedTotal: '20.00', isPartial: false, unpricedLineCount: 0 },
};

describe('order preview document', () => {
  it('prints the "Não confirmado" seal and escapes the content', () => {
    const html = renderOrderPreviewHtml(document, { name: 'Marca' }, '2026-12-15T10:00:00.000Z');
    expect(ORDER_PREVIEW_SEAL).toBe('Não confirmado');
    expect(html).toContain('Não confirmado');
    expect(html).not.toContain('<b>200</b>');
  });

  it('the schema accepts only a 43-character token and the public route needs no session', () => {
    expect(OrderPreviewTokenPathSchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
    expect(OrderPreviewTokenPathSchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(routes.getPublicOrderPreview.auth).toBe('public');
    expect(routes.createOrderPreviewLink.auth).toBe('session');
  });
});
