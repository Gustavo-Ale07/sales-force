/**
 * Business calendar of the app: São Paulo time (America/Sao_Paulo), never the device zone.
 * Brazil has had no daylight saving time since 2019, so the fixed offset UTC−3 is applied arithmetically
 * (same rule as `formatDocumentDate` in `packages/domain`); no `Intl` time-zone support is needed in Hermes.
 * Civil days travel as `YYYY-MM-DD`.
 */

const OFFSET_MS = 3 * 60 * 60 * 1000; // UTC−3
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n: number, size = 2) => String(n).padStart(size, "0");

/** Civil day of a UTC-based calendar triple (month 1..12). */
function format(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** `YYYY-MM-DD` → its parts when it is a real calendar date; `null` otherwise. */
export function parseCivilDate(civil: string | null): { year: number; month: number; day: number } | null {
  const match = civil === null ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(civil);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC maps years 0..99 to 1900..1999; setUTCFullYear keeps the real year.
  check.setUTCFullYear(year);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? { year, month, day } : null;
}

/** The São Paulo civil day (`YYYY-MM-DD`) an instant falls on. */
export function civilDateInSaoPaulo(instant: Date): string {
  const shifted = new Date(instant.getTime() - OFFSET_MS);
  return format(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** Today in São Paulo from an injectable clock. */
export function todayInSaoPaulo(clock: () => Date = () => new Date()): string {
  return civilDateInSaoPaulo(clock());
}

/** The instant a São Paulo civil day starts (00:00:00.000 −03:00); `null` when it is not a real date. */
export function startOfSaoPauloDay(civil: string): Date | null {
  const parts = parseCivilDate(civil);
  if (parts === null) return null;
  const utcMidnight = new Date(Date.UTC(2000, parts.month - 1, parts.day));
  utcMidnight.setUTCFullYear(parts.year);
  return new Date(utcMidnight.getTime() + OFFSET_MS);
}

/** The instant the day AFTER a São Paulo civil day starts (exclusive end of that day); `null` when unreadable. */
export function startOfNextSaoPauloDay(civil: string): Date | null {
  const start = startOfSaoPauloDay(civil);
  return start === null ? null : new Date(start.getTime() + DAY_MS);
}

/** Civil day `days` away from another (negative = earlier); `null` when unreadable. */
export function addCivilDays(civil: string, days: number): string | null {
  const start = startOfSaoPauloDay(civil);
  return start === null ? null : civilDateInSaoPaulo(new Date(start.getTime() + days * DAY_MS));
}

/** `YYYY-MM-DD` → `dd/mm/aaaa` (empty when unreadable). */
export function formatCivilBr(civil: string | null): string {
  const parts = parseCivilDate(civil);
  return parts === null ? "" : `${pad(parts.day)}/${pad(parts.month)}/${pad(parts.year, 4)}`;
}
