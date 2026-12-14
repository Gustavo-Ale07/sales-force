import { describe, expect, it } from 'vitest';
import { TRACKING_MISS_DELAY, trackingMissDelayMs } from '../../src/order-tracking/order-tracking.service.js';

describe('trackingMissDelayMs', () => {
  it('answers at once while the minute has few misses', () => {
    expect(trackingMissDelayMs(1)).toBe(0);
    expect(trackingMissDelayMs(TRACKING_MISS_DELAY.freeMisses)).toBe(0);
  });

  it('waits one step more for each further miss', () => {
    expect(trackingMissDelayMs(TRACKING_MISS_DELAY.freeMisses + 1)).toBe(TRACKING_MISS_DELAY.stepMs);
    expect(trackingMissDelayMs(TRACKING_MISS_DELAY.freeMisses + 5)).toBe(5 * TRACKING_MISS_DELAY.stepMs);
  });

  it('never exceeds the cap (a few seconds), however many misses', () => {
    expect(trackingMissDelayMs(1_000_000)).toBe(TRACKING_MISS_DELAY.capMs);
    expect(TRACKING_MISS_DELAY.capMs).toBeLessThanOrEqual(5000);
  });

  it('is non-decreasing', () => {
    let previous = 0;
    for (let n = 0; n < 200; n += 1) {
      const delay = trackingMissDelayMs(n);
      expect(delay).toBeGreaterThanOrEqual(previous);
      previous = delay;
    }
  });
});
