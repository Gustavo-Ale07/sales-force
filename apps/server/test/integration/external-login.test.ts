import { account, auditLog, authThrottle, session } from '@salesforce/db';
import { resolveCustomerScopeOutcome } from '@salesforce/domain';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createOperatorAccountService } from '../../src/cli/operator.js';
import { AppError } from '../../src/http/app-error.js';
import { AccountRepository } from '../../src/iam/account.repository.js';
import { AuditService } from '../../src/iam/audit.service.js';
import { AuthService } from '../../src/iam/auth.service.js';
import { Argon2idPasswordHasher } from '../../src/iam/password-hasher.js';
import { toScopeActor } from '../../src/iam/policy.js';
import { SessionRepository } from '../../src/iam/session.repository.js';
import { ThrottleRepository } from '../../src/iam/throttle.repository.js';
import { createLogger } from '../../src/observability/logger.js';
import { DEMO_CONFIGURATION } from '@salesforce/sankhya';
import { storeConfiguration } from '../helpers/commercial-fixture.js';
import { TestClock, createTestAccount, testAuthConfig, TEST_HASH_PARAMS, withoutMirror } from '../helpers/auth.js';
import { FakeExternalIdentityVerifier, InMemoryExternalAccountLinks } from '../helpers/external-identity.js';
import { captureLogs, createMigratedDatabase, startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});

/**
 * Every test opens its own database and pool; closing them per test keeps the number of server backends constant
 * (they used to pile up until afterAll and approached max_connections near the last test). Close failures are not swallowed.
 */
async function closeOpenedHandles(): Promise<void> {
  const failures: unknown[] = [];
  for (const close of opened.splice(0).reverse()) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, `closing the test databases failed (${failures.length})`);
}

afterEach(closeOpenedHandles);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const META = { ip: '203.0.113.9', userAgent: 'vitest', requestId: 'req-1' } as const;
const EXT_PASSWORD = 'Ext-Directory-Passphrase-99';

async function setup(options: { enabled?: boolean; wire?: boolean; maxFailures?: number; allowedRoles?: readonly ('admin' | 'manager' | 'seller')[] } = {}) {
  const database = await createMigratedDatabase(postgres);
  opened.push(() => database.handle.close());
  const db = database.handle.db;
  const clock = new TestClock();
  const capture = captureLogs();
  const logger = createLogger({ level: 'debug', service: 'api', destination: capture.stream });
  const base = testAuthConfig();
  const config = testAuthConfig({
    ...(options.enabled === false ? {} : { externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs: 0 } }),
    ...(options.allowedRoles === undefined ? {} : { authMode: 'local' as const, allowedRoles: options.allowedRoles }),
    ...(options.maxFailures === undefined
      ? {}
      : { throttle: { ...base.throttle, account: { ...base.throttle.account, maxFailures: options.maxFailures } } }),
  });
  const verifier = new FakeExternalIdentityVerifier();
  const links = new InMemoryExternalAccountLinks();
  const wired = options.wire !== false;
  const service = new AuthService(
    config,
    new Argon2idPasswordHasher(config.passwordHash),
    new AccountRepository(db),
    new SessionRepository(db),
    new ThrottleRepository(db),
    new AuditService(db, clock.fn),
    clock.fn,
    logger,
    wired ? verifier : undefined,
    wired ? links : undefined,
  );
  return { database, db, clock, capture, service, verifier, links };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

/** A Force account + a directory user + the explicit link between them. */
async function provision(ctx: Ctx, opts: { email: string; login: string; role?: 'seller' | 'manager' | 'admin'; sellerCode?: number | null; active?: boolean; directorySeller?: number | null }) {
  const created = await createTestAccount(ctx.database.handle, { username: opts.email, role: opts.role ?? 'seller' }, ctx.clock.fn);
  if (opts.sellerCode !== undefined && opts.sellerCode !== null) {
    const configVersionId = await storeConfiguration(ctx.database.handle);
    const { accounts } = createOperatorAccountService(ctx.database.handle, TEST_HASH_PARAMS, ctx.clock.fn);
    await accounts.linkSeller(created.id, opts.sellerCode, configVersionId);
  }
  const externalUserId = `ext-${opts.login}`;
  ctx.verifier.users.set(opts.login, {
    password: EXT_PASSWORD,
    identity: {
      externalUserId,
      displayName: 'Directory Name',
      sellerCode: opts.directorySeller === undefined ? (opts.sellerCode ?? null) : opts.directorySeller,
      active: opts.active ?? true,
    },
  });
  ctx.links.links.set(externalUserId, created.id);
  return created;
}

async function failure(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof AppError)) {
      // Only names and codes: the driver message carries the SQL parameters (credentials, identities).
      const cause = (error as { cause?: { name?: unknown; code?: unknown } }).cause;
      const code = (error as { code?: unknown }).code;
      // eslint-disable-next-line preserve-caught-error -- the original error is deliberately dropped: its message quotes SQL parameters
      throw new Error(
        `unexpected non-AppError: name=${String((error as Error).name)} code=${typeof code === 'string' ? code : 'n/a'} cause.name=${String(cause?.name ?? 'n/a')} cause.code=${typeof cause?.code === 'string' ? cause.code : 'n/a'}`,
      );
    }
    return error as AppError;
  }
  throw new Error('expected a failure');
}

const audit = async (ctx: Ctx, action?: string) => {
  const rows = await ctx.db.select().from(auditLog);
  return action === undefined ? rows : rows.filter((row) => row.action === action);
};

describe('AuthService.loginExternal', () => {
  it('opens a new opaque session for a mapped, active, linked account', async () => {
    const ctx = await setup();
    const acc = await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });

    const first = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);
    const second = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);

    expect(first.user).toMatchObject({ accountId: acc.id, role: 'seller', sellerCodes: [103], channel: 'web' });
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second.token).not.toBe(first.token);
    expect(second.user.sessionId).not.toBe(first.user.sessionId);
    expect(await ctx.db.select().from(session)).toHaveLength(2);
    const [success] = await audit(ctx, 'auth.login.success');
    expect(success?.actorAccountId).toBe(acc.id);
    expect(success?.detail).toMatchObject({ method: 'external' });
    // The verifier got an opaque secret, never a plain string.
    expect(ctx.verifier.calls.every((call) => call.passwordWasSecret)).toBe(true);
    expect(JSON.stringify(ctx.verifier.lastPasswordObject)).not.toContain(EXT_PASSWORD);
  });

  it('answers a wrong password with the uniform invalid_credentials and opens no session', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });
    const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: 'nope-nope-nope' }, META));
    expect(err.code).toBe('invalid_credentials');
    expect(err.status).toBe(401);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
    const [row] = await audit(ctx, 'auth.login.failure');
    expect(row?.detail).toMatchObject({ reason: 'external_invalid_credentials' });
  });

  it('separates authentication from authorization: wrong password is 401, a valid Sankhya login without Force access is 403 access_not_configured', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'a@example.test', login: 'A' });
    await provision(ctx, { email: 'b@example.test', login: 'B', active: false });
    const disabled = await provision(ctx, { email: 'c@example.test', login: 'C' });
    await ctx.db.update(account).set({ status: 'disabled' }).where(eq(account.id, disabled.id));
    ctx.verifier.users.set('D', { password: EXT_PASSWORD, identity: { externalUserId: 'ext-D', displayName: 'D', sellerCode: null, active: true } });

    const errors = await Promise.all([
      failure(ctx.service.loginExternal({ login: 'A', password: 'wrong-wrong' }, { ...META, ip: '10.0.0.1' })),
      failure(ctx.service.loginExternal({ login: 'B', password: EXT_PASSWORD }, { ...META, ip: '10.0.0.2' })),
      failure(ctx.service.loginExternal({ login: 'C', password: EXT_PASSWORD }, { ...META, ip: '10.0.0.3' })),
      failure(ctx.service.loginExternal({ login: 'D', password: EXT_PASSWORD }, { ...META, ip: '10.0.0.4' })),
    ]);
    expect(errors[0]).toMatchObject({ code: 'invalid_credentials', status: 401 });
    // Authenticated but without proven Force access (inactive, disabled, no account): one uniform 403, no session.
    expect(new Set(errors.slice(1).map((e) => `${e.code}|${e.message}|${e.status}`))).toEqual(
      new Set(['access_not_configured|Usuário autenticado, mas o acesso ao Force ainda não está configurado.|403']),
    );
    const reasons = (await audit(ctx, 'auth.login.failure')).map((row) => (row.detail as { reason: string }).reason).sort();
    expect(reasons).toEqual(['external_account_disabled', 'external_inactive', 'external_invalid_credentials', 'external_unmapped']);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
  });

  it('treats a verifier-reported unmapped user as invalid_credentials', async () => {
    const ctx = await setup();
    ctx.verifier.forced = { fail: 'unmapped' };
    const err = await failure(ctx.service.loginExternal({ login: 'X', password: EXT_PASSWORD }, META));
    expect(err.code).toBe('invalid_credentials');
  });

  it.each(['unavailable', 'throw', 'hang'] as const)('fails closed with 503 and no session when the verifier is %s', async (mode) => {
    const ctx = await setup();
    await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });
    // A local hash exists for this account (createTestAccount): it must never be used as a fallback.
    ctx.verifier.forced = mode === 'unavailable' ? { fail: 'unavailable' } : mode;
    const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: 'Sturdy-Test-Passphrase-42' }, META));
    expect(err.code).toBe('service_unavailable');
    expect(err.status).toBe(503);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
    // An outage is not a credential failure: it must not feed the lockout counters.
    const keys = (await ctx.db.select().from(authThrottle)).map((row) => row.key);
    expect(keys.filter((key) => key.startsWith('extlogin:'))).toEqual([]);
  });

  it('maps a verifier rate limit to 429 without counting it as a failed login', async () => {
    const ctx = await setup();
    ctx.verifier.forced = { fail: 'rate_limited' };
    const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
    expect(err.code).toBe('rate_limited');
    expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(await ctx.db.select().from(authThrottle)).toHaveLength(0);
  });

  it('locks before calling the verifier: a locked login does not reach the directory', async () => {
    const ctx = await setup({ maxFailures: 3 });
    await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });
    for (let i = 0; i < 3; i += 1) {
      await failure(ctx.service.loginExternal({ login: 'ANA', password: 'bad-bad-bad' }, META));
    }
    expect(ctx.verifier.calls).toHaveLength(3);

    const blocked = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
    expect(blocked.code).toBe('rate_limited');
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(ctx.verifier.calls).toHaveLength(3); // the correct password never reached the verifier
    expect((await audit(ctx, 'auth.login.blocked')).length).toBeGreaterThanOrEqual(1);

    // The lock expires with the clock.
    ctx.clock.advance(16 * 60_000);
    const ok = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);
    expect(ok.user.sellerCodes).toEqual([103]);
  });

  it('locks per address and on the installation-wide budget before calling the verifier', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'ana@example.test', login: 'ANA' });
    for (let i = 0; i < 20; i += 1) {
      await failure(ctx.service.loginExternal({ login: `ghost${i}`, password: 'bad-bad-bad' }, META));
    }
    const before = ctx.verifier.calls.length;
    const blocked = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
    expect(blocked.code).toBe('rate_limited');
    expect(ctx.verifier.calls).toHaveLength(before);

    const tight = await setup();
    await provision(tight, { email: 'ana@example.test', login: 'ANA' });
    const tightService = new AuthService(
      testAuthConfig({
        externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs: 0 },
        login: { maxConcurrentHashes: 8, globalMaxFailuresPerMinute: 2, blockedAuditWindowMs: 60_000 },
      }),
      new Argon2idPasswordHasher(TEST_HASH_PARAMS),
      new AccountRepository(tight.db),
      new SessionRepository(tight.db),
      new ThrottleRepository(tight.db),
      new AuditService(tight.db, tight.clock.fn),
      tight.clock.fn,
      createLogger({ level: 'info', service: 'api', destination: captureLogs().stream }),
      tight.verifier,
      tight.links,
    );
    for (const ip of ['10.1.0.1', '10.1.0.2']) {
      await failure(tightService.loginExternal({ login: 'zzz', password: 'bad-bad-bad' }, { ...META, ip }));
    }
    const calls = tight.verifier.calls.length;
    const globalBlock = await failure(tightService.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, { ...META, ip: '10.1.0.3' }));
    expect(globalBlock.code).toBe('rate_limited');
    expect(tight.verifier.calls).toHaveLength(calls);
  });

  it.each([
    ['the seller account has no seller link at all', { email: 'nobody@example.test', login: 'NOBODY', role: 'seller', directorySeller: null }, 'no_link'],
    ['the directory reports a seller but the account has no link', { email: 'nolink@example.test', login: 'NOLINK', role: 'seller', directorySeller: 103 }, 'no_link'],
    ['the directory seller code differs from the Force link', { email: 'mis@example.test', login: 'MIS', role: 'seller', sellerCode: 103, directorySeller: 918273 }, 'mismatch'],
  ] as const)('fails closed (403 access_not_configured, no session, audited with the reason) when %s', async (_label, opts, reason) => {
    const ctx = await setup();
    const acc = await provision(ctx, opts);
    const err = await failure(ctx.service.loginExternal({ login: opts.login, password: EXT_PASSWORD }, META));
    expect(err.code).toBe('access_not_configured');
    expect(err.status).toBe(403);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
    const [row] = await audit(ctx, 'auth.login.link_mismatch');
    expect(row?.actorAccountId).toBe(acc.id);
    expect(row?.detail).toMatchObject({ reason });
    // No PII and no seller codes in the audit row, the error or the logs.
    const dump = JSON.stringify({ row, message: err.message, details: err.details, logs: ctx.capture.lines() });
    for (const needle of [opts.email, 'Directory Name', '918273']) expect(dump).not.toContain(needle);
    expect(await audit(ctx, 'auth.login.success')).toHaveLength(0);
  });

  describe('manager and seller (owner 2026-12-02: the seller wins a shared seller code)', () => {
    it('a manager with no seller code logs in with an empty scope', async () => {
      const ctx = await setup();
      const acc = await provision(ctx, { email: 'mgr@example.test', login: 'MGR', role: 'manager', directorySeller: null });
      const result = await ctx.service.loginExternal({ login: 'MGR', password: EXT_PASSWORD }, META);
      expect(result.user).toMatchObject({ accountId: acc.id, role: 'manager', sellerCodes: [] });
      expect(await audit(ctx, 'auth.login.link_mismatch')).toHaveLength(0);
    });

    it('a manager with a seller code of their own (link and directory agree) logs in with that scope; a different directory code still fails closed', async () => {
      const ctx = await setup();
      const acc = await provision(ctx, { email: 'mgr@example.test', login: 'MGR', role: 'manager', sellerCode: 55 });
      const result = await ctx.service.loginExternal({ login: 'MGR', password: EXT_PASSWORD }, META);
      expect(result.user).toMatchObject({ accountId: acc.id, role: 'manager', sellerCodes: [55] });

      const other = await setup();
      await provision(other, { email: 'mgr2@example.test', login: 'MGR2', role: 'manager', sellerCode: 55, directorySeller: 66 });
      const err = await failure(other.service.loginExternal({ login: 'MGR2', password: EXT_PASSWORD }, META));
      expect(err.code).toBe('access_not_configured');
      expect((await audit(other, 'auth.login.link_mismatch'))[0]?.detail).toMatchObject({ reason: 'mismatch' });
    });

    it('a manager that shares the seller code with a real seller logs in without it (empty scope) and never blocks that seller', async () => {
      const ctx = await setup();
      const seller = await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 55 });
      const manager = await provision(ctx, { email: 'mgr@example.test', login: 'MGR', role: 'manager', directorySeller: 55 });
      const m = await ctx.service.loginExternal({ login: 'MGR', password: EXT_PASSWORD }, META);
      expect(m.user).toMatchObject({ accountId: manager.id, role: 'manager', sellerCodes: [] });
      const s = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);
      expect(s.user).toMatchObject({ accountId: seller.id, role: 'seller', sellerCodes: [55] });
      expect(await audit(ctx, 'auth.login.link_mismatch')).toHaveLength(0);
    });

    it('a seller with no link still fails closed even when a manager shares the code', async () => {
      const ctx = await setup();
      await provision(ctx, { email: 'ana@example.test', login: 'ANA', role: 'seller', directorySeller: 55 });
      const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
      expect(err.code).toBe('access_not_configured');
    });
  });

  it('a seller whose directory identity carries sellerCode:null logs in through its account_seller_link alone', async () => {
    const ctx = await setup();
    const acc = await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103, directorySeller: null });
    const result = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);
    expect(result.user).toMatchObject({ accountId: acc.id, role: 'seller', sellerCodes: [103] });
    expect(await audit(ctx, 'auth.login.link_mismatch')).toHaveLength(0);
    expect(await ctx.db.select().from(session)).toHaveLength(1);
  });

  it('the session scope comes only from account_seller_link, never from the directory seller code', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103, directorySeller: 0 });
    const result = await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META);
    expect(result.user.sellerCodes).toEqual([103]);
  });

  it('a linked seller that is inactive or deleted in the mirror fails closed even with sellerCode:null', async () => {
    const ctx = await setup();
    const acc = await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103, directorySeller: null });
    ctx.links.inactiveSellers.add(103);
    const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
    expect(err.code).toBe('access_not_configured');
    expect(err.status).toBe(403);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
    const [row] = await audit(ctx, 'auth.login.failure');
    expect(row?.actorAccountId).toBe(acc.id);
    expect(row?.detail).toMatchObject({ reason: 'external_seller_inactive' });
  });

  it('admin, manager and technical accounts need no seller link and may carry sellerCode:null', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'adm@example.test', login: 'ADM', role: 'admin', directorySeller: null });
    await provision(ctx, { email: 'mgr@example.test', login: 'MGR', role: 'manager', directorySeller: null });
    expect((await ctx.service.loginExternal({ login: 'ADM', password: EXT_PASSWORD }, META)).user.role).toBe('admin');
    expect((await ctx.service.loginExternal({ login: 'MGR', password: EXT_PASSWORD }, META)).user.role).toBe('manager');
  });

  it('under local mode (admin only) refuses a seller uniformly and opens no session, but admits an admin', async () => {
    const ctx = await setup({ allowedRoles: ['admin'] });
    const seller = await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });
    await provision(ctx, { email: 'adm@example.test', login: 'ADM', role: 'admin' });

    const refused = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
    expect(refused.code).toBe('access_not_configured');
    expect(refused.status).toBe(403);
    expect(await ctx.db.select().from(session)).toHaveLength(0);
    const [row] = await audit(ctx, 'auth.login.failure');
    expect(row?.actorAccountId).toBe(seller.id);
    expect(row?.detail).toMatchObject({ reason: 'external_mode_role_not_permitted' });

    const admitted = await ctx.service.loginExternal({ login: 'ADM', password: EXT_PASSWORD }, META);
    expect(admitted.user.role).toBe('admin');
    expect(await ctx.db.select().from(session)).toHaveLength(1);
  });

  it('counts a link mismatch like a failed login (403 for the denied access, then the login locks)', async () => {
    const ctx = await setup({ maxFailures: 2 });
    await provision(ctx, { email: 'mis@example.test', login: 'MIS', role: 'seller', sellerCode: 103, directorySeller: 918273 });
    const wrong = await failure(ctx.service.loginExternal({ login: 'MIS', password: 'bad-bad-bad' }, META));
    const mismatch = await failure(ctx.service.loginExternal({ login: 'MIS', password: EXT_PASSWORD }, META));
    expect(wrong).toMatchObject({ code: 'invalid_credentials', status: 401 });
    expect(mismatch).toMatchObject({ code: 'access_not_configured', status: 403 });
    const keys = (await ctx.db.select().from(authThrottle)).map((row) => row.key);
    expect(keys.filter((key) => key.startsWith('extlogin:')).length).toBeGreaterThanOrEqual(1);
    // Two failures reached the per-login limit: the next attempt is refused before the directory.
    const calls = ctx.verifier.calls.length;
    expect((await failure(ctx.service.loginExternal({ login: 'MIS', password: EXT_PASSWORD }, META))).code).toBe('rate_limited');
    expect(ctx.verifier.calls).toHaveLength(calls);
  });

  it('pads a link mismatch to minFailureMs like any other credential failure', async () => {
    const ctx = await setup();
    const config = testAuthConfig({ externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs: 150 } });
    const service = new AuthService(
      config,
      new Argon2idPasswordHasher(config.passwordHash),
      new AccountRepository(ctx.db),
      new SessionRepository(ctx.db),
      new ThrottleRepository(ctx.db),
      new AuditService(ctx.db, ctx.clock.fn),
      ctx.clock.fn,
      createLogger({ level: 'info', service: 'api', destination: captureLogs().stream }),
      ctx.verifier,
      ctx.links,
    );
    await provision(ctx, { email: 'mis@example.test', login: 'MIS', role: 'seller', sellerCode: 103, directorySeller: 918273 });
    const started = Date.now();
    expect((await failure(service.loginExternal({ login: 'MIS', password: EXT_PASSWORD }, META))).code).toBe('access_not_configured');
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });

  describe('when the audit store fails during a refused login', () => {
    class ThrowingAudit extends AuditService {
      attempts = 0;
      override async record(): Promise<never> {
        this.attempts += 1;
        throw new Error('audit store down: connection to 10.9.9.9 refused for ana@example.test');
      }
    }
    function withBrokenAudit(ctx: Ctx, minFailureMs = 0) {
      const config = testAuthConfig({ externalLogin: { enabled: true, verifyTimeoutMs: 200, minFailureMs } });
      const brokenAudit = new ThrowingAudit(ctx.db, ctx.clock.fn);
      const capture = captureLogs();
      const service = new AuthService(
        config,
        new Argon2idPasswordHasher(config.passwordHash),
        new AccountRepository(ctx.db),
        new SessionRepository(ctx.db),
        new ThrottleRepository(ctx.db),
        brokenAudit,
        ctx.clock.fn,
        createLogger({ level: 'debug', service: 'api', destination: capture.stream }),
        ctx.verifier,
        ctx.links,
      );
      return { service, brokenAudit, capture };
    }

    it.each([
      ['wrong password', { email: 'a@example.test', login: 'A', sellerCode: 103 }, 'bad-bad-bad'],
      ['unmapped directory user', { email: 'b@example.test', login: 'B', sellerCode: 103 }, 'UNMAPPED'],
      ['inactive directory user', { email: 'c@example.test', login: 'C', sellerCode: 103, active: false }, EXT_PASSWORD],
      ['disabled account', { email: 'd@example.test', login: 'D', sellerCode: 103 }, 'DISABLED'],
      ['link mismatch', { email: 'e@example.test', login: 'E', role: 'seller', sellerCode: 103, directorySeller: 918273 }, EXT_PASSWORD],
    ] as const)('still answers 401 (wrong password) or 403 (no Force access) and counts the failure: %s', async (label, opts, password) => {
      const ctx = await setup();
      const acc = await provision(ctx, opts);
      if (password === 'UNMAPPED') ctx.links.links.clear();
      if (password === 'DISABLED') await ctx.db.update(account).set({ status: 'disabled' }).where(eq(account.id, acc.id));
      const { service, brokenAudit, capture } = withBrokenAudit(ctx);
      const real = password === 'UNMAPPED' || password === 'DISABLED' ? EXT_PASSWORD : password;

      const err = await failure(service.loginExternal({ login: opts.login, password: real }, META));
      expect({ code: err.code, status: err.status }).toEqual(
        label === 'wrong password' ? { code: 'invalid_credentials', status: 401 } : { code: 'access_not_configured', status: 403 },
      );
      expect(brokenAudit.attempts).toBeGreaterThanOrEqual(1);
      expect(await ctx.db.select().from(session)).toHaveLength(0);
      // The throttle still moved (fail closed): per-login counter exists.
      const keys = (await ctx.db.select().from(authThrottle)).map((row) => row.key);
      expect(keys.filter((key) => key.startsWith('extlogin:')).length, label).toBeGreaterThanOrEqual(1);
      // Logged internally by class only: no login, e-mail, address or driver message.
      const logs = JSON.stringify(capture.lines());
      expect(logs).toContain('could not record');
      for (const needle of [opts.email, 'ana@', '10.9.9.9', 'connection to', opts.login === 'A' ? 'ext-A' : 'ext-' + opts.login]) {
        expect(logs).not.toContain(needle);
      }
    });

    it('keeps the lockout counting: the login still locks after maxFailures', async () => {
      const ctx = await setup();
      await provision(ctx, { email: 'mis@example.test', login: 'MIS', role: 'seller', sellerCode: 103, directorySeller: 918273 });
      const { service } = withBrokenAudit(ctx);
      const codes: string[] = [];
      for (let i = 0; i < 8; i += 1) {
        codes.push((await failure(service.loginExternal({ login: 'MIS', password: EXT_PASSWORD }, META))).code);
      }
      expect(codes[0]).toBe('access_not_configured');
      expect(codes).toContain('rate_limited');
    });

    it('keeps the minFailureMs padding', async () => {
      const ctx = await setup();
      await provision(ctx, { email: 'mis@example.test', login: 'MIS', role: 'seller', sellerCode: 103, directorySeller: 918273 });
      const { service } = withBrokenAudit(ctx, 150);
      const started = Date.now();
      expect((await failure(service.loginExternal({ login: 'MIS', password: EXT_PASSWORD }, META))).code).toBe('access_not_configured');
      expect(Date.now() - started).toBeGreaterThanOrEqual(140);
    });
  });

  it('admin and manager without a directory seller code log in without any seller link', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'mgr@example.test', login: 'MGR', role: 'manager', directorySeller: null });
    await provision(ctx, { email: 'adm@example.test', login: 'ADM', role: 'admin', directorySeller: 0 });
    for (const login of ['MGR', 'ADM']) {
      const { user } = await ctx.service.loginExternal({ login, password: EXT_PASSWORD }, META);
      expect(user.sellerCodes).toEqual([]);
    }
  });

  it('a seller whose link equals the directory code logs in with that scope only (never from the directory)', async () => {
    const ctx = await setup();
    await provision(ctx, { email: 'ok@example.test', login: 'OK', role: 'seller', sellerCode: 103, directorySeller: 103 });
    const { user } = await ctx.service.loginExternal({ login: 'OK', password: EXT_PASSWORD }, META);
    expect(user.sellerCodes).toEqual([103]);
    const identityStrategy = { ...DEMO_CONFIGURATION, customers: { ...DEMO_CONFIGURATION.customers, portfolioOwnership: { strategy: 'customer_seller_field' as const } } };
    const outcome = resolveCustomerScopeOutcome(toScopeActor(user), identityStrategy);
    expect(outcome).toEqual({ ok: true, scope: { kind: 'sellers', sellerCodes: [103] } });
  });

  it('never creates an account from an external identity', async () => {
    const ctx = await setup();
    ctx.verifier.users.set('NEW', { password: EXT_PASSWORD, identity: { externalUserId: 'ext-NEW', displayName: 'N', sellerCode: 5, active: true } });
    await failure(ctx.service.loginExternal({ login: 'NEW', password: EXT_PASSWORD }, META));
    expect(withoutMirror(await ctx.db.select().from(account))).toHaveLength(0);
  });

  it('is refused (503, verifier untouched) when not enabled or not wired', async () => {
    for (const options of [{ enabled: false }, { wire: false }]) {
      const ctx = await setup(options);
      await provision(ctx, { email: 'ana@example.test', login: 'ANA' }).catch(() => undefined);
      const err = await failure(ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META));
      expect(err.code).toBe('service_unavailable');
      expect(ctx.verifier.calls).toHaveLength(0);
      expect(await ctx.db.select().from(session)).toHaveLength(0);
    }
  });

  it('rejects empty or oversized input without calling the verifier', async () => {
    const ctx = await setup();
    for (const input of [
      { login: '', password: EXT_PASSWORD },
      { login: 'ANA', password: '' },
      { login: 'x'.repeat(300), password: EXT_PASSWORD },
    ]) {
      expect((await failure(ctx.service.loginExternal(input, META))).code).toBe('validation_failed');
    }
    expect(ctx.verifier.calls).toHaveLength(0);
  });

  it('keeps the password out of logs, audit rows, throttle keys, sessions and error text', async () => {
    const ctx = await setup({ maxFailures: 2 });
    const secret = 'Zq9-Unique-Password-Marker-7731';
    await provision(ctx, { email: 'ana@example.test', login: 'ANA', sellerCode: 103 });
    const errors: AppError[] = [];
    for (const mode of [null, 'unavailable', 'throw'] as const) {
      ctx.verifier.forced = mode === null ? null : mode === 'unavailable' ? { fail: 'unavailable' } : 'throw';
      errors.push(await failure(ctx.service.loginExternal({ login: 'ANA', password: secret }, META)));
    }
    ctx.verifier.forced = null;
    await ctx.service.loginExternal({ login: 'ANA', password: EXT_PASSWORD }, META).catch(() => undefined);
    // Also the case where a caller logs the credentials object itself: redaction by key and the secret wrapper.
    const logger = createLogger({ level: 'info', service: 'api', destination: ctx.capture.stream });
    logger.info({ credentials: { login: 'ANA', password: secret }, body: { password: secret } }, 'probe');

    const dump = JSON.stringify({
      logs: ctx.capture.lines(),
      audit: await ctx.db.select().from(auditLog),
      throttle: await ctx.db.select().from(authThrottle),
      sessions: await ctx.db.select().from(session),
      errors: errors.map((e) => ({ m: e.message, d: e.details, c: String(e.cause) })),
    });
    for (const value of [secret, EXT_PASSWORD]) expect(dump).not.toContain(value);
    // The login text is stored only hashed (key) / fingerprinted (audit).
    expect(JSON.stringify(await ctx.db.select().from(authThrottle))).not.toContain('ANA');
  });
});
