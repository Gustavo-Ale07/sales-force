import { Inject, Injectable } from '@nestjs/common';
import { workDayOff, type Database } from '@salesforce/db';
import type { NonworkingKind, WorkCalendar } from '@salesforce/domain';
import { asc, eq } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

/** First month the performance average may use (owner 2026-12-17: the months before July 2026 are not representative). */
export const PERFORMANCE_AVERAGE_FROM = '2026-07';

/** Days without work registered by the manager. */
@Injectable()
export class CalendarRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(): Promise<{ day: string; kind: NonworkingKind }[]> {
    const rows = await this.db.select({ day: workDayOff.day, kind: workDayOff.kind }).from(workDayOff).orderBy(asc(workDayOff.day));
    return rows.map((row) => ({ day: row.day, kind: row.kind as NonworkingKind }));
  }

  async calendar(): Promise<WorkCalendar> {
    return new Map((await this.list()).map((row) => [row.day, row.kind]));
  }

  async set(day: string, kind: NonworkingKind | null, accountId: string, at: Date): Promise<void> {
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
