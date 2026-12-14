import { describe, expect, it } from 'vitest';
import { usualItemsOf, type UsualOrder } from '../src/index.js';

const order = (orderId: string, ...lines: [number, string][]): UsualOrder => ({
  orderId,
  lines: lines.map(([productCode, quantity]) => ({ productCode, quantity })),
});
const noStep = () => null;

describe('usualItemsOf', () => {
  it('has no usual items with fewer than 2 orders', () => {
    expect(usualItemsOf({ orders: [], stepOf: noStep })).toEqual([]);
    expect(usualItemsOf({ orders: [order('a', [1, '2'])], stepOf: noStep })).toEqual([]);
  });

  it('with only 2 orders a product must be in both', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '2'], [2, '5']), order('b', [1, '2'], [3, '1'])], stepOf: noStep });
    expect(result).toEqual([{ productCode: 1, quantity: '2' }]);
  });

  it('2 of 3 is enough, 3 of 3 too, 1 of 3 is not', () => {
    const result = usualItemsOf({
      orders: [order('a', [1, '4'], [2, '1'], [9, '7']), order('b', [1, '4'], [3, '2']), order('c', [2, '1'], [3, '2'])],
      stepOf: noStep,
    });
    expect(result.map((r) => r.productCode)).toEqual([1, 2, 3]);
  });

  it('quantity is the most common one among the orders where the product appears', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '10']), order('b', [1, '5']), order('c', [1, '5'])], stepOf: noStep });
    expect(result).toEqual([{ productCode: 1, quantity: '5' }]);
  });

  it('a tie takes the quantity of the most recent order among the tied', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '10']), order('b', [1, '5']), order('c', [1, '5'])], stepOf: noStep });
    expect(result[0]?.quantity).toBe('5');
    const tie = usualItemsOf({ orders: [order('a', [1, '3']), order('b', [1, '8'])], stepOf: noStep });
    expect(tie).toEqual([{ productCode: 1, quantity: '3' }]);
    const tie3 = usualItemsOf({ orders: [order('a', [1, '3']), order('b', [1, '8']), order('c', [1, '8'])], stepOf: noStep });
    expect(tie3[0]?.quantity).toBe('8');
    const tieOldest = usualItemsOf({ orders: [order('a', [1, '3']), order('b', [1, '8']), order('c', [1, '3'])], stepOf: noStep });
    expect(tieOldest[0]?.quantity).toBe('3');
  });

  it('repeated lines of a product inside one order add up and count as one appearance', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '2'], [1, '3']), order('b', [1, '5'])], stepOf: noStep });
    expect(result).toEqual([{ productCode: 1, quantity: '5' }]);
    const once = usualItemsOf({ orders: [order('a', [1, '2'], [1, '3']), order('b', [2, '1'])], stepOf: noStep });
    expect(once).toEqual([]);
  });

  it('rounds up to the next multiple of the current step, never below one step', () => {
    const steps = new Map<number, string | null>([[1, '6'], [2, '6'], [3, '0.5']]);
    const result = usualItemsOf({
      orders: [order('a', [1, '10'], [2, '2'], [3, '1.2']), order('b', [1, '10'], [2, '2'], [3, '1.2'])],
      stepOf: (code) => steps.get(code) ?? null,
    });
    expect(result).toEqual([
      { productCode: 1, quantity: '12' },
      { productCode: 2, quantity: '6' },
      { productCode: 3, quantity: '1.5' },
    ]);
  });

  it('keeps a quantity already on the step and treats a null step as hundredths', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '12'], [2, '1.234']), order('b', [1, '12'], [2, '1.234'])], stepOf: noStep });
    expect(result).toEqual([
      { productCode: 1, quantity: '12' },
      { productCode: 2, quantity: '1.24' },
    ]);
  });

  it('exact decimal arithmetic (0.3 on a 0.1 step stays 0.3)', () => {
    const result = usualItemsOf({ orders: [order('a', [1, '0.3']), order('b', [1, '0.3'])], stepOf: () => '0.1' });
    expect(result).toEqual([{ productCode: 1, quantity: '0.3' }]);
  });

  it('orders by the most recent order lines, then the rest by code', () => {
    const result = usualItemsOf({
      orders: [order('a', [30, '1'], [10, '1']), order('b', [5, '1'], [10, '1'], [30, '1']), order('c', [5, '1'], [20, '1'], [20, '1'])],
      stepOf: noStep,
    });
    // recent (a): 30, 10 ; others by code: 5, 20 (20 only in c twice-in-one-order = 1 appearance, so out)
    expect(result.map((r) => r.productCode)).toEqual([30, 10, 5]);
  });

  it('only considers the 3 most recent orders given', () => {
    const result = usualItemsOf({
      orders: [order('a', [1, '1']), order('b', [2, '1']), order('c', [3, '1']), order('d', [1, '1'], [2, '1'], [3, '1'])],
      stepOf: noStep,
    });
    expect(result).toEqual([]);
  });
});
