import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { account, accountSellerLink, auditLog, authThrottle, session } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { externalLoginThrottleKey } from '../../src/iam/session-crypto.js';
import { UNUSABLE_PASSWORD_HASH } from '../../src/iam/drizzle-external-account-links.js';
import { TEST_PASSWORD, withoutMirror } from '../helpers/auth.js';
import { login, startAuthApp } from '../helpers/auth-app.js';
import { seedDemoMirror, storeConfiguration } from '../helpers/commercial-fixture.js';
import { createMigratedDatabase, startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

const run = promisify(execFile);
const SERVER_ROOT = new URL('../..', import.meta.url);

/**
 * Runs `src/<script>` as a real child process with an exactly controlled environment (nothing is
 * inherited, so no developer `.env` or CI variable can make a guard look satisfied).
 */
async function runScript(
  script: string,
  env: Record<string, string>,
  args: string[] = [],
  input?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = run(process.execPath, ['--import', 'tsx', `src/${script}`, ...args], {
    cwd: SERVER_ROOT,
    env: { PATH: process.env['PATH'] ?? '', SystemRoot: process.env['SystemRoot'] ?? '', ...env },
    timeout: 60_000,
  });
  if (input !== undefined) child.child.stdin?.end(input);
  try {
    const { stdout, stderr } = await child;
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof failure.code === 'number' ? failure.code : 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

const REMOTE_URL = 'postgres://user:pw@db.internal.example.com:5432/salesforce';
const LOOPBACK_URL = 'postgres://user:pw@127.0.0.1:1/none'; // nothing listens: only a guard failure can be the reason
const FAST_HASH = { PASSWORD_HASH_MEMORY_KIB: '19456' };
const SEED_PASSWORD = 'Seed-Only-Passphrase-93';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
}, 120_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('seed guards (fail closed, before touching the database)', () => {
  it('refuses when NODE_ENV is not set: there is no development default', async () => {
    const result = await runScript('seed.ts', { DATABASE_URL: LOOPBACK_URL, SEED_DEV_PASSWORD: SEED_PASSWORD });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/NODE_ENV/);
  }, 90_000);

  it('refuses NODE_ENV=production', async () => {
    const result = await runScript('seed.ts', { NODE_ENV: 'production', DATABASE_URL: LOOPBACK_URL, SEED_DEV_PASSWORD: SEED_PASSWORD });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/production/);
  }, 90_000);

  it('refuses a database that is not on the loopback interface', async () => {
    const result = await runScript('seed.ts', { NODE_ENV: 'development', DATABASE_URL: REMOTE_URL, SEED_DEV_PASSWORD: SEED_PASSWORD });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/loopback/);
    expect(result.stderr).not.toContain('user:pw'); // the connection string (credentials) is never echoed
  }, 90_000);

  it('refuses without SEED_DEV_PASSWORD: no fallback password exists', async () => {
    const result = await runScript('seed.ts', { NODE_ENV: 'development', DATABASE_URL: LOOPBACK_URL });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/SEED_DEV_PASSWORD/);
  }, 90_000);

  it('refuses a seed password that breaks the password policy, without printing it', async () => {
    const weak = 'weak-seed';
    const result = await runScript('seed.ts', { NODE_ENV: 'development', DATABASE_URL: LOOPBACK_URL, SEED_DEV_PASSWORD: weak });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/SEED_DEV_PASSWORD/);
    expect(result.stderr + result.stdout).not.toContain(weak);
  }, 90_000);
});

describe('account CLI guards', () => {
  const base = { ACCOUNT_PASSWORD: TEST_PASSWORD };
  const create = ['create', '--email', 'a@example.test', '--name', 'A', '--role', 'admin'];

  it('PB-1: refuses a local seller or manager under AUTH_MODE=external before touching the database, but not an admin', async () => {
    const env = { ...base, NODE_ENV: 'development', AUTH_MODE: 'external', DATABASE_URL: LOOPBACK_URL, ...FAST_HASH };
    for (const role of ['seller', 'manager']) {
      const result = await runScript('account-cli.ts', env, ['create', '--email', 'x', '--name', 'X', '--role', role]);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/create-external/);
      expect(result.stderr).not.toContain(TEST_PASSWORD);
    }
    const admin = await runScript('account-cli.ts', env, ['create', '--email', 'x', '--name', 'X', '--role', 'admin']);
    expect(admin.stderr).not.toMatch(/create-external/);
  }, 90_000);

  it('AUTH-9: refuses a local password for a seller in every AUTH_MODE, before touching the database', async () => {
    for (const authMode of [undefined, 'dev', 'local', 'external']) {
      const env = { ...base, NODE_ENV: 'development', DATABASE_URL: LOOPBACK_URL, ...FAST_HASH, ...(authMode === undefined ? {} : { AUTH_MODE: authMode }) };
      const result = await runScript('account-cli.ts', env, ['create', '--email', 'x', '--name', 'X', '--role', 'seller']);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/vendedor|seller/i);
      expect(result.stderr).toMatch(/Sankhya/);
      expect(result.stderr).not.toContain(TEST_PASSWORD);
    }
  }, 120_000);

  it('refuses when NODE_ENV is not set', async () => {
    const result = await runScript('account-cli.ts', { ...base, DATABASE_URL: LOOPBACK_URL }, create);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/NODE_ENV/);
  }, 90_000);

  it('refuses a non-loopback database unless the operator opts in explicitly', async () => {
    const result = await runScript('account-cli.ts', { ...base, NODE_ENV: 'development', DATABASE_URL: REMOTE_URL }, create);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/ALLOW_REMOTE_DB/);
  }, 90_000);

  it('never takes the password from the command line', async () => {
    const result = await runScript(
      'account-cli.ts',
      { NODE_ENV: 'development', DATABASE_URL: LOOPBACK_URL },
      [...create, '--password', TEST_PASSWORD],
    );
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toContain(TEST_PASSWORD);
  }, 90_000);
});

describe('seed and account CLI against a disposable database', () => {
  it('seeds demo accounts with the given password, never printing it, and is idempotent', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, SEED_DEV_PASSWORD: SEED_PASSWORD, ...FAST_HASH };

    const first = await runScript('seed.ts', env);
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout + first.stderr).not.toContain(SEED_PASSWORD);
    expect(first.stdout).toMatch(/demo accounts: 4 created/);

    const second = await runScript('seed.ts', env);
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/demo accounts: 0 created, 4 already present/);

    // The password is the given one, and the account can log in through the real API.
    const rows = withoutMirror(await database.handle.db.select().from(account));
    expect(rows).toHaveLength(4);
    expect(JSON.stringify(rows)).not.toContain(SEED_PASSWORD);
    const admin = rows.find((row) => row.role === 'admin');
    const ctx = await startAuthApp(postgres, opened, { database });
    const response = await login(ctx, admin?.email ?? '', SEED_PASSWORD);
    expect(response.statusCode).toBe(200);
  }, 180_000);

  it('AUTH-9: the seed creates the demo sellers with no usable password, and set-password refuses a seller', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, SEED_DEV_PASSWORD: SEED_PASSWORD, ...FAST_HASH };
    const seeded = await runScript('seed.ts', env);
    expect(seeded.code, seeded.stderr).toBe(0);

    const rows = withoutMirror(await database.handle.db.select().from(account));
    const sellers = rows.filter((row) => row.role === 'seller');
    expect(sellers.length).toBeGreaterThan(0);
    for (const seller of sellers) expect(seller.passwordHash).toBe(UNUSABLE_PASSWORD_HASH);
    for (const other of rows.filter((row) => row.role !== 'seller')) expect(other.passwordHash).not.toBe(UNUSABLE_PASSWORD_HASH);

    const ctx = await startAuthApp(postgres, opened, { database });
    const response = await login(ctx, sellers[0]?.email ?? '', SEED_PASSWORD);
    expect(response.statusCode).toBe(401);

    const change = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: TEST_PASSWORD }, ['set-password', '--email', sellers[0]?.email ?? '']);
    expect(change.code).not.toBe(0);
    expect(change.stderr).toMatch(/Sankhya/);
    expect(change.stderr).not.toContain(TEST_PASSWORD);
    const after = withoutMirror(await database.handle.db.select().from(account));
    expect(after.find((row) => row.id === sellers[0]?.id)?.passwordHash).toBe(UNUSABLE_PASSWORD_HASH);
  }, 180_000);

  it('creates an account from ACCOUNT_PASSWORD or stdin, audits it without the password, and enforces the policy', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, ...FAST_HASH };

    const weak = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: 'short' }, ['create', '--email', 'w@example.test', '--name', 'W', '--role', 'admin']);
    expect(weak.code).not.toBe(0);
    expect(weak.stderr).toMatch(/senha/i);

    const viaEnv = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: TEST_PASSWORD }, ['create', '--email', 'env@example.test', '--name', 'Env', '--role', 'admin']);
    expect(viaEnv.code, viaEnv.stderr).toBe(0);
    expect(viaEnv.stdout + viaEnv.stderr).not.toContain(TEST_PASSWORD);

    const viaStdin = await runScript('account-cli.ts', env, ['create', '--email', 'in@example.test', '--name', 'In', '--role', 'manager', '--password-stdin'], `${TEST_PASSWORD}\n`);
    expect(viaStdin.code, viaStdin.stderr).toBe(0);

    const duplicate = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: TEST_PASSWORD }, ['create', '--email', 'ENV@example.test', '--name', 'Dup', '--role', 'admin']);
    expect(duplicate.code).not.toBe(0);

    const audits = await database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'account.created'));
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain(TEST_PASSWORD);

    const ctx = await startAuthApp(postgres, opened, { database });
    expect((await login(ctx, 'env@example.test', TEST_PASSWORD)).statusCode).toBe(200);
    expect((await login(ctx, 'in@example.test', TEST_PASSWORD)).statusCode).toBe(200);
  }, 240_000);

  it('accepts a login name that is not an e-mail address, and refuses an empty one', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, ACCOUNT_PASSWORD: TEST_PASSWORD, ...FAST_HASH };
    const created = await runScript('account-cli.ts', env, ['create', '--email', 'admin.plac', '--name', 'Admin', '--role', 'admin']);
    expect(created.code, created.stderr).toBe(0);
    const empty = await runScript('account-cli.ts', env, ['create', '--email', '   ', '--name', 'X', '--role', 'admin']);
    expect(empty.code).not.toBe(0);
  });

  it('set-password ends every session of the account; unlock clears a lockout', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, ...FAST_HASH };
    const created = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: TEST_PASSWORD }, ['create', '--email', 'p@example.test', '--name', 'P', '--role', 'admin']);
    expect(created.code, created.stderr).toBe(0);

    const ctx = await startAuthApp(postgres, opened, { database });
    expect((await login(ctx, 'p@example.test', TEST_PASSWORD)).statusCode).toBe(200);

    const next = 'Another-Sturdy-Passphrase-77';
    const changed = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: next }, ['set-password', '--email', 'p@example.test']);
    expect(changed.code, changed.stderr).toBe(0);

    const [row] = await database.handle.db.select().from(account).where(eq(account.email, 'p@example.test'));
    const sessions = await database.handle.db.select().from(session).where(eq(session.accountId, row?.id ?? ''));
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((entry) => entry.revokedAt !== null)).toBe(true);
    expect((await login(ctx, 'p@example.test', TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login(ctx, 'p@example.test', next)).statusCode).toBe(200);

    const unlocked = await runScript('account-cli.ts', env, ['unlock', '--email', 'p@example.test']);
    expect(unlocked.code, unlocked.stderr).toBe(0);
  }, 240_000);

  it('unlock also clears the lockout of a Sankhya login; disable ends the sessions and enable lets the person back', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, ...FAST_HASH };
    const created = await runScript('account-cli.ts', { ...env, ACCOUNT_PASSWORD: TEST_PASSWORD }, ['create', '--email', 'q@example.test', '--name', 'Q', '--role', 'admin']);
    expect(created.code, created.stderr).toBe(0);
    const ctx = await startAuthApp(postgres, opened, { database });
    const sessions = () => database.handle.db.select().from(session);

    const key = externalLoginThrottleKey('q@example.test');
    await database.handle.db.insert(authThrottle).values({ key, failures: 5, windowStartedAt: new Date(), lockedUntil: new Date(Date.now() + 900_000), lockoutCount: 1, updatedAt: new Date() });
    const unlocked = await runScript('account-cli.ts', env, ['unlock', '--email', 'Q@example.test']);
    expect(unlocked.stdout).toContain('lockout cleared');
    expect(await database.handle.db.select().from(authThrottle).where(eq(authThrottle.key, key))).toHaveLength(0);

    expect((await login(ctx, 'q@example.test', TEST_PASSWORD)).statusCode).toBe(200);
    const disabled = await runScript('account-cli.ts', env, ['disable', '--email', 'q@example.test']);
    expect(disabled.code, disabled.stderr).toBe(0);
    expect((await sessions()).every((row) => row.revokedAt !== null)).toBe(true);
    expect((await login(ctx, 'q@example.test', TEST_PASSWORD)).statusCode).toBe(401);

    const enabled = await runScript('account-cli.ts', env, ['enable', '--email', 'q@example.test']);
    expect(enabled.code, enabled.stderr).toBe(0);
    expect((await login(ctx, 'q@example.test', TEST_PASSWORD)).statusCode).toBe(200);
    const ended = await runScript('account-cli.ts', env, ['revoke-sessions', '--email', 'q@example.test']);
    expect(ended.code, ended.stderr).toBe(0);
    expect((await sessions()).every((row) => row.revokedAt !== null)).toBe(true);
  }, 240_000);

  it('attributes every operator action in the audit trail: OPERATOR when set, otherwise the OS user', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, ACCOUNT_PASSWORD: TEST_PASSWORD, ...FAST_HASH };

    const named = await runScript('account-cli.ts', { ...env, OPERATOR: 'maria.ops' }, ['create', '--email', 'a1@example.test', '--name', 'A1', '--role', 'admin']);
    expect(named.code, named.stderr).toBe(0);
    const anonymous = await runScript('account-cli.ts', env, ['create', '--email', 'a2@example.test', '--name', 'A2', '--role', 'admin']);
    expect(anonymous.code, anonymous.stderr).toBe(0);
    const unlock = await runScript('account-cli.ts', { ...env, OPERATOR: 'maria.ops' }, ['unlock', '--email', 'a1@example.test']);
    expect(unlock.code, unlock.stderr).toBe(0);

    const rows = await database.handle.db.select().from(auditLog);
    const operators = (action: string) => rows.filter((row) => row.action === action).map((row) => (row.detail as { operator?: string }).operator);
    const created = operators('account.created');
    expect(created).toContain('maria.ops');
    expect(created.filter((operator) => operator?.startsWith('os:'))).toHaveLength(1);
    expect(operators('auth.unlock')).toEqual(['maria.ops']);
    expect(JSON.stringify(rows)).not.toContain(TEST_PASSWORD);

    const invalid = await runScript('account-cli.ts', { ...env, OPERATOR: 'x'.repeat(200) }, ['unlock', '--email', 'a1@example.test']);
    expect(invalid.code).not.toBe(0);
    expect(invalid.stderr).toMatch(/OPERATOR/);
  }, 240_000);

  it('create-external reads the Sankhya password from stdin, links the identity returned by the verifier and prints only one line', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    await seedDemoMirror(database.handle);
    await storeConfiguration(database.handle);
    const SANKHYA_PW = 'Sankhya-Cli-Passphrase-31';
    const SHARED = 'cli-shared-secret-'.padEnd(40, 'x');
    const seen: string[] = [];
    const stub = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        const parsed = JSON.parse(body) as { login: string; password: string };
        seen.push(req.headers.authorization ?? '');
        if (parsed.password !== SANKHYA_PW) return void res.writeHead(403).end('{}');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, externalUserId: '4711', username: parsed.login, active: true, verifiedAt: '2026-10-07T12:00:00.000Z' }));
      });
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
    opened.push(() => new Promise((resolve) => stub.close(resolve)));
    const port = (stub.address() as { port: number }).port;
    const env = { NODE_ENV: 'development', DATABASE_URL: database.url, VERIFIER_URL: 'http://127.0.0.1:' + port, VERIFIER_SHARED_SECRET: SHARED, ...FAST_HASH };
    const args = ['create-external', '--email', 'sup', '--name', 'Suporte', '--role', 'seller', '--seller-code', '103', '--password-stdin'];

    const wrong = await runScript('account-cli.ts', env, args, 'not-the-sankhya-password\n');
    expect(wrong.code).not.toBe(0);
    expect(withoutMirror(await database.handle.db.select().from(account))).toHaveLength(0);

    const ok = await runScript('account-cli.ts', env, args, SANKHYA_PW + '\n');
    expect(ok.code, ok.stderr).toBe(0);
    expect(ok.stdout.trim()).toBe('external account created/linked successfully');
    const [row] = withoutMirror(await database.handle.db.select().from(account));
    expect(row).toMatchObject({ email: 'sup', role: 'seller', status: 'active', externalUserId: '4711' });
    expect((await database.handle.db.select().from(accountSellerLink)).map((l) => l.sellerCode)).toEqual([103]);
    expect(seen.every((header) => header === 'Bearer ' + SHARED)).toBe(true);
    const everything = ok.stdout + ok.stderr + wrong.stdout + wrong.stderr + JSON.stringify(await database.handle.db.select().from(auditLog));
    for (const secret of [SANKHYA_PW, '4711', SHARED]) expect(everything).not.toContain(secret);

    const again = await runScript('account-cli.ts', env, args, SANKHYA_PW + '\n');
    expect(again.code).not.toBe(0);
    expect(withoutMirror(await database.handle.db.select().from(account))).toHaveLength(1);
  }, 240_000);

  it('records the operator on the seed accounts too', async () => {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    const seeded = await runScript('seed.ts', { NODE_ENV: 'development', DATABASE_URL: database.url, SEED_DEV_PASSWORD: SEED_PASSWORD, OPERATOR: 'seed-runner', ...FAST_HASH });
    expect(seeded.code, seeded.stderr).toBe(0);
    const created = (await database.handle.db.select().from(auditLog)).filter((row) => row.action === 'account.created');
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((row) => (row.detail as { operator?: string }).operator === 'seed-runner')).toBe(true);
  }, 240_000);
});
