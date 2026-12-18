import { Inject, Injectable, Optional } from '@nestjs/common';
import { workDayOff, type Database } from '@salesforce/db';
import {
  AUTOMATIC_HOLIDAYS_FROM,
  automaticHolidays,
  daysOffList,
  workCalendarOf,
  type DayOffEntry,
  type Holiday,
  type ManualDay,
  type ManualDayKind,
  type RegionalHoliday,
  type WorkCalendar,
} from '@salesforce/domain';
import { asc, eq } from 'drizzle-orm';
import { DATABASE, REGIONAL_HOLIDAYS } from '../platform/tokens.js';

/** First month the performance average may use (owner 2026-12-17: the months before July 2026 are not representative). */
export const PERFORMANCE_AVERAGE_FROM = '2026-07';

/** The automatic holidays are worked out for these years: the calendar answers for any month a screen may ask about. */
const FIRST_YEAR = Number(AUTOMATIC_HOLIDAYS_FROM.slice(0, 4));
const LAST_YEAR = FIRST_YEAR + 40;

/** The work calendar: holidays that enter by themselves (national and the installation's own), and the days the manager registered. */
@Injectable()
export class CalendarRepository {
  readonly #automatic: readonly Holiday[];

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Optional() @Inject(REGIONAL_HOLIDAYS) regional: readonly RegionalHoliday[] = [],
  ) {
    this.#automatic = automaticHolidays(regional, FIRST_YEAR, LAST_YEAR);
  }

  /** What the manager registered. */
  async manual(): Promise<ManualDay[]> {
    const rows = await this.db.select({ day: workDayOff.day, kind: workDayOff.kind }).from(workDayOff).orderBy(asc(workDayOff.day));
    return rows.map((row) => ({ day: row.day, kind: row.kind as ManualDayKind }));
  }

  /** The list of the screen: registered days and the automatic holidays up to the end of next year. */
  async entries(now: Date): Promise<DayOffEntry[]> {
    return daysOffList(this.#automatic, await this.manual(), { from: AUTOMATIC_HOLIDAYS_FROM, to: `${now.getUTCFullYear() + 1}-12-31` });
  }

  /** The calendar every figure counts worked days with. */
  async calendar(): Promise<WorkCalendar> {
    return workCalendarOf(this.#automatic, await this.manual());
  }

  /** Whether the day is a holiday that enters by itself. */
  isAutomaticHoliday(day: string): boolean {
    return day >= AUTOMATIC_HOLIDAYS_FROM && this.#automatic.some((holiday) => holiday.day === day);
  }

  async set(day: string, kind: ManualDayKind | null, accountId: string, at: Date): Promise<void> {
    if (kind === null) {
      await this.db.delete(workDayOff).where(eq(workDayOff.day, day));
      return;
    }
    await this.db
      .insert(workDayOff)
      .values({ day, kind, updatedAt: at, updatedBy: accountId })
      .onConflictDoUpdate({ target: workDayOff.day, set: { kind, updatedAt: at, updatedBy: accountId } });
  }
}
