import { notification, ownerDigestAddress, ownerViewAccess } from '@salesforce/db';
import type { OwnerView } from '@salesforce/contracts';
import { DEMO_ACCOUNT_EMAILS } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OwnerDigestService, lastWorkedDay } from '../../src/owner-view/owner-digest.service.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** 7h summary. All values are synthetic. 2026-03-09 is a Monday. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const view = (forecast: OwnerView['forecast']): OwnerView => ({
  today: '2026-03-09', syncedAt: null, forecast, attention: [{ kind: 'out_of_stock', value: '3' }],
  receivables: null, customers: null, production: null, growth: null, incomplete: null, goalGap: null, dropped: null, dependency: null,
});
const forecast = {
  month: '2026-03', invoiced: '1000', goal: null,
  outlook: null,
} as NonNullable<OwnerView['forecast']>;

function digest(at: string, figures: OwnerView) {
  return new OwnerDigestService({
    db: ctx.database.handle.db,
    now: () => new Date(at),
    calendar: { calendar: async () => new Map() },
    invoices: { days: async () => [{ day: '2026-03-06', customerCode: 1, value: '1250000' }] },
    view: async () => figures,
  });
}

describe('owner 7h summary', () => {
  it('takes the last worked day, skipping the weekend', () => {
    expect(lastWorkedDay('2026-03-09', new Map())).toBe('2026-03-06');
  });

  it('sends once per work day, only to who has the view and left it on', async () => {
    const manager = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;
    const admin = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.admin]!;
    const db = ctx.database.handle.db;
    await db.insert(ownerViewAccess).values([
      { accountId: manager, grantedBy: admin, grantedAt: new Date('2026-03-01T00:00:00Z') },
      { accountId: admin, grantedBy: admin, grantedAt: new Date('2026-03-01T00:00:00Z'), digestEnabled: false },
    ]);
    const sent = () => db.select().from(notification).where(eq(notification.category, 'owner'));

    // Before 7h in São Paulo (09:59 UTC), on a Sunday and with no figures: nothing.
    expect(await digest('2026-03-09T09:59:00Z', view(forecast)).run()).toBe(0);
    expect(await digest('2026-03-08T11:00:00Z', view(forecast)).run()).toBe(0);
    expect(await digest('2026-03-09T10:00:00Z', view(null)).run()).toBe(0);
    expect(await sent()).toHaveLength(0);

    expect(await digest('2026-03-09T10:00:00Z', view(forecast)).run()).toBe(1);
    expect(await digest('2026-03-09T10:01:00Z', view(forecast)).run()).toBe(0);
    const rows = await sent();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountId: manager, refType: 'owner_view', title: 'Resumo do dia' });
    expect(rows[0]!.body).toContain('Último dia: R$ 1,25M');
    expect(rows[0]!.body).toContain('3 mais vendidos sem estoque');
  });

  it('e-mails a short summary once a day to the registered address, with no customer name', async () => {
    const db = ctx.database.handle.db;
    const manager = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;
    await db.update(ownerViewAccess).set({ email: 'dono@example.test' }).where(eq(ownerViewAccess.accountId, manager));
    const sent: { to: readonly string[]; subject: string; text: string }[] = [];
    const figures: OwnerView = {
      ...view(forecast),
      attention: [{ kind: 'overdue', value: '1500', customers: [{ customerCode: 1, name: 'MARCADOR SINTETICO', value: '1500' }] }],
    };
    const service = () =>
      new OwnerDigestService({
        db,
        now: () => new Date('2026-03-09T10:00:00Z'),
        calendar: { calendar: async () => new Map() },
        invoices: { days: async () => [{ day: '2026-03-06', value: '1250000' }] },
        view: async () => figures,
        mail: {
          settings: { smtp: { host: 'x', port: 25, security: 'none', user: null, password: null, name: 'x' }, fromName: 'Empresa', fromAddress: 'force@example.test', publicOrigin: 'https://force.example.test', redirectAllTo: null, orderStatusEnabled: false },
          transport: { send: async (message) => void sent.push(message) },
        },
      });
    expect(await service().run()).toBe(1);
    expect(await service().run()).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['dono@example.test'], subject: 'Resumo de 09/03' });
    expect(sent[0]!.text).toContain('Vendas de 06/03: R$ 1,25M');
    expect(sent[0]!.text).toContain('Abrir no Force: https://force.example.test');
    expect(sent[0]!.text).not.toContain('MARCADOR');
  });

  it('tries a failing e-mail three times in a day, half an hour apart, and stops', async () => {
    const db = ctx.database.handle.db;
    const manager = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;
    await db.update(ownerViewAccess).set({ email: 'dono@example.test', emailSentOn: null }).where(eq(ownerViewAccess.accountId, manager));
    let now = new Date('2026-03-09T10:00:00Z');
    let tries = 0;
    const service = new OwnerDigestService({
      db,
      now: () => now,
      calendar: { calendar: async () => new Map() },
      invoices: { days: async () => [] },
      view: async () => view(forecast),
      mail: {
        settings: { smtp: { host: 'x', port: 25, security: 'none', user: null, password: null, name: 'x' }, fromName: 'Empresa', fromAddress: 'force@example.test', publicOrigin: 'https://force.example.test', redirectAllTo: null, orderStatusEnabled: false },
        transport: {
          send: async () => {
            tries += 1;
            throw Object.assign(new Error('relay down'), { code: 'ECONNECTION', command: 'CONN' });
          },
        },
      },
    });
    await service.run();
    await service.run();
    expect(tries).toBe(1);
    for (const minute of ['10:31', '11:02', '11:33', '12:04']) {
      now = new Date(`2026-03-09T${minute}:00Z`);
      await service.run();
    }
    expect(tries).toBe(3);
  });

  it('creates nothing for an access removed while the figures were being read', async () => {
    const db = ctx.database.handle.db;
    const manager = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;
    const service = new OwnerDigestService({
      db,
      now: () => new Date('2026-03-10T10:00:00Z'),
      calendar: { calendar: async () => new Map() },
      invoices: { days: async () => [] },
      view: async () => {
        await db.delete(ownerViewAccess).where(eq(ownerViewAccess.accountId, manager));
        return view(forecast);
      },
    });
    expect(await service.run()).toBe(0);
    expect(await db.select().from(notification).where(eq(notification.dedupeKey, 'owner:2026-03-10'))).toHaveLength(0);
  });

  it('e-mails each further address once a day, also of someone with no account, and not of who turned the summary off', async () => {
    const db = ctx.database.handle.db;
    const manager = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;
    const admin = ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.admin]!;
    const at = new Date('2026-03-01T00:00:00Z');
    await db.insert(ownerViewAccess).values({ accountId: manager, grantedBy: admin, grantedAt: at, email: 'dono@example.test' });
    await db.insert(ownerDigestAddress).values([
      { address: 'segundo@example.test', accountId: manager, createdAt: at, createdBy: admin },
      { address: 'socio@example.test', accountId: null, createdAt: at, createdBy: admin },
    ]);
    const sent: string[] = [];
    let now = new Date('2026-03-16T10:00:00Z');
    const service = new OwnerDigestService({
      db,
      now: () => now,
      calendar: { calendar: async () => new Map() },
      invoices: { days: async () => [] },
      view: async () => view(forecast),
      mail: {
        settings: { smtp: { host: 'x', port: 25, security: 'none', user: null, password: null, name: 'x' }, fromName: 'Empresa', fromAddress: 'force@example.test', publicOrigin: 'https://force.example.test', redirectAllTo: null, orderStatusEnabled: false },
        transport: { send: async (message) => void sent.push(...message.to) },
      },
    });
    await service.run();
    await service.run();
    // One e-mail per address, the person's own and the further ones, and the second run sends nothing.
    expect(sent.sort()).toEqual(['dono@example.test', 'segundo@example.test', 'socio@example.test']);

    // The person turns the summary off: their addresses stop, the one with no account goes on.
    await db.update(ownerViewAccess).set({ digestEnabled: false }).where(eq(ownerViewAccess.accountId, manager));
    sent.length = 0;
    now = new Date('2026-03-17T10:00:00Z');
    await service.run();
    expect(sent).toEqual(['socio@example.test']);
  });
});
