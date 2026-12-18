import { auditLog, erpCustomer, notification,erpOpenTitle,erpOwnerSoldProduct, erpOwnerStock, erpPanelCustomerProductMonth, erpPanelDocument, erpProduct, syncState } from '@salesforce/db';
import { OwnerViewSchema, type OwnerView, type OwnerViewAccess, type OwnerViewAccounts } from '@salesforce/contracts';
import { DEMO_ACCOUNT_EMAILS } from '@salesforce/sankhya';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** Owner view: permission per person, and cards that are null when their source was not read. All values are synthetic. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const managerId = () => ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!;

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const today = syncedAt.toISOString().slice(0, 10);
  const month = `${today.slice(0, 7)}-01`;
  const mirror = { contentHash: 'x', syncedAt };
  await db.insert(erpCustomer).values([{ code: 9001, name: 'MARCADOR', state: 'AC', active: true, isCustomer: true, ...mirror }]);
  await db.insert(erpOpenTitle).values([{ nufin: 1, customerCode: 9001, dueDate: '2026-01-05', amount: '100.00', paidAmount: '0.00', ...mirror }]);
  await db.insert(erpPanelDocument).values([
    { kind: 'invoice', nunota: 1, number: 1, sellerCode: 103, customerCode: 9001, date: today, month, weekStart: today, amount: '500.00', orderNunota: null, fromEarlier: false, billedMonth: null, syncedAt },
  ]);
  await db.insert(erpOwnerSoldProduct).values([{ productCode: 880001, quantity: '10', amount: '100.00', syncedAt }]);
  await db.insert(erpOwnerStock).values([{ productCode: 880001, onHand: '0', reserved: '0', syncedAt }]);
  for (const entity of ['openTitles', 'ownerStock', 'ownerSoldProducts', 'managementInvoiced', 'managementOrders', 'managementProducts', 'managementSellers']) {
    await db
      .insert(syncState)
      .values({ entity, status: 'succeeded', lastSuccessAt: syncedAt })
      .onConflictDoUpdate({ target: syncState.entity, set: { status: 'succeeded', lastSuccessAt: syncedAt } });
  }
}

describe('owner view', () => {
  it('is closed to everyone until an administrator grants it, and the grant is audited', async () => {
    for (const who of ['admin', 'manager', 'seller1'] as const) {
      expect((await ctx.call(who, 'GET', '/owner-view')).status, who).toBe(403);
      expect((await ctx.call(who, 'GET', '/owner-view/access')).body as OwnerViewAccess, who).toEqual({ granted: false, digestEnabled: false, canGrant: who === 'admin' });
    }
    const list = (await ctx.call('admin', 'GET', '/owner-view/accounts')).body as OwnerViewAccounts;
    const manager = managerId();
    expect(list.accounts.every((account) => !account.granted)).toBe(true);
    expect((await ctx.call('manager', 'PUT', `/owner-view/accounts/${manager}`, { granted: true })).status).toBe(403);
    // The address of the 7h summary comes with the permission.
    expect((await ctx.call('admin', 'PUT', `/owner-view/accounts/${manager}`, { granted: true })).status).toBe(400);
    expect((await ctx.call('admin', 'PUT', `/owner-view/accounts/${manager}`, { granted: true, email: 'dono@example.test' })).status).toBe(200);
    expect((await ctx.call('manager', 'GET', '/owner-view/access')).body).toEqual({ granted: true, digestEnabled: true, canGrant: false });
    // A manager not listed by the installation neither reads the list.
    expect((await ctx.call('manager', 'GET', '/owner-view/accounts')).status).toBe(403);
    const audit = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'owner_view.access_changed'));
    expect(audit).toHaveLength(1);
  });

  it('gives the cards read and null for the ones never read, without cost or margin', async () => {
    const { status, body } = await ctx.call('manager', 'GET', '/owner-view');
    expect(status).toBe(200);
    expect(OwnerViewSchema.safeParse(body).success).toBe(true);
    const view = body as OwnerView;
    expect(view.receivables).toMatchObject({ overdue: '100.00' });
    expect(view.production).toMatchObject({ out: 1 });
    // The order items were never read: no card, never zero.
    expect(view.incomplete).toBeNull();
    expect(view.dropped).toBeNull();
    expect(view.forecast).not.toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/cost|margin|profit|payable/i);
  });

  it('hides the "stopped buying" card until there is history enough to tell, then shows it by itself', async () => {
    const db = ctx.database.handle.db;
    const at = ctx.clock.fn();
    await db
      .insert(syncState)
      .values({ entity: 'managementCustomerProducts', status: 'succeeded', lastSuccessAt: at })
      .onConflictDoUpdate({ target: syncState.entity, set: { status: 'succeeded', lastSuccessAt: at } });
    const month = (back: number) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
    const [customer] = await db.select({ code: erpCustomer.code }).from(erpCustomer).where(and(eq(erpCustomer.active, true), eq(erpCustomer.isCustomer, true))).limit(1);
    const [product] = await db.select({ code: erpProduct.code }).from(erpProduct).limit(1);
    const bought = (back: number) => ({ month: month(back), customerCode: customer!.code, productCode: product!.code, amount: '10.00', syncedAt: at });
    // Three months before the three recent ones: one short of what "used to buy often" takes.
    await db.insert(erpPanelCustomerProductMonth).values([4, 5, 6].map(bought));
    const view = async () => (await ctx.call('manager', 'GET', '/owner-view')).body as OwnerView & Record<string, unknown>;
    // Hidden: the key is not there (a card that could not be read says "null", which is not the same).
    expect('dropped' in (await view())).toBe(false);
    await db.insert(erpPanelCustomerProductMonth).values(bought(7));
    expect((await view()).dropped).toBeTruthy();
  });

  it('keeps the 7h summary choice and takes the access away', async () => {
    expect((await ctx.call('manager', 'PUT', '/owner-view/digest', { enabled: false })).body).toEqual({ granted: true, digestEnabled: false, canGrant: false });
    const db = ctx.database.handle.db;
    await db.insert(notification).values({
      id: '018f0000-0000-7000-8000-00000000d001', accountId: managerId(), category: 'owner', title: 'Resumo do dia', body: 'Último dia: R$ 1',
      refType: 'owner_view', refId: 'x', dedupeKey: 'owner:x', createdAt: ctx.clock.fn(),
    });
    await ctx.call('admin', 'PUT', `/owner-view/accounts/${managerId()}`, { granted: false });
    expect((await ctx.call('manager', 'GET', '/owner-view')).status).toBe(403);
    expect(await db.select({ body: notification.body, pushState: notification.pushState }).from(notification).where(eq(notification.category, 'owner'))).toEqual([
      { body: 'Resumo indisponível', pushState: 'skipped' },
    ]);
  });

  it('keeps further addresses of a person and the list of who only receives the 7h summary', async () => {
    const manager = managerId();
    const put = (path: string, body: unknown, as: 'admin' | 'manager' | 'seller1' = 'admin') => ctx.call(as, 'PUT', path, body);
    const accounts = async () => (await ctx.call('admin', 'GET', '/owner-view/accounts')).body as OwnerViewAccounts;
    const person = async () => (await accounts()).accounts.find((row) => row.accountId === manager)!;

    expect((await put(`/owner-view/accounts/${manager}`, { granted: true, email: 'dono@example.test', extraEmails: ['segundo@example.test', 'Terceiro@Example.test', 'segundo@example.test'] })).status).toBe(200);
    expect((await person()).extraEmails.sort()).toEqual(['segundo@example.test', 'terceiro@example.test']);

    expect((await put('/owner-view/recipients', { emails: ['Socio@example.test', 'outro@example.test'] })).status).toBe(200);
    expect((await accounts()).recipients.sort()).toEqual(['outro@example.test', 'socio@example.test']);

    // An address is written down once: not twice among the recipients and the people, nor equal to the person's main one.
    expect((await put('/owner-view/recipients', { emails: ['segundo@example.test'] })).status).toBe(400);
    expect((await put('/owner-view/recipients', { emails: ['dono@example.test'] })).status).toBe(400);
    expect((await put(`/owner-view/accounts/${manager}`, { granted: true, extraEmails: ['socio@example.test'] })).status).toBe(400);
    expect((await put(`/owner-view/accounts/${manager}`, { granted: true, extraEmails: ['dono@example.test'] })).status).toBe(400);
    expect((await put('/owner-view/recipients', { emails: ['sem-arroba'] })).status).toBe(400);

    // Replacing keeps what stays, drops what goes.
    expect((await put(`/owner-view/accounts/${manager}`, { granted: true, extraEmails: ['segundo@example.test'] })).status).toBe(200);
    expect((await person()).extraEmails).toEqual(['segundo@example.test']);
    expect((await put('/owner-view/recipients', { emails: ['outro@example.test'] })).status).toBe(200);
    expect((await accounts()).recipients).toEqual(['outro@example.test']);

    // Only who may release the view; the audit keeps counts, never an address.
    expect((await put('/owner-view/recipients', { emails: [] }, 'manager')).status).toBe(403);
    expect((await put('/owner-view/recipients', { emails: [] }, 'seller1')).status).toBe(403);
    const changes = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'owner_view.recipients_changed'));
    expect(changes).toHaveLength(2);
    expect(changes.map((row) => row.detail)).toEqual([{ added: 2, removed: 0 }, { added: 0, removed: 1 }]);
    expect(JSON.stringify(await ctx.database.handle.db.select().from(auditLog))).not.toMatch(/example\.test/);

    // Taking the access away takes the person's further addresses; the recipients stay.
    expect((await put(`/owner-view/accounts/${manager}`, { granted: false })).status).toBe(200);
    expect((await person()).extraEmails).toEqual([]);
    expect((await accounts()).recipients).toEqual(['outro@example.test']);
    await put('/owner-view/recipients', { emails: [] });
  });

  it('lets the manager whose login the installation lists release it, with the audit', async () => {
    const listed = await startCommercialApp(postgres, opened, { ownerViewGrantorLogins: [DEMO_ACCOUNT_EMAILS.manager.toLowerCase()] });
    const other = listed.accounts.ids[DEMO_ACCOUNT_EMAILS.admin]!;
    expect((await listed.call('manager', 'GET', '/owner-view/access')).body).toMatchObject({ canGrant: true, granted: false });
    expect((await listed.call('manager', 'GET', '/owner-view/accounts')).status).toBe(200);
    expect((await listed.call('manager', 'PUT', `/owner-view/accounts/${other}`, { granted: true, email: 'dono@example.test' })).status).toBe(200);
    expect((await listed.call('seller1', 'GET', '/owner-view/accounts')).status).toBe(403);
    expect(await listed.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'owner_view.access_changed'))).toHaveLength(1);
  });
});
