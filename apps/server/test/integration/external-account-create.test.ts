import { account, accountSellerLink, auditLog, erpSeller, session } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountRepository } from '../../src/iam/account.repository.js';
import { AuditService } from '../../src/iam/audit.service.js';
import { AuthService } from '../../src/iam/auth.service.js';
import { DrizzleExternalAccountLinks, UNUSABLE_PASSWORD_HASH } from '../../src/iam/drizzle-external-account-links.js';
import { ExternalAccountError, ExternalAccountService } from '../../src/iam/external-account.service.js';
import { Argon2idPasswordHasher } from '../../src/iam/password-hasher.js';
import { SessionRepository } from '../../src/iam/session.repository.js';
import { ThrottleRepository } from '../../src/iam/throttle.repository.js';
import { createLogger } from '../../src/observability/logger.js';
import { storeConfiguration, seedDemoMirror } from '../helpers/commercial-fixture.js';
import { TestClock, createTestAccount, testAuthConfig, withoutMirror } from '../helpers/auth.js';
import { FakeExternalIdentityVerifier } from '../helpers/external-identity.js';
import { captureLogs, createMigratedDatabase, startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const SANKHYA_PASSWORD = 'Sankhya-Only-Passphrase-77';
const EXTERNAL_ID = '4711';
const META = { ip: '203.0.113.9', userAgent: 'vitest', requestId: 'req-1' } as const;
const SIGNAL = new AbortController().signal;

async function setup(options: { config?: boolean } = {}) {
  const database = await createMigratedDatabase(postgres);
  opened.push(() => database.handle.close());
  const clock = new TestClock();
  await seedDemoMirror(database.handle);
  if (options.config !== false) await storeConfiguration(database.handle);
  const verifier = new FakeExternalIdentityVerifier();
  for (const login of ['SUP', 'sup']) {
    verifier.users.set(login, {
      password: SANKHYA_PASSWORD,
      identity: { externalUserId: EXTERNAL_ID, displayName: '', sellerCode: null, active: true },
    });
  }
  const audit = new AuditService(database.handle.db, clock.fn);
  const service = new ExternalAccountService(database.handle.db, verifier, audit, clock.fn).attributeTo('operator-test');
  return { database, db: database.handle.db, clock, verifier, service };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const create = (ctx: Ctx, over: Partial<Parameters<ExternalAccountService['createExternalAccount']>[0]> = {}) =>
  ctx.service.createExternalAccount(
    { username: 'SUP', displayName: 'Suporte', role: 'seller', sellerCode: 103, password: SANKHYA_PASSWORD, ...over },
    SIGNAL,
  );

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExternalAccountError);
    return (error as ExternalAccountError).reason;
  }
  throw new Error('expected a refusal');
}

const accountRows = async (ctx: Ctx) => withoutMirror(await ctx.db.select().from(account));

describe('ExternalAccountService.createExternalAccount', () => {
  it('creates an active seller account with the identity from the verifier, an unusable local password and the explicit link', async () => {
    const ctx = await setup();
    const id = await create(ctx);
    const [row] = await ctx.db.select().from(account).where(eq(account.id, id));
    expect(row).toMatchObject({ email: 'sup', role: 'seller', status: 'active', externalUserId: EXTERNAL_ID, passwordHash: UNUSABLE_PASSWORD_HASH });
    const links = await ctx.db.select().from(accountSellerLink).where(eq(accountSellerLink.accountId, id));
    expect(links.map((l) => l.sellerCode)).toEqual([103]);
    expect(ctx.verifier.calls).toEqual([{ login: 'SUP', passwordWasSecret: true }]);
  });

  it('audits creation and link without the password or the external identity', async () => {
    const ctx = await setup();
    const id = await create(ctx);
    const rows = await ctx.db.select().from(auditLog);
    expect(rows.map((r) => r.action).sort()).toEqual(['account.created', 'account.seller_linked']);
    const dump = JSON.stringify(rows);
    expect(dump).toContain(id);
    expect(dump).toContain('operator-test');
    // The ids in the rows are random UUIDs: their hex digits can contain the short numeric EXTERNAL_ID by chance (about 1 run in
    // several hundred), so the secret scan runs on the dump with every UUID masked. Nothing else is excluded.
    const masked = dump.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>');
    for (const secret of [SANKHYA_PASSWORD, EXTERNAL_ID, 'Passphrase']) expect(masked).not.toContain(secret);
  });

  it('creates an admin without a seller link and refuses a seller code for it', async () => {
    const ctx = await setup();
    expect(await refusal(create(ctx, { role: 'admin' }))).toBe('seller_code_not_allowed');
    const id = await create(ctx, { role: 'admin', sellerCode: undefined });
    expect(await ctx.db.select().from(accountSellerLink).where(eq(accountSellerLink.accountId, id))).toHaveLength(0);
  });

  it('a seller without an explicit valid seller code is refused before the verifier is called', async () => {
    const ctx = await setup();
    expect(await refusal(create(ctx, { sellerCode: undefined }))).toBe('seller_code_required');
    expect(await refusal(create(ctx, { sellerCode: 0 }))).toBe('seller_code_required');
    expect(await refusal(create(ctx, { role: 'root' }))).toBe('invalid_role');
    expect(ctx.verifier.calls).toHaveLength(0);
    expect(await accountRows(ctx)).toHaveLength(0);
  });

  it('refuses an unknown, inactive or deleted seller and a seller already linked, creating nothing', async () => {
    const ctx = await setup();
    expect(await refusal(create(ctx, { sellerCode: 987654 }))).toBe('seller_unavailable');
    await ctx.db.update(erpSeller).set({ active: false }).where(eq(erpSeller.code, 103));
    expect(await refusal(create(ctx))).toBe('seller_unavailable');
    await ctx.db.update(erpSeller).set({ active: true, deletedAt: new Date() }).where(eq(erpSeller.code, 103));
    expect(await refusal(create(ctx))).toBe('seller_unavailable');
    await ctx.db.update(erpSeller).set({ deletedAt: null }).where(eq(erpSeller.code, 103));
    await create(ctx);
    ctx.verifier.users.set('other', { password: SANKHYA_PASSWORD, identity: { externalUserId: '4712', displayName: '', sellerCode: null, active: true } });
    expect(await refusal(create(ctx, { username: 'other' }))).toBe('seller_already_linked');
    expect(await accountRows(ctx)).toHaveLength(1);
  });

  it('refuses without a current configuration version and creates nothing', async () => {
    const ctx = await setup({ config: false });
    expect(await refusal(create(ctx))).toBe('no_configuration_version');
    expect(await accountRows(ctx)).toHaveLength(0);
  });

  it('refuses an existing login (the local administrator is never converted or touched)', async () => {
    const ctx = await setup();
    const admin = await createTestAccount(ctx.database.handle, { username: 'sup', role: 'admin' }, ctx.clock.fn);
    const before = (await ctx.db.select().from(account).where(eq(account.id, admin.id)))[0];
    expect(await refusal(create(ctx, { username: 'SUP', role: 'admin', sellerCode: undefined }))).toBe('username_taken');
    expect((await ctx.db.select().from(account).where(eq(account.id, admin.id)))[0]).toEqual(before);
    expect(await accountRows(ctx)).toHaveLength(1);
    expect(ctx.verifier.calls).toHaveLength(0);
  });

  it('refuses a Sankhya user that is already linked to another account', async () => {
    const ctx = await setup();
    await create(ctx);
    ctx.verifier.users.set('sup2', { password: SANKHYA_PASSWORD, identity: { externalUserId: EXTERNAL_ID, displayName: '', sellerCode: null, active: true } });
    expect(await refusal(create(ctx, { username: 'sup2', role: 'admin', sellerCode: undefined }))).toBe('external_identity_taken');
    expect(await accountRows(ctx)).toHaveLength(1);
  });

  it.each([
    ['wrong Sankhya password', () => undefined, 'invalid_credentials'],
    ['verifier error', (c: Ctx) => { c.verifier.forced = 'throw'; }, 'verifier_unavailable'],
    ['verifier unavailable', (c: Ctx) => { c.verifier.forced = { fail: 'unavailable' }; }, 'verifier_unavailable'],
    ['verifier rate limited', (c: Ctx) => { c.verifier.forced = { fail: 'rate_limited' }; }, 'verifier_rate_limited'],
    ['inactive directory user', (c: Ctx) => { c.verifier.forced = { ok: { externalUserId: '9', displayName: '', sellerCode: null, active: false } }; }, 'identity_inactive'],
  ] as const)('creates no account on %s', async (_label, prepare, reason) => {
    const ctx = await setup();
    prepare(ctx);
    expect(await refusal(create(ctx, { password: _label === 'wrong Sankhya password' ? 'not-the-password-123' : SANKHYA_PASSWORD }))).toBe(reason);
    expect(await accountRows(ctx)).toHaveLength(0);
    expect(await ctx.db.select().from(accountSellerLink)).toHaveLength(0);
    expect(await ctx.db.select().from(auditLog)).toHaveLength(0);
  });

  it('refusal messages carry neither the password nor the external identity', async () => {
    const ctx = await setup();
    await create(ctx);
    ctx.verifier.users.set('dup', { password: SANKHYA_PASSWORD, identity: { externalUserId: EXTERNAL_ID, displayName: '', sellerCode: null, active: true } });
    try {
      await create(ctx, { username: 'dup', role: 'admin', sellerCode: undefined });
      throw new Error('expected a refusal');
    } catch (error) {
      const text = `${String(error)} ${JSON.stringify(error)}`;
      expect(text).not.toContain(SANKHYA_PASSWORD);
      expect(text).not.toContain(EXTERNAL_ID);
    }
  });

  it('the created account logs in through the external path with sellerCode:null and never with a local password', async () => {
    const ctx = await setup();
    const id = await create(ctx);
    const clock = new TestClock();
    const config = testAuthConfig({ externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs: 0 } });
    const capture = captureLogs();
    const auth = new AuthService(
      config,
      new Argon2idPasswordHasher(config.passwordHash),
      new AccountRepository(ctx.db),
      new SessionRepository(ctx.db),
      new ThrottleRepository(ctx.db),
      new AuditService(ctx.db, clock.fn),
      clock.fn,
      createLogger({ level: 'debug', service: 'api', destination: capture.stream }),
      ctx.verifier,
      new DrizzleExternalAccountLinks(ctx.db, new AuditService(ctx.db, clock.fn)),
    );
    const opened = await auth.loginExternal({ login: 'sup', password: SANKHYA_PASSWORD }, META);
    expect(opened.user).toMatchObject({ accountId: id, role: 'seller', sellerCodes: [103] });
    expect(await ctx.db.select().from(session)).toHaveLength(1);
    // The unusable local hash accepts no password at all.
    await expect(new Argon2idPasswordHasher(config.passwordHash).verify(UNUSABLE_PASSWORD_HASH, SANKHYA_PASSWORD)).resolves.toBe(false);
  });
});

/** PROD-GL-3: pending accounts, created without the person's password; the link completes at the person's own first login. */
describe('pending external account (no password asked)', () => {
  function authOf(ctx: Ctx) {
    const clock = new TestClock();
    const config = testAuthConfig({ externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs: 0 } });
    return new AuthService(
      config,
      new Argon2idPasswordHasher(config.passwordHash),
      new AccountRepository(ctx.db),
      new SessionRepository(ctx.db),
      new ThrottleRepository(ctx.db),
      new AuditService(ctx.db, clock.fn),
      clock.fn,
      createLogger({ level: 'debug', service: 'api', destination: captureLogs().stream }),
      ctx.verifier,
      new DrizzleExternalAccountLinks(ctx.db, new AuditService(ctx.db, clock.fn)),
    );
  }
  const pending = (ctx: Ctx, over: Partial<Parameters<ExternalAccountService['createExternalAccount']>[0]> = {}) =>
    ctx.service.createExternalAccount({ username: 'SUP', displayName: 'Suporte', role: 'manager', ...over }, SIGNAL);

  it('creates a manager with no identity, an unusable password, no seller link and never calls the verifier', async () => {
    const ctx = await setup();
    const id = await pending(ctx);
    const [row] = await ctx.db.select().from(account).where(eq(account.id, id));
    expect(row).toMatchObject({ email: 'sup', role: 'manager', status: 'active', externalUserId: null, passwordHash: UNUSABLE_PASSWORD_HASH });
    expect(await ctx.db.select().from(accountSellerLink)).toHaveLength(0);
    expect(ctx.verifier.calls).toHaveLength(0);
    expect((await ctx.db.select().from(auditLog)).map((r) => r.action)).toEqual(['account.created']);
  });

  it('cannot sign in before its own first login completes the link, and the first valid login binds the verified identity', async () => {
    const ctx = await setup();
    const id = await pending(ctx);
    const auth = authOf(ctx);
    // someone else's directory identity under a different login never matches the pending account
    ctx.verifier.users.set('other', { password: SANKHYA_PASSWORD, identity: { externalUserId: '9', displayName: '', sellerCode: null, active: true } });
    await expect(auth.loginExternal({ login: 'other', password: SANKHYA_PASSWORD }, META)).rejects.toBeDefined();
    // wrong password for the pending login: nothing is linked
    await expect(auth.loginExternal({ login: 'sup', password: 'wrong-wrong-wrong' }, META)).rejects.toBeDefined();
    expect((await ctx.db.select().from(account).where(eq(account.id, id)))[0]?.externalUserId).toBeNull();
    const opened = await auth.loginExternal({ login: 'sup', password: SANKHYA_PASSWORD }, META);
    expect(opened.user).toMatchObject({ accountId: id, role: 'manager' });
    expect((await ctx.db.select().from(account).where(eq(account.id, id)))[0]?.externalUserId).toBe(EXTERNAL_ID);
    expect((await ctx.db.select().from(auditLog)).map((r) => r.action)).toContain('account.external_linked');
  });

  it('the ordinary login entry point forwards a pending account to the directory (it was judged bad_password locally, 2026-12-02)', async () => {
    const ctx = await setup();
    const id = await pending(ctx);
    const auth = authOf(ctx);
    await expect(auth.login({ username: 'sup', password: 'wrong-wrong-wrong' }, META)).rejects.toBeDefined();
    expect((await ctx.db.select().from(account).where(eq(account.id, id)))[0]?.externalUserId).toBeNull();
    const opened = await auth.login({ username: 'sup', password: SANKHYA_PASSWORD }, META);
    expect(opened.user).toMatchObject({ accountId: id, role: 'manager' });
    expect((await ctx.db.select().from(account).where(eq(account.id, id)))[0]?.externalUserId).toBe(EXTERNAL_ID);
  });

  it('never claims a local account (the administrator keeps its real hash), an inactive account or an identity already bound', async () => {
    const ctx = await setup();
    await createTestAccount(ctx.database.handle, { username: 'admin.force', role: 'admin' });
    ctx.verifier.users.set('admin.force', { password: SANKHYA_PASSWORD, identity: { externalUserId: '555', displayName: '', sellerCode: null, active: true } });
    const auth = authOf(ctx);
    await expect(auth.loginExternal({ login: 'admin.force', password: SANKHYA_PASSWORD }, META)).rejects.toBeDefined();
    expect((await accountRows(ctx)).find((r) => r.email === 'admin.force')?.externalUserId ?? null).toBeNull();
    // an identity already bound to another account is not re-bound to a pending one
    ctx.verifier.users.set('first', { password: SANKHYA_PASSWORD, identity: { externalUserId: EXTERNAL_ID, displayName: '', sellerCode: null, active: true } });
    const firstId = await create(ctx, { username: 'first', role: 'admin', sellerCode: undefined });
    const second = await pending(ctx, { username: 'second' });
    ctx.verifier.users.set('second', { password: SANKHYA_PASSWORD, identity: { externalUserId: EXTERNAL_ID, displayName: '', sellerCode: null, active: true } });
    // the directory identity belongs to the account already bound to it: the session is that account's, never the pending one's
    const viaBound = await auth.loginExternal({ login: 'second', password: SANKHYA_PASSWORD }, META);
    expect(viaBound.user.accountId).toBe(firstId);
    expect((await ctx.db.select().from(account).where(eq(account.id, second)))[0]?.externalUserId).toBeNull();
  });

  it('keeps the explicit seller link for a pending seller and still refuses an existing login', async () => {
    const ctx = await setup();
    const id = await pending(ctx, { role: 'seller', sellerCode: 103 });
    expect((await ctx.db.select().from(accountSellerLink).where(eq(accountSellerLink.accountId, id))).map((l) => l.sellerCode)).toEqual([103]);
    expect(await refusal(pending(ctx))).toBe('username_taken');
    expect(await refusal(pending(ctx, { username: 'x', role: 'seller' }))).toBe('seller_code_required');
  });

  it('refuses a pending admin/technical account and does not bind the identity when an access check refuses the login', async () => {
    const ctx = await setup();
    expect(await refusal(pending(ctx, { username: 'adm', role: 'admin' }))).toBe('invalid_role');
    expect(await refusal(pending(ctx, { username: 'tec', role: 'technical' }))).toBe('invalid_role');
    // a pending seller whose ERP seller is inactive is refused by the access checks: the identity must stay unbound
    const id = await pending(ctx, { username: 'vend', role: 'seller', sellerCode: 103 });
    await ctx.db.update(erpSeller).set({ active: false }).where(eq(erpSeller.code, 103));
    ctx.verifier.users.set('vend', { password: SANKHYA_PASSWORD, identity: { externalUserId: '77', displayName: '', sellerCode: null, active: true } });
    await expect(authOf(ctx).loginExternal({ login: 'vend', password: SANKHYA_PASSWORD }, META)).rejects.toBeDefined();
    expect((await ctx.db.select().from(account).where(eq(account.id, id)))[0]?.externalUserId).toBeNull();
  });
});
