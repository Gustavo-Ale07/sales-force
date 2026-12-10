import { describe, expect, it } from 'vitest';
import { checkMinimumOrder, formatMinimumValue, minimumOrderOutcome, negotiationLockHint, placeRuleOf, type MinimumOrderInput } from '../src/minimum-order.js';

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
    expect(minimumOrderOutcome(checkMinimumOrder({ ...base, sellerRule: { minimumValue: '3000', action } }))).toEqual({ action, message: 'Pedido mínimo de R$ 3.000,00 do representante.' });
  });

  it('requires both; a block hides the warning of the other source', () => {
    const both = { ...base, negotiationMinimum: '2500', sellerRule: { minimumValue: '3000', action: 'warn' as const } };
    expect(minimumOrderOutcome(checkMinimumOrder(both))?.message).toBe('Pedido mínimo de R$ 2.500,00 para esta negociação. Pedido mínimo de R$ 3.000,00 do representante.');
    expect(minimumOrderOutcome(checkMinimumOrder({ ...both, negotiationAction: 'block' }))).toEqual({ action: 'block', message: 'Pedido mínimo de R$ 2.500,00 para esta negociação.' });
  });
});

describe('negotiation unlocked by the order value', () => {
  it('is locked below its minimum, with the value; free at it or without one', () => {
    expect(negotiationLockHint('2999.99', '3000')).toBe('a partir de R$ 3.000,00');
    expect(negotiationLockHint('3000.00', '3000')).toBeNull();
    expect(negotiationLockHint('0', null)).toBeNull();
  });
});

describe('minimum order by city and state', () => {
  const rules = [
    { state: 'PI', city: null, minimumValue: '1000', action: 'warn' as const },
    { state: 'PI', city: 'SAO JOAO DO PIAUI', minimumValue: '500', action: 'block' as const },
  ];

  it('prefers the rule of the city, then the state, else none', () => {
    expect(placeRuleOf(rules, { state: 'pi', city: ' Sao  Joao do Piaui ' })?.minimumValue).toBe('500');
    expect(placeRuleOf(rules, { state: 'PI', city: 'TERESINA' })?.minimumValue).toBe('1000');
    expect(placeRuleOf(rules, { state: 'MA', city: 'SAO JOAO DO PIAUI' })).toBeNull();
    expect(placeRuleOf(rules, { state: null, city: 'TERESINA' })).toBeNull();
    expect(placeRuleOf(rules, null)).toBeNull();
  });

  it('requires every applying minimum and says which one failed', () => {
    const issues = checkMinimumOrder({
      total: '100',
      negotiationMinimum: '3000',
      negotiationAction: 'warn',
      sellerRule: { minimumValue: '200', action: 'warn' },
      placeRule: placeRuleOf(rules, { state: 'PI', city: 'SAO JOAO DO PIAUI' }),
    });
    expect(issues.map((issue) => issue.message)).toEqual([
      'Pedido mínimo de R$ 3.000,00 para esta negociação.',
      'Pedido mínimo de R$ 200,00 do representante.',
      'Pedido mínimo de R$ 500,00 para a cidade de Sao Joao do Piaui/PI.',
    ]);
    expect(checkMinimumOrder({ total: '1', negotiationMinimum: null, negotiationAction: 'warn', sellerRule: null, placeRule: rules[0]! })[0]?.message).toBe(
      'Pedido mínimo de R$ 1.000,00 para o estado PI.',
    );
  });
});
