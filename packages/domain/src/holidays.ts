import { NONWORKING_KINDS, type NonworkingKind, type WorkCalendar } from './management-month.js';

/**
 * Holidays that enter the work calendar by themselves (owner 2026-12-18). The national ones (with Good Friday, without
 * Carnival) are computed here; the state and city ones of the installation arrive as typed configuration, never as literals.
 * Pure and portable: UTC dates only.
 */

/** The first day the automatic holidays count (the months before July 2026 are not part of the figures). */
export const AUTOMATIC_HOLIDAYS_FROM = '2026-07-01';

export interface Holiday {
  readonly day: string;
  readonly name: string;
}

/** A day of the installation's own: a fixed date, or a number of days from Easter (Corpus Christi is `easter+60`). */
export type RegionalHoliday =
  | { readonly kind: 'fixed'; readonly month: number; readonly day: number; readonly name: string }
  | { readonly kind: 'easter'; readonly offset: number; readonly name: string };

/** What the manager registered for a day. `worked` = "we work on this day", against an automatic holiday. */
export type ManualDayKind = NonworkingKind | 'worked';
export interface ManualDay {
  readonly day: string;
  readonly kind: ManualDayKind;
}

export interface DayOffEntry {
  readonly day: string;
  readonly kind: ManualDayKind;
  /** True for a holiday nobody registered. */
  readonly automatic: boolean;
  /** The holiday's name, also on a day the manager changed. */
  readonly name: string | null;
}

const pad = (value: number): string => String(value).padStart(2, '0');
const iso = (year: number, month: number, day: number): string => `${year}-${pad(month)}-${pad(day)}`;
const DAY_MS = 86_400_000;

function addDays(day: string, offset: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Easter Sunday (Meeus/Jones/Butcher, Gregorian calendar). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

const NATIONAL_FIXED: readonly (readonly [number, number, string])[] = [
  [1, 1, 'Confraternização Universal'],
  [4, 21, 'Tiradentes'],
  [5, 1, 'Dia do Trabalho'],
  [9, 7, 'Independência do Brasil'],
  [10, 12, 'Nossa Senhora Aparecida'],
  [11, 2, 'Finados'],
  [11, 15, 'Proclamação da República'],
  [11, 20, 'Consciência Negra'],
  [12, 25, 'Natal'],
];

/** The national holidays of `year`, sorted. */
export function nationalHolidays(year: number): Holiday[] {
  const days: Holiday[] = NATIONAL_FIXED.map(([month, day, name]) => ({ day: iso(year, month, day), name }));
  days.push({ day: addDays(easterSunday(year), -2), name: 'Sexta-feira Santa' });
  return days.sort((x, y) => x.day.localeCompare(y.day));
}

const MAX_DAY_OF_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Reads the installation's list: entries separated by `;`, each `MM-DD:Name` or `easter+N:Name` / `easter-N:Name`. Anything
 * that cannot be read is reported, never skipped, so a mistyped holiday does not go unnoticed.
 */
export function parseRegionalHolidays(text: string): { holidays: RegionalHoliday[]; problems: string[] } {
  const holidays: RegionalHoliday[] = [];
  const problems: string[] = [];
  const entries = text.split(';').map((part) => part.trim()).filter((part) => part !== '');
  entries.forEach((entry, index) => {
    const label = `holiday ${index + 1}`;
    const fixed = /^(\d{2})-(\d{2}):(.+)$/.exec(entry);
    const easter = /^easter([+-]\d{1,3}):(.+)$/i.exec(entry);
    if (fixed !== null) {
      const month = Number(fixed[1]);
      const day = Number(fixed[2]);
      const name = (fixed[3] ?? '').trim();
      if (month < 1 || month > 12 || day < 1 || day > (MAX_DAY_OF_MONTH[month - 1] as number) || name === '') problems.push(`${label}: date or name is not valid (use MM-DD:Name).`);
      else holidays.push({ kind: 'fixed', month, day, name });
    } else if (easter !== null) {
      const name = (easter[2] ?? '').trim();
      if (name === '') problems.push(`${label}: the name is missing.`);
      else holidays.push({ kind: 'easter', offset: Number(easter[1]), name });
    } else {
      problems.push(`${label}: use MM-DD:Name or easter+N:Name.`);
    }
  });
  return { holidays, problems };
}

/** National and regional holidays from `fromYear` to `toYear`, one per day (the national name wins), sorted. */
export function automaticHolidays(regional: readonly RegionalHoliday[], fromYear: number, toYear: number): Holiday[] {
  const byDay = new Map<string, Holiday>();
  const put = (holiday: Holiday) => {
    if (!byDay.has(holiday.day)) byDay.set(holiday.day, holiday);
  };
  for (let year = fromYear; year <= toYear; year += 1) {
    nationalHolidays(year).forEach(put);
    for (const holiday of regional) {
      if (holiday.kind === 'easter') {
        put({ day: addDays(easterSunday(year), holiday.offset), name: holiday.name });
      } else {
        const day = iso(year, holiday.month, holiday.day);
        // 29 February only exists in leap years.
        if (new Date(`${day}T00:00:00Z`).getUTCMonth() === holiday.month - 1) put({ day, name: holiday.name });
      }
    }
  }
  return [...byDay.values()].sort((x, y) => x.day.localeCompare(y.day));
}

/** The calendar the figures use: automatic holidays from July 2026, then what the manager registered (which wins). */
export function workCalendarOf(automatic: readonly Holiday[], manual: readonly ManualDay[]): WorkCalendar {
  const calendar = new Map<string, NonworkingKind>();
  for (const holiday of automatic) if (holiday.day >= AUTOMATIC_HOLIDAYS_FROM) calendar.set(holiday.day, 'holiday');
  for (const entry of manual) {
    if (entry.kind === 'worked') calendar.delete(entry.day);
    else if (NONWORKING_KINDS.includes(entry.kind)) calendar.set(entry.day, entry.kind);
  }
  return calendar;
}

const isWeekend = (day: string): boolean => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
};

/**
 * The list the manager sees, sorted by day: what was registered, and each automatic holiday of the range (a weekday) that was
 * not registered over. A day appears once; the registered entry keeps the holiday's name.
 */
export function daysOffList(automatic: readonly Holiday[], manual: readonly ManualDay[], range: { readonly from: string; readonly to: string }): DayOffEntry[] {
  const names = new Map(automatic.map((holiday) => [holiday.day, holiday.name]));
  const registered = new Set(manual.map((entry) => entry.day));
  const entries: DayOffEntry[] = manual.map((entry) => ({ day: entry.day, kind: entry.kind, automatic: false, name: names.get(entry.day) ?? null }));
  for (const holiday of automatic) {
    if (holiday.day < range.from || holiday.day > range.to || registered.has(holiday.day) || isWeekend(holiday.day)) continue;
    entries.push({ day: holiday.day, kind: 'holiday', automatic: true, name: holiday.name });
  }
  return entries.sort((x, y) => x.day.localeCompare(y.day));
}
