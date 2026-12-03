import { Secret } from '@salesforce/sankhya';
import { describe, expect, it } from 'vitest';
import { parseApiEnv } from '../../src/config/api-env.js';
import { authConfigFromEnv } from '../../src/iam/auth-config.js';
import { EnvValidationError, isLoopbackDatabaseUrl, withoutEmptyValues } from '../../src/config/env.js';
import { parseSeedEnv } from '../../src/config/seed-env.js';
import { loadWorkerConfig } from '../../src/config/worker-env.js';

const DATABASE_URL = 'postgres://user:hunter2-not-a-real-password@127.0.0.1:5432/db';
/** The minimum a development API needs: NODE_ENV has no default and dev auth needs the opt-in. */
const DEV = { DATABASE_URL, NODE_ENV: 'development', ALLOW_DEV_AUTH: '1' } as const;

function problemsOf(action: () => unknown): readonly string[] {
  try {
    action();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.problems;
    throw error;
  }
  throw new Error('expected an EnvValidationError');
}

describe('API dataset identity environment', () => {
  it('is null when neither variable is set (empty counts as unset)', () => {
    expect(parseApiEnv({ ...DEV }).dataset).toBeNull();
    expect(parseApiEnv({ ...DEV, SF_ERP_ENVIRONMENT: '', SF_DATASET_ID: '  ' }).dataset).toBeNull();
  });

  it('exposes the identity when both are valid', () => {
    expect(parseApiEnv({ ...DEV, SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'plac-sandbox-real-1' }).dataset).toEqual({
      environment: 'sandbox',
      datasetId: 'plac-sandbox-real-1',
    });
  });

  it('fails with an actionable message when only one is set', () => {
    expect(problemsOf(() => parseApiEnv({ ...DEV, SF_ERP_ENVIRONMENT: 'sandbox' }))).toEqual([
      expect.stringMatching(/^SF_DATASET_ID: .*SF_ERP_ENVIRONMENT/),
    ]);
    expect(problemsOf(() => parseApiEnv({ ...DEV, SF_DATASET_ID: 'plac-sandbox-real-1' }))).toEqual([
      expect.stringMatching(/^SF_ERP_ENVIRONMENT: .*SF_DATASET_ID/),
    ]);
  });

  it.each([
    ['SF_ERP_ENVIRONMENT', 'Sandbox'],
    ['SF_ERP_ENVIRONMENT', 'x'.repeat(33)],
    ['SF_ERP_ENVIRONMENT', 'sand box'],
    ['SF_ERP_ENVIRONMENT', 'staging'],
    ['SF_ERP_ENVIRONMENT', 'dev'],
    ['SF_DATASET_ID', 'ab'],
    ['SF_DATASET_ID', 'UPPER-case'],
    ['SF_DATASET_ID', 'x'.repeat(65)],
  ])('rejects a bad slug in %s (%s)', (key, value) => {
    const valid = { SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'plac-sandbox-real-1' };
    expect(problemsOf(() => parseApiEnv({ ...DEV, ...valid, [key]: value }))).toEqual([expect.stringMatching(new RegExp(`^${key}: `))]);
  });
});

describe('SF_ERP_ENVIRONMENT uses the Sankhya vocabulary (D-X)', () => {
  it.each(['sandbox', 'production'])('accepts %s', (value) => {
    expect(parseApiEnv({ ...DEV, SF_ERP_ENVIRONMENT: value, SF_DATASET_ID: 'plac-sandbox-real-1' }).dataset?.environment).toBe(value);
  });

  it('refuses staging, naming the variable and never echoing the value', () => {
    const problems = problemsOf(() => parseApiEnv({ ...DEV, SF_ERP_ENVIRONMENT: 'staging', SF_DATASET_ID: 'plac-sandbox-real-1' }));
    expect(problems).toEqual([expect.stringMatching(/^SF_ERP_ENVIRONMENT: /)]);
    expect(problems.join()).not.toContain('staging');
  });
});

describe('API environment', () => {
  it('applies defaults and wraps the connection string in a Secret', () => {
    const env = parseApiEnv({ ...DEV });
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      API_HOST: '127.0.0.1',
      API_PORT: 3000,
      DB_POOL_MAX: 10,
      AUTH_MODE: 'dev',
      TRUST_PROXY: false,
      SESSION_IDLE_TIMEOUT_MINUTES: 720,
      SESSION_ABSOLUTE_TIMEOUT_HOURS: 168,
      PASSWORD_HASH_MEMORY_KIB: 19_456,
      PASSWORD_HASH_TIME_COST: 2,
      PASSWORD_HASH_PARALLELISM: 1,
    });
    expect(env.allowedOrigins).toContain('http://localhost:5173');
    expect(env.DATABASE_URL).toBeInstanceOf(Secret);
    expect(JSON.stringify(env)).not.toContain('hunter2');
  });

  it('treats an empty variable as unset', () => {
    expect(parseApiEnv({ ...DEV, API_PORT: '', LOG_LEVEL: '  ' }).API_PORT).toBe(3000);
    expect(withoutEmptyValues({ A: '', B: ' x ', C: undefined })).toEqual({ B: 'x' });
  });

  it('reports every problem at once, by variable name, without echoing values', () => {
    const secretish = 'not-a-url-but-looks-like-hunter2';
    const problems = problemsOf(() =>
      parseApiEnv({ ...DEV, DATABASE_URL: secretish, API_PORT: '99999', LOG_LEVEL: 'shout', DB_POOL_MAX: '0' }),
    );
    expect(problems.map((problem) => problem.split(':')[0]).sort()).toEqual(
      ['API_PORT', 'DATABASE_URL', 'DB_POOL_MAX', 'LOG_LEVEL'],
    );
    expect(problems.join('\n')).not.toContain(secretish);
    expect(problems.join('\n')).not.toContain('99999');
  });

  it('requires DATABASE_URL and NODE_ENV (no default for either)', () => {
    expect(problemsOf(() => parseApiEnv({})).map((problem) => problem.split(':')[0]).sort()).toEqual([
      'DATABASE_URL',
      'NODE_ENV',
    ]);
  });

  it('fails closed when NODE_ENV is missing or unknown: development guards are never assumed', () => {
    expect(problemsOf(() => parseApiEnv({ DATABASE_URL, ALLOW_DEV_AUTH: '1' }))).toEqual([
      expect.stringMatching(/^NODE_ENV: is required/),
    ]);
    expect(problemsOf(() => parseApiEnv({ DATABASE_URL, ALLOW_DEV_AUTH: '1', NODE_ENV: 'prod' }))).toEqual([
      expect.stringMatching(/^NODE_ENV: /),
    ]);
  });

  it('refuses AUTH_MODE=dev in production, even with the opt-in', () => {
    const problems = problemsOf(() => parseApiEnv({ DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', TRUST_PROXY: '1', ALLOW_DEV_AUTH: '1', ALLOWED_ORIGINS: 'https://app.example.com' }));
    expect(problems.filter((problem) => !problem.startsWith('SF_'))).toEqual([expect.stringMatching(/^AUTH_MODE: .*production/)]);
  });

  it('refuses the dev auth mode without the explicit ALLOW_DEV_AUTH=1 opt-in', () => {
    const problems = problemsOf(() => parseApiEnv({ DATABASE_URL, NODE_ENV: 'development' }));
    expect(problems).toEqual([expect.stringMatching(/^ALLOW_DEV_AUTH: /)]);
    expect(problemsOf(() => parseApiEnv({ DATABASE_URL, NODE_ENV: 'test', ALLOW_DEV_AUTH: 'true' }))).toEqual([
      expect.stringMatching(/^ALLOW_DEV_AUTH: /),
    ]);
    expect(parseApiEnv({ DATABASE_URL, NODE_ENV: 'test', ALLOW_DEV_AUTH: '1' }).AUTH_MODE).toBe('dev');
  });

  it('requires ALLOWED_ORIGINS in production and validates the origin format', () => {
    expect(
      problemsOf(() => parseApiEnv({ DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', ALLOW_DEV_AUTH: '1' })).some((problem) =>
        problem.startsWith('ALLOWED_ORIGINS'),
      ),
    ).toBe(true);
    expect(problemsOf(() => parseApiEnv({ ...DEV, ALLOWED_ORIGINS: 'https://app.example.com/path' }))).toEqual([
      expect.stringMatching(/^ALLOWED_ORIGINS: /),
    ]);
    expect(parseApiEnv({ ...DEV, ALLOWED_ORIGINS: 'https://a.example.com, https://b.example.com' }).allowedOrigins).toEqual([
      'https://a.example.com',
      'https://b.example.com',
    ]);
  });

  it('refuses Argon2id parameters below the OWASP floor in production only', () => {
    const production = { DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', ALLOW_DEV_AUTH: '1', ALLOWED_ORIGINS: 'https://app.example.com' };
    const problems = problemsOf(() => parseApiEnv({ ...production, PASSWORD_HASH_MEMORY_KIB: '1024', PASSWORD_HASH_TIME_COST: '1' }));
    expect(problems.filter((problem) => problem.startsWith('PASSWORD_HASH'))).toHaveLength(2);
    expect(parseApiEnv({ ...DEV, PASSWORD_HASH_MEMORY_KIB: '1024', PASSWORD_HASH_TIME_COST: '1' }).PASSWORD_HASH_MEMORY_KIB).toBe(1024);
  });

  it('parses TRUST_PROXY as nothing, a hop count or an address list; never as "trust everything"', () => {
    expect(parseApiEnv({ ...DEV }).TRUST_PROXY).toBe(false);
    expect(parseApiEnv({ ...DEV, TRUST_PROXY: '0' }).TRUST_PROXY).toBe(false);
    expect(parseApiEnv({ ...DEV, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(parseApiEnv({ ...DEV, TRUST_PROXY: '10.0.0.0/8, 127.0.0.1, ::1' }).TRUST_PROXY).toEqual(['10.0.0.0/8', '127.0.0.1', '::1']);
    for (const bad of ['true', 'yes', '*', '10.0.0.1; drop']) {
      expect(problemsOf(() => parseApiEnv({ ...DEV, TRUST_PROXY: bad }))).toEqual([expect.stringMatching(/^TRUST_PROXY: /)]);
    }
  });

  it('never reads SANKHYA_* (a stray credential is ignored, not parsed)', () => {
    const env = parseApiEnv({
      ...DEV,
      SANKHYA_MODE: 'not-even-valid',
      SANKHYA_CLIENT_SECRET: 'stray-credential-value',
    });
    expect(JSON.stringify(env)).not.toContain('stray-credential-value');
    expect(Object.keys(env).some((key) => key.startsWith('SANKHYA'))).toBe(false);
  });
});

describe('loopback database guard (seed and account CLI)', () => {
  it('accepts loopback hosts only', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/db',
      'postgres://u:p@127.0.0.1:55432/db',
      'postgres://u:p@127.10.0.3/db',
      'postgres://u:p@[::1]:5432/db',
    ]) {
      expect(isLoopbackDatabaseUrl(url)).toBe(true);
    }
    for (const url of [
      'postgres://u:p@db.internal.example.com:5432/db',
      'postgres://u:p@10.0.0.5/db',
      'postgres://u:p@127.0.0.1.evil.example.com/db',
      'postgres://u:p@localhost.evil.example.com/db',
      'not a url',
    ]) {
      expect(isLoopbackDatabaseUrl(url)).toBe(false);
    }
  });
});

describe('Worker environment', () => {
  const WORKER = { DATABASE_URL, NODE_ENV: 'development' } as const;

  it('keeps the profile photo write closed by default and refuses to open it outside staging + Sandbox (spike S1.8)', () => {
    expect(loadWorkerConfig({ ...WORKER }).profilePhotoWrite).toEqual({ enabled: false });
    expect(loadWorkerConfig({ ...WORKER, SANKHYA_PROFILE_PHOTO_WRITE_ENABLED: 'false' }).profilePhotoWrite.enabled).toBe(false);
    const refused = problemsOf(() => loadWorkerConfig({ ...WORKER, SANKHYA_PROFILE_PHOTO_WRITE_ENABLED: 'true' })).join('\n');
    expect(refused).toMatch(/SANKHYA_PROFILE_PHOTO_WRITE_ENABLED=true requires an explicit SF_DEPLOY_ENVIRONMENT=staging/);
    expect(refused).toMatch(/SANKHYA_MODE=live/);
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER, SANKHYA_PROFILE_PHOTO_WRITE_ENABLED: 'yes' })).join('\n')).toMatch(/must be 'true' or 'false'/);
  });

  it('defaults to the synthetic fake gateway and never exposes credentials', () => {
    const config = loadWorkerConfig({ ...WORKER });
    expect(config.gatewayDescription.mode).toBe('fake');
    expect(config.env).toMatchObject({
      WORKER_HEALTH_HOST: '127.0.0.1',
      WORKER_HEALTH_PORT: 3001,
      HEARTBEAT_CRON: '* * * * *',
      WORKER_SHUTDOWN_TIMEOUT_MS: 30_000,
    });
    expect(JSON.stringify(config)).not.toContain('hunter2');
  });

  it('requires NODE_ENV (no default)', () => {
    expect(problemsOf(() => loadWorkerConfig({ DATABASE_URL }))).toEqual([expect.stringMatching(/^NODE_ENV: is required/)]);
  });

  it('aggregates server and gateway problems in one error, without values', () => {
    const problems = problemsOf(() =>
      loadWorkerConfig({
        DATABASE_URL: 'nope',
        HEARTBEAT_CRON: 'every minute',
        SANKHYA_MODE: 'live',
        SANKHYA_CLIENT_SECRET: 'leaky-secret-value',
      }),
    );
    const text = problems.join('\n');
    expect(text).toContain('DATABASE_URL');
    expect(text).toContain('HEARTBEAT_CRON');
    expect(text).toMatch(/SANKHYA_/);
    expect(text).not.toContain('leaky-secret-value');
  });

  it('rejects an unknown gateway mode', () => {
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER, SANKHYA_MODE: 'turbo' })).join('\n')).toMatch(/SANKHYA_MODE/);
  });
});

describe('production boot defaults (F7)', () => {
  // Production has no authentication mode yet (only `dev`, refused there), so the parse always fails in
  // production today: the assertions are on the SF_* problems alone.
  const API_PROD = { DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com' } as const;
  const datasetProblems = (env: Record<string, string>) =>
    problemsOf(() => parseApiEnv(env)).filter((problem) => problem.startsWith('SF_'));

  it('API: SF_ERP_ENVIRONMENT and SF_DATASET_ID are required in production', () => {
    const problems = datasetProblems({ ...API_PROD }).join('\n');
    expect(problems).toMatch(/SF_ERP_ENVIRONMENT: is required when NODE_ENV=production/);
    expect(problems).toMatch(/SF_DATASET_ID: is required when NODE_ENV=production/);
    expect(datasetProblems({ ...API_PROD, SF_ERP_ENVIRONMENT: '  ', SF_DATASET_ID: '' })).toHaveLength(2);
  });

  it('API: no dataset problem in production once the identity is declared; still optional elsewhere', () => {
    expect(datasetProblems({ ...API_PROD, SF_ERP_ENVIRONMENT: 'production', SF_DATASET_ID: 'plac-prod-1' })).toEqual([]);
    expect(parseApiEnv({ ...DEV }).dataset).toBeNull();
  });

  const WORKER_PROD = { DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging' } as const;

  it('Worker: SANKHYA_MODE must be explicit in production (no silent fake default)', () => {
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER_PROD })).join('\n')).toMatch(/SANKHYA_MODE: is required when NODE_ENV=production/);
  });

  it('Worker: fake is refused in production unless ALLOW_FAKE_GATEWAY=1', () => {
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER_PROD, SANKHYA_MODE: 'fake' })).join('\n')).toMatch(/ALLOW_FAKE_GATEWAY=1/);
    expect(loadWorkerConfig({ ...WORKER_PROD, SANKHYA_MODE: 'fake', ALLOW_FAKE_GATEWAY: '1' }).gatewayDescription.mode).toBe('fake');
  });

  it('Worker: an empty SANKHYA_MODE counts as unset; development keeps the fake default', () => {
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER_PROD, SANKHYA_MODE: '  ' })).join('\n')).toMatch(/SANKHYA_MODE: is required/);
    expect(loadWorkerConfig({ DATABASE_URL, NODE_ENV: 'development' }).gatewayDescription.mode).toBe('fake');
  });
});

describe('production/staging boot refusals, fail closed (revalidation)', () => {
  const PROD = { DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com' } as const;
  const DATASET = { SF_ERP_ENVIRONMENT: 'production', SF_DATASET_ID: 'plac-prod-1' } as const;

  it('API: there is no way to boot production on dev auth, with or without the opt-in', () => {
    for (const extra of [{}, { ALLOW_DEV_AUTH: '1' }, { AUTH_MODE: 'dev' }, { AUTH_MODE: 'dev', ALLOW_DEV_AUTH: '1' }]) {
      const problems = problemsOf(() => parseApiEnv({ ...PROD, ...DATASET, ...extra }));
      expect(problems.some((problem) => problem.startsWith('AUTH_MODE: the dev mode is refused'))).toBe(true);
    }
  });

  it('API: AUTH_MODE=local boots in production without any dev opt-in, and refuses leftover ALLOW_DEV_AUTH', () => {
    const env = parseApiEnv({ ...PROD, ...DATASET, AUTH_MODE: 'local' });
    expect(env.AUTH_MODE).toBe('local');
    for (const value of ['1', '0', 'true']) {
      const problems = problemsOf(() => parseApiEnv({ ...PROD, ...DATASET, AUTH_MODE: 'local', ALLOW_DEV_AUTH: value }));
      expect(problems).toEqual([expect.stringMatching(/^ALLOW_DEV_AUTH: must not be set when AUTH_MODE=local/)]);
    }
    expect(parseApiEnv({ DATABASE_URL, NODE_ENV: 'development', AUTH_MODE: 'local' }).AUTH_MODE).toBe('local');
  });

  it('API: the auth config of local mode admits only the admin and technical profiles; dev admits every role', () => {
    const local = authConfigFromEnv(parseApiEnv({ ...PROD, ...DATASET, AUTH_MODE: 'local' }));
    expect(local.authMode).toBe('local');
    expect(local.allowedRoles).toEqual(['admin', 'technical']);
    expect(local.externalLogin).toBeUndefined();
    const dev = authConfigFromEnv(parseApiEnv({ DATABASE_URL, NODE_ENV: 'development', ALLOW_DEV_AUTH: '1' }));
    expect(dev.authMode).toBe('dev');
    expect(dev.allowedRoles).toBeUndefined();
  });

  it('API: an unknown auth mode (e.g. a bypass) is refused, never defaulted open', () => {
    for (const mode of ['none', 'off', 'DEV', 'LOCAL', 'standard', 'EXTERNAL', 'disabled']) {
      expect(problemsOf(() => parseApiEnv({ ...PROD, ...DATASET, AUTH_MODE: mode })).some((problem) => problem.startsWith('AUTH_MODE:'))).toBe(true);
    }
  });

  it('API: the dataset identity is required in production even when everything else is valid', () => {
    for (const partial of [{}, { SF_ERP_ENVIRONMENT: 'production' }, { SF_DATASET_ID: 'plac-prod-1' }]) {
      const problems = problemsOf(() => parseApiEnv({ ...PROD, ...partial }));
      expect(problems.some((problem) => problem.startsWith('SF_'))).toBe(true);
    }
  });

  it('Worker: the fake gateway is refused in production whatever the spelling, and only the exact opt-in value lifts it', () => {
    for (const mode of ['fake', 'FAKE', 'Fake']) {
      expect(problemsOf(() => loadWorkerConfig({ DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', SANKHYA_MODE: mode })).join('\n')).toMatch(/fake gateway is refused/);
    }
    for (const optIn of ['true', 'yes', '0', 'TRUE']) {
      expect(
        problemsOf(() => loadWorkerConfig({ DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', SANKHYA_MODE: 'fake', ALLOW_FAKE_GATEWAY: optIn })).join('\n'),
      ).toMatch(/fake gateway is refused/);
    }
  });

  it('Worker: an unknown gateway mode in production is refused, never replaced by the fake', () => {
    expect(() => loadWorkerConfig({ DATABASE_URL, NODE_ENV: 'production', SF_DEPLOY_ENVIRONMENT: 'staging', SANKHYA_MODE: 'sandbox-ish' })).toThrow(EnvValidationError);
  });
});

describe('development seed environment (no seed dependency in production)', () => {
  const SEED_PASSWORD = 'Sturdy-Test-Passphrase-42';
  const base = { DATABASE_URL, SEED_DEV_PASSWORD: SEED_PASSWORD } as const;

  it('refuses NODE_ENV=production, even against a loopback database', () => {
    expect(problemsOf(() => parseSeedEnv({ ...base, NODE_ENV: 'production' })).join('\n')).toMatch(/refuses to run when NODE_ENV=production/);
  });

  it('refuses a missing NODE_ENV (no default) and a non-loopback database', () => {
    expect(problemsOf(() => parseSeedEnv({ ...base })).join('\n')).toMatch(/NODE_ENV/);
    expect(
      problemsOf(() => parseSeedEnv({ ...base, NODE_ENV: 'development', DATABASE_URL: 'postgres://u:p@db.example.com:5432/x' })).join('\n'),
    ).toMatch(/loopback/);
  });

  it('refuses a missing or weak password: there is no default seed password', () => {
    expect(problemsOf(() => parseSeedEnv({ DATABASE_URL, NODE_ENV: 'development' })).join('\n')).toMatch(/SEED_DEV_PASSWORD/);
    expect(problemsOf(() => parseSeedEnv({ ...base, NODE_ENV: 'development', SEED_DEV_PASSWORD: 'short' })).join('\n')).toMatch(/password policy/);
  });

  it('accepts development on a loopback database with a strong password', () => {
    expect(parseSeedEnv({ ...base, NODE_ENV: 'development' }).NODE_ENV).toBe('development');
  });
});

describe('API customer creation switch (D-AR)', () => {
  const STAGING_RUN = { DATABASE_URL, NODE_ENV: 'production', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com', AUTH_MODE: 'local', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' } as const;

  it('is off by default and when empty', () => {
    expect(parseApiEnv({ ...DEV }).ERP_CUSTOMER_ENQUEUE_ENABLED).toBe(false);
    expect(parseApiEnv({ ...DEV, ERP_CUSTOMER_ENQUEUE_ENABLED: '' }).ERP_CUSTOMER_ENQUEUE_ENABLED).toBe(false);
  });

  it('is accepted on staging and in a local development process', () => {
    expect(parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'staging', ERP_CUSTOMER_ENQUEUE_ENABLED: 'true' }).ERP_CUSTOMER_ENQUEUE_ENABLED).toBe(true);
    expect(parseApiEnv({ ...DEV, ERP_CUSTOMER_ENQUEUE_ENABLED: 'true' }).ERP_CUSTOMER_ENQUEUE_ENABLED).toBe(true);
  });

  it('is refused in production, whatever NODE_ENV says', () => {
    expect(problemsOf(() => parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', ERP_CUSTOMER_ENQUEUE_ENABLED: 'true' }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ERP_CUSTOMER_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging/)]),
    );
  });
});

describe('API customer edit switch (D-AP)', () => {
  const STAGING_RUN = { DATABASE_URL, NODE_ENV: 'production', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com', AUTH_MODE: 'local', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' } as const;

  it('is off by default and when empty', () => {
    expect(parseApiEnv({ ...DEV }).ERP_CUSTOMER_EDIT_ENABLED).toBe(false);
    expect(parseApiEnv({ ...DEV, ERP_CUSTOMER_EDIT_ENABLED: '' }).ERP_CUSTOMER_EDIT_ENABLED).toBe(false);
  });

  it('needs the customer creation switch open too', () => {
    expect(problemsOf(() => parseApiEnv({ ...DEV, ERP_CUSTOMER_EDIT_ENABLED: 'true' }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ERP_CUSTOMER_EDIT_ENABLED:/)]),
    );
    expect(parseApiEnv({ ...DEV, ERP_CUSTOMER_ENQUEUE_ENABLED: 'true', ERP_CUSTOMER_EDIT_ENABLED: 'true' }).ERP_CUSTOMER_EDIT_ENABLED).toBe(true);
  });

  it('is refused in production, whatever NODE_ENV says', () => {
    expect(
      problemsOf(() => parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', ERP_CUSTOMER_ENQUEUE_ENABLED: 'true', ERP_CUSTOMER_EDIT_ENABLED: 'true' })),
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^ERP_CUSTOMER_EDIT_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging/)]));
  });
});

describe('API profile photo ERP switch (spike S1.8)', () => {
  const STAGING_RUN = { DATABASE_URL, NODE_ENV: 'production', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com', AUTH_MODE: 'local', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' } as const;

  it('is closed by default and when empty', () => {
    expect(parseApiEnv({ ...DEV }).ERP_PROFILE_PHOTO_ENQUEUE_ENABLED).toBe(false);
    expect(parseApiEnv({ ...DEV, ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: '' }).ERP_PROFILE_PHOTO_ENQUEUE_ENABLED).toBe(false);
  });

  it('is accepted on staging only and refused in production', () => {
    expect(parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'staging', ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: 'true' }).ERP_PROFILE_PHOTO_ENQUEUE_ENABLED).toBe(true);
    expect(problemsOf(() => parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: 'true' }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging/)]),
    );
  });
});

describe('API order enqueue switch (SNK-6, SNK-7)', () => {
  it('is off by default and when empty', () => {
    expect(parseApiEnv({ ...DEV }).ERP_ORDER_ENQUEUE_ENABLED).toBe(false);
    expect(parseApiEnv({ ...DEV, ERP_ORDER_ENQUEUE_ENABLED: '' }).ERP_ORDER_ENQUEUE_ENABLED).toBe(false);
  });

  it('is accepted in a local development process with no deployment environment declared', () => {
    expect(parseApiEnv({ ...DEV, ERP_ORDER_ENQUEUE_ENABLED: 'true' }).ERP_ORDER_ENQUEUE_ENABLED).toBe(true);
  });

  describe('gate by deployment environment (I1)', () => {
    const STAGING_RUN = { DATABASE_URL, NODE_ENV: 'production', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://app.example.com', AUTH_MODE: 'local', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' } as const;

    it('is accepted with NODE_ENV=production when SF_DEPLOY_ENVIRONMENT=staging', () => {
      const env = parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'staging', ERP_ORDER_ENQUEUE_ENABLED: 'true' });
      expect(env.ERP_ORDER_ENQUEUE_ENABLED).toBe(true);
    });

    it('is refused in production, whatever NODE_ENV says', () => {
      expect(problemsOf(() => parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', ERP_ORDER_ENQUEUE_ENABLED: 'true' }))).toEqual(
        expect.arrayContaining([expect.stringMatching(/^ERP_ORDER_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging/)]),
      );
      expect(problemsOf(() => parseApiEnv({ ...DEV, SF_DEPLOY_ENVIRONMENT: 'production', ERP_ORDER_ENQUEUE_ENABLED: 'true' }))).toEqual(
        expect.arrayContaining([expect.stringMatching(/^ERP_ORDER_ENQUEUE_ENABLED: is only accepted/)]),
      );
    });

    it('PROD-GL-5: production accepts it only with the marker and a production dataset identity', () => {
      const prod = { ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', SF_ERP_ENVIRONMENT: 'production', SF_DATASET_ID: 'plac-production-1', ERP_ORDER_ENQUEUE_ENABLED: 'true' };
      expect(parseApiEnv({ ...prod, ERP_ORDER_PRODUCTION_AUTHORIZED: 'PROD-GL-5' }).ERP_ORDER_ENQUEUE_ENABLED).toBe(true);
      expect(problemsOf(() => parseApiEnv(prod)).join('\n')).toContain('PROD-GL-5');
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_ORDER_PRODUCTION_AUTHORIZED: 'true' })).join('\n')).toContain('PROD-GL-5');
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_ORDER_PRODUCTION_AUTHORIZED: 'PROD-GL-5', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' })).join('\n')).toContain('PROD-GL-5');
      // the marker never opens customer or photo enqueue in production
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_ORDER_PRODUCTION_AUTHORIZED: 'PROD-GL-5', ERP_CUSTOMER_ENQUEUE_ENABLED: 'true' })).join('\n')).toContain('ERP_CUSTOMER_ENQUEUE_ENABLED');
    });

    it('PROD-GL-7: production accepts customer create and edit only with the marker and a production dataset identity', () => {
      const prod = { ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production', SF_ERP_ENVIRONMENT: 'production', SF_DATASET_ID: 'plac-production-1', ERP_CUSTOMER_ENQUEUE_ENABLED: 'true' };
      const open = parseApiEnv({ ...prod, ERP_CUSTOMER_PRODUCTION_AUTHORIZED: 'PROD-GL-7', ERP_CUSTOMER_EDIT_ENABLED: 'true' });
      expect(open.ERP_CUSTOMER_ENQUEUE_ENABLED).toBe(true);
      expect(open.ERP_CUSTOMER_EDIT_ENABLED).toBe(true);
      expect(problemsOf(() => parseApiEnv(prod)).join('\n')).toContain('PROD-GL-7');
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_CUSTOMER_PRODUCTION_AUTHORIZED: 'PROD-GL-5' })).join('\n')).toContain('PROD-GL-7');
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_CUSTOMER_PRODUCTION_AUTHORIZED: 'PROD-GL-7', SF_ERP_ENVIRONMENT: 'sandbox', SF_DATASET_ID: 'acme-sandbox-1' })).join('\n')).toContain('PROD-GL-7');
      // edit still needs creation open, and the photo enqueue is never opened by this marker
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_CUSTOMER_ENQUEUE_ENABLED: 'false', ERP_CUSTOMER_PRODUCTION_AUTHORIZED: 'PROD-GL-7', ERP_CUSTOMER_EDIT_ENABLED: 'true' })).join('\n')).toContain('ERP_CUSTOMER_EDIT_ENABLED');
      expect(problemsOf(() => parseApiEnv({ ...prod, ERP_CUSTOMER_PRODUCTION_AUTHORIZED: 'PROD-GL-7', ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: 'true' })).join('\n')).toContain('ERP_PROFILE_PHOTO_ENQUEUE_ENABLED');
    });

    it('refuses to boot with NODE_ENV=production and the variable empty or missing', () => {
      for (const patch of [{}, { SF_DEPLOY_ENVIRONMENT: '' }, { SF_DEPLOY_ENVIRONMENT: 'prod-eu' }]) {
        expect(problemsOf(() => parseApiEnv({ ...STAGING_RUN, ...patch })).join('\n')).toContain('SF_DEPLOY_ENVIRONMENT');
      }
    });

    it('stays off in a production deployment by default', () => {
      expect(parseApiEnv({ ...STAGING_RUN, SF_DEPLOY_ENVIRONMENT: 'production' }).ERP_ORDER_ENQUEUE_ENABLED).toBe(false);
    });
  });
});
