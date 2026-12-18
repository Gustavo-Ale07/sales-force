import { DEMO_ACCOUNT_EMAILS } from '@salesforce/sankhya';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Full access (owner 2026-12-18): a login listed in the server configuration does and sees everything of the manager and of the
 * administrator; nobody else changes. The list is configuration, so the same account without it has no extra access at all.
 */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('full access', () => {
  it('opens what the administrator and the manager have to the listed login, and nothing to anybody else', async () => {
    const app = await startCommercialApp(postgres, opened, { fullAccessLogins: [DEMO_ACCOUNT_EMAILS.manager.toLowerCase()] });

    // Administrator-only route, management panel, owner view and its grant list: all open to the listed manager.
    // The limits are administrator-only: past the policy the screen answers 404 here because the approval flow is off in this app.
    expect((await app.call('manager', 'GET', '/discount-limits')).status).toBe(404);
    expect((await app.call('manager', 'GET', '/management/month')).status).toBe(200);
    expect((await app.call('manager', 'GET', '/owner-view/access')).body).toMatchObject({ granted: true, canGrant: true });
    expect((await app.call('manager', 'GET', '/owner-view/accounts')).status).toBe(200);
    expect((await app.call('manager', 'GET', '/owner-view')).status).toBe(200);
    const session = (await app.call('manager', 'GET', '/auth/session')).body;
    expect(session.account).toMatchObject({ role: 'manager', fullAccess: true, managementPanel: true });

    // Everybody else is as before.
    expect((await app.call('seller1', 'GET', '/discount-limits')).status).toBe(403);
    expect((await app.call('seller1', 'GET', '/owner-view/accounts')).status).toBe(403);
    expect((await app.call('seller1', 'GET', '/auth/session')).body.account.fullAccess).toBeUndefined();
    expect((await app.call('admin', 'GET', '/auth/session')).body.account.fullAccess).toBeUndefined();
  });

  it('is nothing without the configuration, and never raises a seller whose login is listed', async () => {
    const plain = await startCommercialApp(postgres, opened, {});
    expect((await plain.call('manager', 'GET', '/discount-limits')).status).toBe(403);
    expect((await plain.call('manager', 'GET', '/owner-view/accounts')).status).toBe(403);
    expect((await plain.call('manager', 'GET', '/auth/session')).body.account.fullAccess).toBeUndefined();

    const seller = await startCommercialApp(postgres, opened, { fullAccessLogins: [DEMO_ACCOUNT_EMAILS.seller1.toLowerCase()] });
    expect((await seller.call('seller1', 'GET', '/discount-limits')).status).toBe(403);
    expect((await seller.call('seller1', 'GET', '/auth/session')).body.account.fullAccess).toBeUndefined();
  });
});
