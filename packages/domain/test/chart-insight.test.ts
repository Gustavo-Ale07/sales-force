import { describe, expect, it } from 'vitest';
import { goalAttainmentPercent, goalComparison, rankPositionOf } from '../src/index.js';

describe('goalComparison (difference against the goal, in percent of the goal)', () => {
  it('is positive above the goal and negative below it, with one decimal', () => {
    expect(goalComparison('1100.00', '1000.00')).toEqual({ percent: '10.0', direction: 'above' });
    expect(goalComparison('920.00', '1000.00')).toEqual({ percent: '-8.0', direction: 'below' });
    expect(goalComparison('1000.00', '1000.00')).toEqual({ percent: '0.0', direction: 'equal' });
  });

  it('rounds half up and never shows a negative zero', () => {
    expect(goalComparison('1000.50', '1000.00')).toEqual({ percent: '0.1', direction: 'above' });
    // -0.004% rounds to zero: shown as 0.0 and neither above nor below.
    expect(goalComparison('999.96', '1000.00')).toEqual({ percent: '0.0', direction: 'equal' });
  });

  it('has no comparison without a goal, with a zero goal or with a malformed value', () => {
    expect(goalComparison('100.00', null)).toBeNull();
    expect(goalComparison('100.00', '0')).toBeNull();
    expect(goalComparison('100.00', '0.00')).toBeNull();
    expect(goalComparison('abc', '100')).toBeNull();
    expect(goalComparison('100', 'abc')).toBeNull();
  });

  it('a month with no sales is 100% below the goal', () => {
    expect(goalComparison('0.00', '500.00')).toEqual({ percent: '-100.0', direction: 'below' });
  });
});

describe('goalAttainmentPercent (value as a percent of the goal)', () => {
  it('is the value over the goal with one decimal', () => {
    expect(goalAttainmentPercent('750.00', '1000.00')).toBe('75.0');
    expect(goalAttainmentPercent('1250.00', '1000.00')).toBe('125.0');
    expect(goalAttainmentPercent('0.00', '1000.00')).toBe('0.0');
  });

  it('is null without a usable goal', () => {
    expect(goalAttainmentPercent('750.00', null)).toBeNull();
    expect(goalAttainmentPercent('750.00', '0')).toBeNull();
    expect(goalAttainmentPercent('x', '10')).toBeNull();
  });
});

describe('rankPositionOf (1-based position by value, highest first)', () => {
  it('ranks by value descending regardless of the list order', () => {
    const values = ['100.00', '300.00', '200.00'];
    expect(rankPositionOf(values, 1)).toBe(1);
    expect(rankPositionOf(values, 2)).toBe(2);
    expect(rankPositionOf(values, 0)).toBe(3);
  });

  it('equal values share the position (the next one is skipped)', () => {
    const values = ['300.00', '300.00', '100.00'];
    expect(rankPositionOf(values, 0)).toBe(1);
    expect(rankPositionOf(values, 1)).toBe(1);
    expect(rankPositionOf(values, 2)).toBe(3);
  });

  it('is null for an index outside the list or a malformed value', () => {
    expect(rankPositionOf(['1.00'], 5)).toBeNull();
    expect(rankPositionOf(['1.00'], -1)).toBeNull();
    expect(rankPositionOf(['abc', '1.00'], 0)).toBeNull();
  });
});
