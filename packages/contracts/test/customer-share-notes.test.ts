import { describe, expect, it } from 'vitest';
import { SHARE_ORDER_NOTES_MAX_LENGTH, SubmitShareOrderRequestSchema, stripNotesControlChars } from '../src/customer-share.js';

const item = { productCode: 1, quantity: '1' };
const parseNotes = (notes: string | undefined) => SubmitShareOrderRequestSchema.parse({ items: [item], notes }).notes;

describe('SubmitShareOrderRequest notes', () => {
  it('removes C0 (except newline and tab), DEL and C1 controls and keeps ordinary text', () => {
    expect(parseNotes('a\u0000b\u0007c\u001Bd\u007Fe\u0085f\u009Fg')).toBe('abcdefg');
    expect(parseNotes('linha1\nlinha2\tok')).toBe('linha1\nlinha2\tok');
    expect(parseNotes('  ação – 100% ñ  ')).toBe('ação – 100% ñ');
  });

  it('keeps the trim and the 500-character ceiling (measured on the raw input, published as maxLength)', () => {
    expect(parseNotes('x'.repeat(SHARE_ORDER_NOTES_MAX_LENGTH))).toHaveLength(SHARE_ORDER_NOTES_MAX_LENGTH);
    expect(() => parseNotes('x'.repeat(SHARE_ORDER_NOTES_MAX_LENGTH + 1))).toThrow();
    expect(parseNotes('\u0000 x \u0001')).toBe('x');
    expect(parseNotes(undefined)).toBeUndefined();
  });

  it('exposes the helper used defensively by the server', () => {
    expect(stripNotesControlChars('a\u0000\nb')).toBe('a\nb');
  });
});
