import { parseArgs } from 'node:util';
import { createDb } from '@salesforce/db';
import { ACCOUNT_ROLES, type AccountRole } from '@salesforce/domain';
import { z } from 'zod';
import { createOperatorAccountService } from './cli/operator.js';
import { readSecretLine } from './cli/read-secret.js';
import { operatorIdentity } from './cli/operator-identity.js';
import { localPasswordRefusal, sellerPasswordRefusal } from './config/auth-mode-guard.js';
import { passwordHashFields, passwordHashParamsOf, passwordHashProblems } from './config/auth-env.js';
import { externalLoginFields, externalVerifierOf } from './config/external-login-env.js';
import { databaseUrlField, isLoopbackDatabaseUrl, nodeEnvField, parseEnv } from './config/env.js';
import { AccountAlreadyExistsError, AccountNotFoundError, OperationalLocalAccountError, ExternalAccountPasswordError, PasswordPolicyError } from './iam/account.service.js';
import { AuditService } from './iam/audit.service.js';
import { ExternalAccountError, ExternalAccountService } from './iam/external-account.service.js';
import { SankhyaIdentityVerifier } from './iam/sankhya-identity-verifier.js';
import { CredentialSecret } from './iam/external-identity.js';
import { systemClock } from './platform/tokens.js';
import { runMain } from './process.js';

/**
 * Operator account CLI (RF-IAM-1; no user-administration endpoint exists in Phase 0):
 *
 *   pnpm --filter @salesforce/server account create --email a@b.c --name "Nome" --role admin
 *   pnpm --filter @salesforce/server account set-password --email a@b.c
 *   pnpm --filter @salesforce/server account unlock --email a@b.c
 *   pnpm --filter @salesforce/server account disable --email a@b.c          (also: enable, revoke-sessions)
 *   pnpm --filter @salesforce/server account create-external --email sup --name "Nome" --role seller --seller-code 103
 *
 * `create-external` creates a Force account linked to a Sankhya user (PRE_LINKED). The Sankhya password is read from the
 * terminal without echo (or the first line of stdin with `--password-stdin`), checked through the internal verifier
 * (VERIFIER_URL + VERIFIER_SHARED_SECRET[_FILE]; the CLI never talks to Sankhya), and the directory identity it returns is
 * stored without ever being printed. Output is a single success line.
 *
 * The password is read from `ACCOUNT_PASSWORD`, or from standard input with `--password-stdin`
 * (first line). It is never a command-line argument (process lists and shell history keep those),
 * never echoed and never audited; the password policy is enforced. Guards: `NODE_ENV` is required
 * (no default); the database must be loopback unless the operator states `ALLOW_REMOTE_DB=1` for a
 * deliberate action on a shared database (first administrator of an installation).
 */
const CliEnvSchema = z.object({
  NODE_ENV: nodeEnvField,
  DATABASE_URL: databaseUrlField,
  ACCOUNT_PASSWORD: z.string().optional(),
  ALLOW_REMOTE_DB: z.string().optional(),
  /** Only read to refuse local operational accounts under AUTH_MODE=external (PB-1). */
  AUTH_MODE: z.string().optional(),
  ...passwordHashFields,
  VERIFIER_URL: externalLoginFields.VERIFIER_URL,
  VERIFIER_SHARED_SECRET: externalLoginFields.VERIFIER_SHARED_SECRET,
  VERIFIER_SHARED_SECRET_FILE: externalLoginFields.VERIFIER_SHARED_SECRET_FILE,
});

async function readFirstStdinLine(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString('utf8');
  const [first = ''] = text.split(/\r?\n/);
  return first;
}

function fail(message: string): never {
  throw new Error(message);
}

runMain('account-cli', async () => {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
      'password-stdin': { type: 'boolean', default: false },
      // create-external only: create the account PENDING, with no password asked; the link completes at the person's first login.
      pending: { type: 'boolean', default: false },
      'seller-code': { type: 'string' },
    },
  });
  const [command] = positionals;
  const sessionCommand = command === 'disable' || command === 'enable' || command === 'revoke-sessions';
  if (command !== 'create' && command !== 'set-password' && command !== 'unlock' && command !== 'create-external' && !sessionCommand) {
    fail('usage: account <create|set-password|unlock|disable|enable|revoke-sessions|create-external> --email <login name> [--name <display name>] [--role admin|manager|seller|technical|operations] [--seller-code <n>] [--password-stdin]');
  }
  // The `--email` flag is the operator-facing name kept for compatibility; the value is the login identifier (user name).
  const loginName = values.email ?? fail('--email is required');
  if (!z.string().trim().min(1).max(254).safeParse(loginName).success) fail('--email must be a non-empty login name of at most 254 characters');

  const env = parseEnv('account-cli', CliEnvSchema, process.env, (parsed) => {
    const problems = passwordHashProblems(parsed);
    if (!isLoopbackDatabaseUrl(parsed.DATABASE_URL.reveal()) && parsed.ALLOW_REMOTE_DB !== '1') {
      problems.push('DATABASE_URL: the host is not loopback; set ALLOW_REMOTE_DB=1 to act deliberately on a shared database.');
    }
    return problems;
  });

  // PB-1: the friendly refusal comes before anything is read or connected (AccountService enforces it again).
  if (command === 'create') {
    const requested = values.role;
    const early = requested === undefined ? null : (sellerPasswordRefusal(requested) ?? localPasswordRefusal(env.AUTH_MODE, requested));
    if (early !== null) fail(early);
  }

  let password = '';
  if (values.pending && command !== 'create-external') fail('--pending applies only to create-external');
  if (command === 'create-external' && !values.pending) {
    password = await readSecretLine('Sankhya password (not shown): ', values['password-stdin']);
    if (password === '') fail('the Sankhya password is required (terminal prompt, or the first line of stdin with --password-stdin)');
  } else if (command !== 'unlock' && command !== 'create-external' && !sessionCommand) {
    password = values['password-stdin'] ? await readFirstStdinLine() : (env.ACCOUNT_PASSWORD ?? '');
    if (password === '') fail('a password is required: set ACCOUNT_PASSWORD or pipe it in with --password-stdin');
  }

  const db = createDb(env.DATABASE_URL.reveal(), { max: 2, applicationName: 'salesforce-account-cli' });
  try {
    const { accounts, repository } = createOperatorAccountService(db, passwordHashParamsOf(env), undefined, operatorIdentity(process.env), env.AUTH_MODE);
    try {
      if (command === 'create-external') {
        const role = values.role ?? fail('--role is required (admin, manager, seller, technical or operations)');
        const name = values.name ?? fail('--name is required');
        const rawSeller = values['seller-code'];
        if (rawSeller !== undefined && !/^[0-9]{1,9}$/.test(rawSeller)) fail('--seller-code must be a positive integer');
        const verifierSettings = externalVerifierOf({
          EXTERNAL_LOGIN_ENABLED: '1',
          VERIFIER_URL: env.VERIFIER_URL,
          VERIFIER_SHARED_SECRET: env.VERIFIER_SHARED_SECRET,
          VERIFIER_SHARED_SECRET_FILE: env.VERIFIER_SHARED_SECRET_FILE,
        }) ?? fail('VERIFIER_URL and VERIFIER_SHARED_SECRET (or _FILE) are required for create-external');
        const external = new ExternalAccountService(
          db.db,
          new SankhyaIdentityVerifier({ url: verifierSettings.url, sharedSecret: new CredentialSecret(verifierSettings.sharedSecret) }),
          new AuditService(db.db, systemClock),
          systemClock,
        ).attributeTo(operatorIdentity(process.env));
        await external.createExternalAccount(
          {
            username: loginName,
            displayName: name,
            role,
            sellerCode: rawSeller === undefined ? undefined : Number(rawSeller),
            ...(values.pending ? {} : { password }),
          },
          AbortSignal.timeout(20_000),
        );
        password = '';
        process.stdout.write(
          values.pending
            ? 'external account created PENDING: the link completes at the first login of that person through the verifier\n'
            : 'external account created/linked successfully\n',
        );
      } else if (command === 'create') {
        const role = values.role ?? fail('--role is required (admin, manager, seller, technical or operations)');
        if (!(ACCOUNT_ROLES as readonly string[]).includes(role)) fail('--role must be admin, manager, seller, technical or operations');
        const refusal = sellerPasswordRefusal(role) ?? localPasswordRefusal(env.AUTH_MODE, role);
        if (refusal !== null) fail(refusal);
        const name = values.name ?? fail('--name is required');
        const id = await accounts.createAccount({ username: loginName, displayName: name, password, role: role as AccountRole });
        process.stdout.write(`account created: ${id} (${role})\n`);
      } else if (command === 'set-password') {
        const found = await repository.findByUsername(loginName);
        if (found === null) throw new AccountNotFoundError();
        const sellerRefusal = sellerPasswordRefusal(found.role);
        if (sellerRefusal !== null) fail(sellerRefusal);
        await accounts.setPassword(found.id, password);
        process.stdout.write('password changed; every session of the account was ended\n');
      } else if (sessionCommand) {
        const found = await repository.findByUsername(loginName);
        if (found === null) throw new AccountNotFoundError();
        if (command === 'revoke-sessions') await accounts.revokeSessions(found.id);
        else await accounts.setStatus(found.id, command === 'enable' ? 'active' : 'disabled');
        process.stdout.write(command === 'enable' ? 'account enabled\n' : command === 'disable' ? 'account disabled; every session of the account was ended\n' : 'every session of the account was ended\n');
      } else {
        const cleared = await accounts.unlock(loginName);
        process.stdout.write(cleared ? 'lockout cleared\n' : 'no lockout was recorded for this address\n');
      }
    } catch (error) {
      if (error instanceof PasswordPolicyError || error instanceof AccountAlreadyExistsError || error instanceof AccountNotFoundError || error instanceof ExternalAccountPasswordError || error instanceof OperationalLocalAccountError || error instanceof ExternalAccountError) {
        // Actionable and secret-free: the policy text names rules, not the password.
        fail(error.message);
      }
      // Driver errors quote the SQL parameters (the Sankhya identity): never let one reach the output here.
      if (command === 'create-external') fail('unexpected failure; the account may not have been created (details are withheld because they could contain the identity)');
      throw error;
    }
  } finally {
    await db.close();
  }
});
