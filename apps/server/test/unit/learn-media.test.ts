import { describe, expect, it } from 'vitest';
import { parseRange, srtToVtt } from '../../src/learn/learn-media.js';

describe('learn media', () => {
  it('reads one byte interval of a Range header', () => {
    expect(parseRange(undefined, 10)).toBeNull();
    expect(parseRange('bytes=0-1,4-5', 10)).toBeNull();
    expect(parseRange('items=0-1', 10)).toBeNull();
    expect(parseRange('bytes=-', 10)).toBeNull();
    expect(parseRange('bytes=5-2', 10)).toBeNull();
    expect(parseRange('bytes=2-5', 10)).toEqual({ start: 2, end: 5 });
    expect(parseRange('bytes=7-', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=0-99', 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=-30', 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=-0', 10)).toBe('unsatisfiable');
    expect(parseRange('bytes=10-', 10)).toBe('unsatisfiable');
  });

  it('turns SubRip into WebVTT, without the byte order mark', () => {
    expect(srtToVtt('﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nSim, claro\r\n\r\n')).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nSim, claro\n');
  });
});
