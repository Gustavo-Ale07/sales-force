import { describe, expect, it } from 'vitest';
import { checkMinimumOrder, formatMinimumValue, minimumOrderOutcome, type MinimumOrderInput } from '../src/minimum-order.js';

const base: MinimumOrderInput = { total: '1000.00', negotiationMinimum: null, negotiationAction: 'warn', sellerRule: null };

describe('minimum order', () => {
  it('formats the value in pt-BR', () => {
    expect(formatMinimumValue('2500')).toBe('R$ 2.500,00');
    expect(formatMinimumValue('1234567.5')).toBe('R$ 1.234.567,50');
  });

  it('does not interfere without a minimum, and reaching it exactly is enough', () => {
    expect(minimumOrderOutcome(checkMinimumOrder(base))).toBeNull();
    expect(checkMinimumOrder({ ...base, negotiationMinimum: '1000', sellerRule: { minimumValue: '1000.00', action: 'block' } })).toEqual([]);
  });

  it.each(['block', 'warn'] as const)('applies the %s action of each source with its own message', (action) => {
    expect(minimumOrderOutcome(checkMinimumOrder({ ...base, negotiationMinimum: '2500', negotiationAction: action }))).toEqual({
      action,
      message: 'Pedido mínimo de R$ 2.500,00 para esta negociação.',
    });
    expect(minimumOrderOutcome(checkMinimumOrder({ ...base, sellerRule: { minimumValue: '3000', action } }))).toEqual({ action, message: 'Pedido mínimo de R$ 3.000,00.' });
  });

  it('requires both; a block hides the warning of the other source', () => {
    const both = { ...base, negotiationMinimum: '2500', sellerRule: { minimumValue: '3000', action: 'warn' as const } };
    expect(minimumOrderOutcome(checkMinimumOrder(both))?.message).toBe('Pedido mínimo de R$ 2.500,00 para esta negociação. Pedido mínimo de R$ 3.000,00.');
    expect(minimumOrderOutcome(checkMinimumOrder({ ...both, negotiationAction: 'block' }))).toEqual({ action: 'block', message: 'Pedido mínimo de R$ 2.500,00 para esta negociação.' });
  });
});
