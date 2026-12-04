import { randomUUID } from 'node:crypto';
import { notification, pushDevice } from '@salesforce/db';
import { DEMO_ACCOUNT_EMAILS } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/observability/logger.js';
import { ExpoPushSender } from '../../src/notifications/expo-push.sender.js';
import {
  NotificationSweepService,
  type PushMessage,
  type PushReceipt,
  type PushSender,
  type PushTicket,
} from '../../src/notifications/notification-sweep.service.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

class FakeSender implements PushSender {
  sends = 0;
  receiptCalls: string[][] = [];
  receiptMap = new Map<string, PushReceipt>();
  failReceipts = false;
  sendDelayMs = 0;
  private counter = 0;
  async send(messages: readonly PushMessage[]): Promise<readonly PushTicket[]> {
    this.sends += 1;
    if (this.sendDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.sendDelayMs));
    return messages.map(() => ({ status: 'ok' as const, id: `ticket-${(this.counter += 1)}` }));
  }
  async receipts(ids: readonly string[]): Promise<ReadonlyMap<string, PushReceipt>> {
    this.receiptCalls.push([...ids]);
    if (this.failReceipts) throw new Error('network down');
    return new Map(ids.flatMap((id) => (this.receiptMap.has(id) ? [[id, this.receiptMap.get(id)!] as const] : [])));
  }
}

const logs: { level: string; fields: Record<string, unknown>; message: string }[] = [];
const logger = {
  ...createLogger({ level: 'silent', service: 'test' }),
  warn: (fields: Record<string, unknown>, message: string) => logs.push({ level: 'warn', fields, message }),
  error: (fields: Record<string, unknown>, message: string) => logs.push({ level: 'error', fields, message }),
};
const db = () => ctx.database.handle.db;
const seller = () => ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.seller1]!;
const sweepOf = (sender: PushSender) => new NotificationSweepService({ db: db(), sender, now: ctx.clock.fn, logger: logger as never });

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

async function newPush(): Promise<{ id: string; deviceId: string }> {
  await db().update(pushDevice).set({ disabledAt: ctx.clock.fn() }).where(eq(pushDevice.accountId, seller()));
  const deviceId = randomUUID();
  await db().insert(pushDevice).values({ id: deviceId, accountId: seller(), token: `ExponentPushToken[${randomUUID()}]`, platform: 'android' });
  const id = randomUUID();
  await db().insert(notification).values({
    id,
    accountId: seller(),
    category: 'task',
    title: 'titulo secreto',
    body: 'corpo secreto',
    refType: 'task',
    refId: randomUUID(),
    dedupeKey: `k-${id}`,
    createdAt: ctx.clock.fn(),
  });
  return { id, deviceId };
}
const rowOf = async (id: string) => (await db().select().from(notification).where(eq(notification.id, id)))[0]!;

describe('push receipts', () => {
  it('stores the ticket id, does not read the receipt before 60 s, then records ok', async () => {
    const sender = new FakeSender();
    const { id } = await newPush();
    await sweepOf(sender).run();
    const sent = await rowOf(id);
    expect(sent.pushState).toBe('sent');
    expect(sent.pushTicketId).toMatch(/^ticket-\d+@/);
    const ticket = sent.pushTicketId!.split('@')[0]!;
    ctx.clock.advance(30_000);
    await sweepOf(sender).run();
    expect(sender.receiptCalls).toHaveLength(0);
    sender.receiptMap.set(ticket, { status: 'ok' });
    ctx.clock.advance(40_000);
    await sweepOf(sender).run();
    const checked = await rowOf(id);
    expect(checked.pushReceiptState).toBe('ok');
    expect(checked.pushReceiptCheckedAt).not.toBeNull();
    const calls = sender.receiptCalls.length;
    ctx.clock.advance(60_000);
    await sweepOf(sender).run();
    expect(sender.receiptCalls.length).toBe(calls); // already checked: never read again
  });

  it('an error receipt is logged without personal data; DeviceNotRegistered disables the device', async () => {
    logs.length = 0;
    const sender = new FakeSender();
    const { id, deviceId } = await newPush();
    await sweepOf(sender).run();
    const ticket = (await rowOf(id)).pushTicketId!.split('@')[0]!;
    sender.receiptMap.set(ticket, { status: 'error', error: 'DeviceNotRegistered', message: 'token ExponentPushToken[x] invalid' });
    ctx.clock.advance(90_000);
    await sweepOf(sender).run();
    expect((await rowOf(id)).pushReceiptState).toBe('error:DeviceNotRegistered');
    const [device] = await db().select().from(pushDevice).where(eq(pushDevice.id, deviceId));
    expect(device?.disabledAt).not.toBeNull();
    const entry = logs.find((l) => l.message === 'push receipt error');
    expect(entry?.fields).toEqual({ code: 'push_receipt_error', notificationId: id, error: 'DeviceNotRegistered' });
    expect(JSON.stringify(logs)).not.toMatch(/ExponentPushToken|secreto/);
  });

  it('an invalid FCM credential receipt is an error log and keeps the device enabled', async () => {
    logs.length = 0;
    const sender = new FakeSender();
    const { id, deviceId } = await newPush();
    await sweepOf(sender).run();
    const ticket = (await rowOf(id)).pushTicketId!.split('@')[0]!;
    sender.receiptMap.set(ticket, { status: 'error', error: 'InvalidCredentials' });
    ctx.clock.advance(90_000);
    await sweepOf(sender).run();
    expect((await rowOf(id)).pushReceiptState).toBe('error:InvalidCredentials');
    expect(logs.some((l) => l.level === 'error' && l.message === 'credencial FCM inválida para o pacote')).toBe(true);
    const [device] = await db().select().from(pushDevice).where(eq(pushDevice.id, deviceId));
    expect(device?.disabledAt).toBeNull();
  });

  it('a network failure reading receipts never breaks the sweep and is retried next cycle', async () => {
    logs.length = 0;
    const sender = new FakeSender();
    const { id } = await newPush();
    await sweepOf(sender).run();
    const ticket = (await rowOf(id)).pushTicketId!.split('@')[0]!;
    sender.failReceipts = true;
    ctx.clock.advance(90_000);
    await expect(sweepOf(sender).run()).resolves.toBeDefined();
    expect((await rowOf(id)).pushReceiptCheckedAt).toBeNull();
    expect(logs.some((l) => l.level === 'warn' && l.message === 'push receipts unavailable')).toBe(true);
    sender.failReceipts = false;
    sender.receiptMap.set(ticket, { status: 'ok' });
    await sweepOf(sender).run();
    expect((await rowOf(id)).pushReceiptState).toBe('ok');
  });

  it('two simultaneous runs join one execution: a single send', async () => {
    const sender = new FakeSender();
    sender.sendDelayMs = 150;
    await newPush();
    const service = sweepOf(sender);
    const [a, b] = await Promise.all([service.run(), service.run()]);
    expect(a).toBe(b);
    expect(sender.sends).toBe(1);
  });
});

describe('ExpoPushSender', () => {
  it('sends priority high, channelId default and ttl; reads ticket ids and receipts', async () => {
    const bodies: unknown[] = [];
    const fetchFake = (async (url: string, init: { body: string }) => {
      bodies.push({ url, body: JSON.parse(init.body) });
      if (String(url).endsWith('/send')) return { ok: true, json: async () => ({ data: [{ status: 'ok', id: 'abc' }, { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }] }) };
      return { ok: true, json: async () => ({ data: { abc: { status: 'ok' }, def: { status: 'error', message: 'm', details: { error: 'InvalidCredentials' } } } }) };
    }) as unknown as typeof fetch;
    const sender = new ExpoPushSender(fetchFake);
    const message = { title: 't', body: 'b', data: { refType: 'task', refId: '1' } };
    const tickets = await sender.send([{ to: 'a', ...message }, { to: 'b', ...message }]);
    expect(tickets).toEqual([{ status: 'ok', id: 'abc' }, { status: 'device_not_registered', message: 'x' }]);
    const sent = (bodies[0] as { body: Record<string, unknown>[] }).body[0]!;
    expect(sent).toMatchObject({ priority: 'high', channelId: 'default', ttl: 3600 });
    const receipts = await sender.receipts(['abc', 'def']);
    expect((bodies[1] as { url: string; body: unknown }).body).toEqual({ ids: ['abc', 'def'] });
    expect(receipts.get('abc')).toEqual({ status: 'ok' });
    expect(receipts.get('def')).toEqual({ status: 'error', error: 'InvalidCredentials', message: 'm' });
  });
});
