import { describe, expect, it } from 'vitest';
import { ApiEnvSchema } from '../../src/config/api-env.js';
import { WorkerEnvSchema } from '../../src/config/worker-env.js';

const parse = (value: string | undefined) => ApiEnvSchema.shape.REGIONAL_HOLIDAYS.safeParse(value);

describe('REGIONAL_HOLIDAYS (API and worker)', () => {
  it('is empty when not set: only the national holidays count', () => {
    expect(parse(undefined)).toMatchObject({ success: true, data: [] });
    expect(parse('')).toMatchObject({ success: true, data: [] });
  });

  it('reads the installation\'s own days, fixed or counted from Easter', () => {
    expect(parse('07-09:Estadual;easter+60:Corpus Christi')).toMatchObject({
      success: true,
      data: [
        { kind: 'fixed', month: 7, day: 9, name: 'Estadual' },
        { kind: 'easter', offset: 60, name: 'Corpus Christi' },
      ],
    });
  });

  it('refuses a mistyped entry instead of leaving a holiday out', () => {
    expect(parse('13-40:X').success).toBe(false);
    expect(parse('so-texto').success).toBe(false);
  });

  it('is the same field in the worker, which counts worked days for the 7h summary', () => {
    expect(WorkerEnvSchema.shape.REGIONAL_HOLIDAYS.safeParse('01-20:Municipal').success).toBe(true);
    expect(WorkerEnvSchema.shape.REGIONAL_HOLIDAYS.safeParse('99-99:X').success).toBe(false);
  });
});
