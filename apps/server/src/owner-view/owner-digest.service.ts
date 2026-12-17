import type { OwnerView } from '@salesforce/contracts';
import { account, notification, ownerViewAccess, type Database } from '@salesforce/db';
import { ownerDigestNotification, sumTotals, workWeight, type WorkCalendar } from '@salesforce/domain';
import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { CalendarRepository } from '../management/calendar.repository.js';
import { businessDay } from '../management/context.service.js';
import { uuidv7 } from '../platform/ids.js';
import type { Clock } from '../platform/tokens.js';

/** The summary goes out from 7h to noon (America/Sao_Paulo): a worker down at 7h still sends it, never at night. */
export const DIGEST_FROM_HOUR = 7;
const DIGEST_UNTIL_HOUR = 12;
const DAY_MS = 86_400_000;

const hourOf = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(now));

/** The last day before `today` on which there was work. */
export function lastWorkedDay(today: string, calendar: WorkCalendar): string | null {
  const start = Date.parse(`${today}T00:00:00Z`);
  for (let back = 1; back <= 62; back += 1) {
    const day = new Date(start - back * DAY_MS).toISOString().slice(0, 10);
    if (workWeight(day, calendar) > 0) return day;
  }
  return null;
}

/**
 * The 7h summary (worker, inside the notification sweep): on a work day, one notification per day for who has the owner
 * view and did not turn it off. The push itself is the normal notification dispatch. Figures that could not be read are
 * not sent as zero: without the month's figures nothing is created and the next sweep tries again.
 */
export class OwnerDigestService {
  constructor(
    private readonly deps: {
      readonly db: Database;
      readonly now: Clock;
      readonly calendar: Pick<CalendarRepository, 'calendar'>;
      readonly invoices: { days(from: string, to: string): PromiseLike<readonly { readonly day: string; readonly value: string }[]> };
      readonly view: () => Promise<OwnerView>;
    },
  ) {}

  async run(): Promise<number> {
    const now = this.deps.now();
    const hour = hourOf(now);
    if (hour < DIGEST_FROM_HOUR || hour >= DIGEST_UNTIL_HOUR) return 0;
    const today = businessDay(now);
    const calendar = await this.deps.calendar.calendar();
    if (workWeight(today, calendar) === 0) return 0;

    const table = ownerViewAccess;
    const due = await this.deps.db
      .select({ accountId: table.accountId })
      .from(table)
      .innerJoin(account, eq(account.id, table.accountId))
      .where(
        and(
          eq(table.digestEnabled, true),
          or(isNull(table.digestSentOn), lt(table.digestSentOn, today)),
          eq(account.status, 'active'),
          inArray(account.role, ['admin', 'manager', 'seller']),
        ),
      );
    if (due.length === 0) return 0;

    const view = await this.deps.view();
    const last = lastWorkedDay(today, calendar);
    if (view.forecast === null || last === null) return 0;
    const rows = await this.deps.invoices.days(last.slice(0, 7), last.slice(0, 7));
    const content = ownerDigestNotification({
      day: today,
      lastDaySales: sumTotals(rows.filter((row) => row.day === last).map((row) => row.value)),
      forecast: view.forecast.outlook?.expected ?? null,
      attention: view.attention?.[0] ?? null,
    });

    let created = 0;
    for (const { accountId } of due) {
      await this.deps.db.transaction(async (tx) => {
        // Claim the day first: the row lock serialises with a revocation made while the figures were being read.
        const claimed = await tx
          .update(table)
          .set({ digestSentOn: today })
          .where(and(eq(table.accountId, accountId), eq(table.digestEnabled, true), or(isNull(table.digestSentOn), lt(table.digestSentOn, today))))
          .returning({ accountId: table.accountId });
        if (claimed.length === 0) return;
        created += 1;
        await tx
          .insert(notification)
          .values({
            id: uuidv7(now.getTime()),
            accountId,
            category: content.category,
            title: content.title,
            body: content.body,
            refType: content.refType,
            refId: content.refId,
            dedupeKey: content.dedupeKey,
            createdAt: now,
          })
          .onConflictDoNothing();
      });
    }
    return created;
  }
}
