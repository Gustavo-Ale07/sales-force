import { describe, expect, it } from 'vitest';
import { canEditFromStage, canEditOrder, evaluateOrderEdit, type OrderEditFacts } from '../src/order-edit.js';

const open: OrderEditFacts = { nunota: 2513, statusnota: 'A', ordemcarga: null, hasReleaseLines: false, hasInvoiceLink: false, hasDefinitiveFinancial: false };

describe('evaluateOrderEdit', () => {
  it('allows an untouched unconfirmed note (delete and recreate)', () => {
    expect(evaluateOrderEdit(open)).toEqual({ canEdit: true, mode: 'delete_and_recreate' });
  });
  it('allows an order with no note as a plain re-send', () => {
    expect(evaluateOrderEdit({ ...open, nunota: null, statusnota: null })).toEqual({ canEdit: true, mode: 'resend' });
  });
  it.each([
    [{ statusnota: 'L' }, 'confirmed'],
    [{ hasInvoiceLink: true }, 'invoiced'],
    [{ ordemcarga: 7 }, 'in_load'],
    [{ hasReleaseLines: true }, 'has_release'],
    [{ hasDefinitiveFinancial: true }, 'financial_generated'],
    [{ statusnota: null }, 'unknown_status'],
    [{ statusnota: 'X' }, 'unknown_status'],
  ] as const)('refuses %j', (patch, reason) => {
    expect(evaluateOrderEdit({ ...open, ...patch })).toEqual({ canEdit: false, reason });
    expect(canEditOrder({ ...open, ...patch })).toBe(false);
  });
  it('treats a zero load as no load', () => {
    expect(canEditOrder({ ...open, ordemcarga: 0 })).toBe(true);
  });
});

describe('evaluateOrderEdit — quotation note (EDIT-1 exception 2026-11-30)', () => {
  const quote: OrderEditFacts = { ...open, isQuotation: true };
  it('allows a confirmed (L) quotation with nothing else', () => {
    expect(evaluateOrderEdit({ ...quote, statusnota: 'L' })).toEqual({ canEdit: true, mode: 'delete_and_recreate' });
  });
  it('keeps an unconfirmed quotation editable as before', () => {
    expect(canEditOrder({ ...quote, statusnota: 'A' })).toBe(true);
  });
  it.each([
    [{ hasDefinitiveFinancial: true }, 'financial_generated'],
    [{ hasInvoiceLink: true }, 'invoiced'],
    [{ ordemcarga: 7 }, 'in_load'],
    [{ hasReleaseLines: true }, 'has_release'],
    [{ statusnota: null }, 'unknown_status'],
    [{ statusnota: 'X' }, 'unknown_status'],
  ] as const)('still refuses a confirmed quotation with %j', (patch, reason) => {
    expect(evaluateOrderEdit({ ...quote, statusnota: 'L', ...patch })).toEqual({ canEdit: false, reason });
  });
  it('still refuses a confirmed order that is not a quotation', () => {
    expect(evaluateOrderEdit({ ...open, statusnota: 'L', isQuotation: false })).toEqual({ canEdit: false, reason: 'confirmed' });
    expect(evaluateOrderEdit({ ...open, statusnota: 'L' })).toEqual({ canEdit: false, reason: 'confirmed' });
  });
});

describe('canEditFromStage', () => {
  it('is true only for the received stage or a rejected order without a note', () => {
    expect(canEditFromStage({ code: 'received' }, true, 'queued')).toBe(true);
    expect(canEditFromStage({ code: 'quotation' }, true, 'sent')).toBe(true);
    expect(canEditFromStage({ code: 'in_dispatch' }, true, 'queued')).toBe(false);
    expect(canEditFromStage(null, true, 'queued')).toBe(false);
    expect(canEditFromStage(null, false, 'rejected')).toBe(true);
    expect(canEditFromStage(null, false, 'draft')).toBe(false);
  });
  it('refuses a quotation the mirror already knows was invoiced', () => {
    expect(canEditFromStage({ code: 'quotation' }, true, 'sent', 123)).toBe(false);
    expect(canEditFromStage({ code: 'quotation' }, true, 'sent', null)).toBe(true);
  });
});
