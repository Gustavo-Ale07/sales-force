import { describe, expect, it } from 'vitest';
import {
  automaticHolidays,
  daysOffList,
  easterSunday,
  nationalHolidays,
  parseRegionalHolidays,
  workCalendarOf,
  workedDays,
  type RegionalHoliday,
} from '../src/index.js';

const regional = (text: string): RegionalHoliday[] => {
  const parsed = parseRegionalHolidays(text);
  expect(parsed.problems).toEqual([]);
  return parsed.holidays;
};

describe('Easter and the national holidays', () => {
  it('finds Easter Sunday of known years', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2028)).toBe('2028-04-16');
    expect(easterSunday(2038)).toBe('2038-04-25');
  });

  it('lists the national days of a year, with Good Friday and without Carnival', () => {
    const days = new Map(nationalHolidays(2026).map((h) => [h.day, h.name]));
    expect([...days.keys()]).toEqual([
      '2026-01-01',
      '2026-04-03',
      '2026-04-21',
      '2026-05-01',
      '2026-09-07',
      '2026-10-12',
      '2026-11-02',
      '2026-11-15',
      '2026-11-20',
      '2026-12-25',
    ]);
    expect(days.get('2026-04-03')).toBe('Sexta-feira Santa');
    expect(days.has('2026-02-16')).toBe(false);
    expect(days.has('2026-02-17')).toBe(false);
  });

  it('moves Good Friday with Easter in any year', () => {
    expect(nationalHolidays(2027).some((h) => h.day === '2027-03-26')).toBe(true);
  });
});

describe('Regional holidays of the installation', () => {
  it('reads fixed days and days counted from Easter', () => {
    const list = regional('07-09:Estadual;01-20:Municipal A;easter+60:Corpus Christi;easter-47:Terça');
    expect(list).toEqual([
      { kind: 'fixed', month: 7, day: 9, name: 'Estadual' },
      { kind: 'fixed', month: 1, day: 20, name: 'Municipal A' },
      { kind: 'easter', offset: 60, name: 'Corpus Christi' },
      { kind: 'easter', offset: -47, name: 'Terça' },
    ]);
  });

  it('accepts nothing configured', () => {
    expect(parseRegionalHolidays('')).toEqual({ holidays: [], problems: [] });
    expect(parseRegionalHolidays('  ;  ').holidays).toEqual([]);
  });

  it('names what is wrong instead of skipping it', () => {
    const { holidays, problems } = parseRegionalHolidays('13-40:X;abc;06-19:');
    expect(holidays).toEqual([]);
    expect(problems).toHaveLength(3);
  });

  it('computes them for every year, dropping a day the year does not have', () => {
    const list = regional('07-09:Estadual;02-29:Bissexto;easter+60:Corpus Christi');
    const of = (year: number) => new Map(automaticHolidays(list, year, year).map((h) => [h.day, h.name]));
    expect(of(2026).get('2026-07-09')).toBe('Estadual');
    expect(of(2026).get('2026-06-04')).toBe('Corpus Christi');
    expect(of(2027).get('2027-05-27')).toBe('Corpus Christi');
    expect(of(2027).has('2027-02-29')).toBe(false);
    expect(of(2028).get('2028-02-29')).toBe('Bissexto');
  });

  it('keeps one entry per day, the national one first, sorted', () => {
    const list = regional('09-07:Outro nome;03-01:Cedo');
    const days = automaticHolidays(list, 2026, 2026);
    expect(days.filter((h) => h.day === '2026-09-07')).toEqual([{ day: '2026-09-07', name: 'Independência do Brasil' }]);
    expect(days.map((h) => h.day)).toEqual([...days.map((h) => h.day)].sort());
  });
});

describe('Work calendar with automatic holidays', () => {
  const automatic = [{ day: '2026-09-07', name: 'Independência do Brasil' }];

  it('takes the automatic holiday out of the worked days', () => {
    const calendar = workCalendarOf(automatic, []);
    expect(workedDays(['2026-09-04', '2026-09-07', '2026-09-08'], calendar)).toBe(2);
  });

  it('lets the manager say the day is worked', () => {
    const calendar = workCalendarOf(automatic, [{ day: '2026-09-07', kind: 'worked' }]);
    expect(workedDays(['2026-09-07'], calendar)).toBe(1);
  });

  it('lets a manual entry win over the automatic one', () => {
    const calendar = workCalendarOf(automatic, [{ day: '2026-09-07', kind: 'half' }]);
    expect(workedDays(['2026-09-07'], calendar)).toBe(0.5);
  });

  it('does not count holidays before the first month of the rule', () => {
    const calendar = workCalendarOf([{ day: '2026-06-04', name: 'Corpus Christi' }], []);
    expect(workedDays(['2026-06-04'], calendar)).toBe(1);
  });
});

describe('List of days without work', () => {
  const automatic = [
    { day: '2026-09-07', name: 'Independência do Brasil' },
    { day: '2026-09-12', name: 'Cai no sábado' },
    { day: '2026-10-12', name: 'Nossa Senhora Aparecida' },
    { day: '2026-12-25', name: 'Natal' },
  ];

  it('shows each automatic holiday once, with its name and the mark', () => {
    const list = daysOffList(automatic, [], { from: '2026-07-01', to: '2026-12-31' });
    expect(list).toEqual([
      { day: '2026-09-07', kind: 'holiday', automatic: true, name: 'Independência do Brasil' },
      { day: '2026-10-12', kind: 'holiday', automatic: true, name: 'Nossa Senhora Aparecida' },
      { day: '2026-12-25', kind: 'holiday', automatic: true, name: 'Natal' },
    ]);
  });

  it('does not repeat a day the manager already registered', () => {
    const list = daysOffList(automatic, [{ day: '2026-10-12', kind: 'vacation' }, { day: '2026-12-25', kind: 'worked' }], { from: '2026-07-01', to: '2026-12-31' });
    expect(list.filter((e) => e.day === '2026-10-12')).toEqual([{ day: '2026-10-12', kind: 'vacation', automatic: false, name: 'Nossa Senhora Aparecida' }]);
    expect(list.filter((e) => e.day === '2026-12-25')).toEqual([{ day: '2026-12-25', kind: 'worked', automatic: false, name: 'Natal' }]);
    expect(list.map((e) => e.day)).toEqual(['2026-09-07', '2026-10-12', '2026-12-25']);
  });

  it('keeps manual days outside the automatic range and holds the automatic ones to it', () => {
    const list = daysOffList(automatic, [{ day: '2025-03-03', kind: 'vacation' }], { from: '2026-10-01', to: '2026-11-30' });
    expect(list.map((e) => e.day)).toEqual(['2025-03-03', '2026-10-12']);
  });
});
