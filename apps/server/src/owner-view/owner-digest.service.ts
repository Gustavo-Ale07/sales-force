import type { OwnerView } from '@salesforce/contracts';
import { account, notification, ownerDigestAddress, ownerViewAccess, type Database } from '@salesforce/db';
import { ownerAttentionSentence, ownerDigestNotification, summarizedMoney, sumTotals, workWeight, type WorkCalendar } from '@salesforce/domain';
import { and, eq, exists, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { MailSettings } from '../config/mail-env.js';
import { planDelivery } from '../mail/delivery-plan.js';
import { classifyMailFailure } from '../mail/mail-errors.js';
import type { MailTransport } from '../mail/ports.js';
import { renderOwnerDigest } from '../mail/templates/owner-digest.js';
import type { CalendarRepository } from '../management/calendar.repository.js';
import { businessDay } from '../management/context.service.js';
import type { Logger } from '../observability/logger.js';
import { uuidv7 } from '../platform/ids.js';
import type { Clock } from '../platform/tokens.js';

/** The summary goes out from 7h to noon (America/Sao_Paulo): a worker down at 7h still sends it, never at night. */
export const DIGEST_FROM_HOUR = 7;
const DIGEST_UNTIL_HOUR = 12;
const DAY_MS = 86_400_000;
/** E-mail tries per person and day, and the wait between them: the sweep runs every minute and the relay is shared. */
const MAIL_TRIES = 3;
const MAIL_RETRY_MS = 30 * 60_000;
const ROLES = ['admin', 'manager', 'seller'];

const hourOf = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(now));
const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/** The last day before `today` on which there was work. */
export function lastWorkedDay(today: string, calendar: WorkCalendar): string | null {
  const start = Date.parse(`${today}T00:00:00Z`);
  for (let back = 1; back <= 62; back += 1) {
    const day = new Date(start - back * DAY_MS).toISOString().slice(0, 10);
    if (workWeight(day, calendar) > 0) return day;
  }
  return null;
}

/** The e-mail channel: the Force's own SMTP relay. It does not depend on the customer order e-mails being on. */
export interface OwnerDigestMail {
  readonly settings: MailSettings;
  readonly transport: MailTransport;
}

/**
 * The 7h summary (worker, inside the notification sweep): on a work day, once per person with the owner view who did not
 * turn it off, as a notification (pushed by the normal dispatch) and as an e-mail to the address registered with the
 * permission. Figures that could not be read are not sent as zero: without the month's figures nothing is created and the
 * next sweep tries again.
 */
export class OwnerDigestService {
  /** Failed tries of the day, per account. In memory: a worker restart allows the tries again. */
  private readonly failed = new Map<string, { day: string; tries: number; retryAt: number }>();

  constructor(
    private readonly deps: {
      readonly db: Database;
      readonly now: Clock;
      readonly calendar: Pick<CalendarRepository, 'calendar'>;
      readonly invoices: { days(from: string, to: string): PromiseLike<readonly { readonly day: string; readonly value: string }[]> };
      readonly view: () => Promise<OwnerView>;
      readonly mail?: OwnerDigestMail | null;
      readonly logger?: Logger;
    },
  ) {}

  /** Returns how many people got something. */
  async run(): Promise<number> {
    const now = this.deps.now();
    const hour = hourOf(now);
    if (hour < DIGEST_FROM_HOUR || hour >= DIGEST_UNTIL_HOUR) return 0;
    const today = businessDay(now);
    const calendar = await this.deps.calendar.calendar();
    if (workWeight(today, calendar) === 0) return 0;

    const table = ownerViewAccess;
    const mail = this.deps.mail ?? null;
    const noPush = or(isNull(table.digestSentOn), lt(table.digestSentOn, today));
    const noEmail = and(isNotNull(table.email), or(isNull(table.emailSentOn), lt(table.emailSentOn, today)));
    const due = await this.deps.db
      .select({ accountId: table.accountId })
      .from(table)
      .innerJoin(account, eq(account.id, table.accountId))
      .where(and(eq(table.digestEnabled, true), mail === null ? noPush : or(noPush, noEmail), eq(account.status, 'active'), inArray(account.role, ROLES)));
    // Further addresses: of a person who still has the summary on, or of someone who only receives it.
    const extra = ownerDigestAddress;
    const extras =
      mail === null
        ? []
        : await this.deps.db
            .select({ address: extra.address })
            .from(extra)
            .leftJoin(table, eq(table.accountId, extra.accountId))
            .leftJoin(account, eq(account.id, extra.accountId))
            .where(
              and(
                or(isNull(extra.sentOn), lt(extra.sentOn, today)),
                or(isNull(extra.accountId), and(eq(table.digestEnabled, true), eq(account.status, 'active'), inArray(account.role, ROLES))),
              ),
            );
    if (due.length === 0 && extras.length === 0) return 0;

    const view = await this.deps.view();
    const last = lastWorkedDay(today, calendar);
    if (view.forecast === null || last === null) return 0;
    const rows = await this.deps.invoices.days(last.slice(0, 7), last.slice(0, 7));
    const lastDaySales = sumTotals(rows.filter((row) => row.day === last).map((row) => row.value));
    const content = ownerDigestNotification({ day: today, lastDaySales, forecast: view.forecast.outlook?.expected ?? null, attention: view.attention?.[0] ?? null });

    let reached = 0;
    for (const { accountId } of due) {
      const notified = await this.notify(accountId, today, content, now);
      const mailed = mail === null ? false : await this.email(accountId, today, last, lastDaySales, view, mail);
      if (notified || mailed) reached += 1;
    }
    if (mail !== null) {
      for (const { address } of extras) if (await this.emailExtra(address, today, last, lastDaySales, view, mail)) reached += 1;
    }
    return reached;
  }

  private async notify(accountId: string, today: string, content: ReturnType<typeof ownerDigestNotification>, now: Date): Promise<boolean> {
    const table = ownerViewAccess;
    return this.deps.db.transaction(async (tx) => {
      // Claim the day first: the row lock serialises with a revocation made while the figures were being read.
      const claimed = await tx
        .update(table)
        .set({ digestSentOn: today })
        .where(and(eq(table.accountId, accountId), eq(table.digestEnabled, true), or(isNull(table.digestSentOn), lt(table.digestSentOn, today))))
        .returning({ accountId: table.accountId });
      if (claimed.length === 0) return false;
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
      return true;
    });
  }

  /** The main address of a person with the owner view. */
  private email(accountId: string, today: string, last: string, lastDaySales: string, view: OwnerView, mail: OwnerDigestMail): Promise<boolean> {
    const table = ownerViewAccess;
    const stillAllowed = exists(
      this.deps.db
        .select({ one: sql`1` })
        .from(account)
        .where(and(eq(account.id, table.accountId), eq(account.status, 'active'), inArray(account.role, ROLES))),
    );
    return this.deliver(accountId, { today, last, lastDaySales, view, mail }, {
      claim: async () => {
        const [claimed] = await this.deps.db
          .update(table)
          .set({ emailSentOn: today })
          .where(and(eq(table.accountId, accountId), eq(table.digestEnabled, true), isNotNull(table.email), or(isNull(table.emailSentOn), lt(table.emailSentOn, today)), stillAllowed))
          .returning({ email: table.email });
        return claimed?.email ?? null;
      },
      release: async () => void (await this.deps.db.update(table).set({ emailSentOn: null }).where(eq(table.accountId, accountId))),
    });
  }

  /** A further address of a person (while they keep the summary on) or of someone who only receives it. One send per address. */
  private emailExtra(address: string, today: string, last: string, lastDaySales: string, view: OwnerView, mail: OwnerDigestMail): Promise<boolean> {
    const extra = ownerDigestAddress;
    const table = ownerViewAccess;
    const ownerStillAllowed = exists(
      this.deps.db
        .select({ one: sql`1` })
        .from(table)
        .innerJoin(account, eq(account.id, table.accountId))
        .where(and(eq(table.accountId, extra.accountId), eq(table.digestEnabled, true), eq(account.status, 'active'), inArray(account.role, ROLES))),
    );
    return this.deliver(`address:${address}`, { today, last, lastDaySales, view, mail }, {
      claim: async () => {
        const [claimed] = await this.deps.db
          .update(extra)
          .set({ sentOn: today })
          .where(and(eq(extra.address, address), or(isNull(extra.sentOn), lt(extra.sentOn, today)), or(isNull(extra.accountId), ownerStillAllowed)))
          .returning({ address: extra.address });
        return claimed?.address ?? null;
      },
      release: async () => void (await this.deps.db.update(extra).set({ sentOn: null }).where(eq(extra.address, address))),
    });
  }

  /**
   * Claimed before the send, so at most one e-mail a day per address; only a clearly transient failure releases the claim, up to
   * `MAIL_TRIES` tries a day. `key` tells the tries apart (a person's main address, or one further address).
   */
  private async deliver(
    key: string,
    figures: { today: string; last: string; lastDaySales: string; view: OwnerView; mail: OwnerDigestMail },
    claimOf: { claim: () => Promise<string | null>; release: () => Promise<void> },
  ): Promise<boolean> {
    const { today, last, lastDaySales, view, mail } = figures;
    const before = this.failed.get(key);
    const tries = before?.day === today ? before.tries : 0;
    if (tries > 0 && this.deps.now().getTime() < before!.retryAt) return false;
    const claimed = await claimOf.claim();
    if (!claimed) return false;

    const outlook = view.forecast?.outlook ?? null;
    const plan = planDelivery({ recipients: [claimed], replyTo: null, redirectAllTo: mail.settings.redirectAllTo });
    const message = renderOwnerDigest({
      companyName: mail.settings.fromName,
      day: shortDay(today),
      facts: [
        { label: `Vendas de ${shortDay(last)}`, value: summarizedMoney(lastDaySales) },
        ...(outlook === null ? [] : [{ label: 'Previsão do mês', value: summarizedMoney(outlook.expected) }]),
        ...(outlook?.goalPercent == null ? [] : [{ label: 'Do objetivo', value: `${outlook.goalPercent.replace('.', ',')}%` }]),
      ],
      points: (view.attention ?? []).map(ownerAttentionSentence),
      url: mail.settings.publicOrigin,
      notice: plan.notice,
    });
    try {
      await mail.transport.send({
        from: { name: mail.settings.fromName, address: mail.settings.fromAddress },
        to: plan.to,
        replyTo: plan.replyTo,
        subject: `${plan.subjectPrefix}${message.subject}`,
        html: message.html,
        text: message.text,
        attachments: [],
      });
      return true;
    } catch (error) {
      const failure = classifyMailFailure(error);
      // The address is personal data: the log carries the number of the try, never who it was.
      this.deps.logger?.warn({ errorClass: failure.errorClass, tries: tries + 1 }, 'owner digest e-mail failed');
      this.failed.set(key, { day: today, tries: tries + 1, retryAt: this.deps.now().getTime() + MAIL_RETRY_MS });
      if (failure.kind === 'transient' && tries + 1 < MAIL_TRIES) await claimOf.release();
      return false;
    }
  }
}
