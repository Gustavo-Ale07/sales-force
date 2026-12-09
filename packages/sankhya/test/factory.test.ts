import { describe, expect, it } from 'vitest';
import { FakeGateway, GatewayConfigError, RealSankhyaGateway, createGateway, type GatewayEnvironment } from '../src/index.js';
import { MockSankhya, TEST_CREDENTIALS, TEST_HOST, erpTablesFromDataset } from './support/mock-sankhya.js';
import { getDemoDataset } from '../src/index.js';

const LIVE_ENV: GatewayEnvironment = {
  SANKHYA_MODE: 'live',
  SANKHYA_BASE_URL: `https://${TEST_HOST}`,
  SANKHYA_ALLOWED_HOSTS: TEST_HOST,
  SANKHYA_ENVIRONMENT: 'sandbox',
  SANKHYA_CLIENT_ID: TEST_CREDENTIALS.clientId,
  SANKHYA_CLIENT_SECRET: TEST_CREDENTIALS.clientSecret,
  SANKHYA_X_TOKEN: TEST_CREDENTIALS.xToken,
};

function problemsOf(env: GatewayEnvironment): readonly string[] {
  try {
    createGateway(env, { transport: () => Promise.reject(new Error('never called')) });
  } catch (error) {
    if (error instanceof GatewayConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe('createGateway', () => {
  it('defaults to the fake gateway', () => {
    expect(createGateway({})).toBeInstanceOf(FakeGateway);
    expect(createGateway({ SANKHYA_MODE: 'fake' })).toBeInstanceOf(FakeGateway);
    expect(createGateway({ SANKHYA_MODE: '  ' })).toBeInstanceOf(FakeGateway);
  });

  it('never goes live implicitly, and rejects unknown modes', () => {
    expect(createGateway({ SANKHYA_BASE_URL: `https://${TEST_HOST}`, SANKHYA_CLIENT_ID: 'x' })).toBeInstanceOf(FakeGateway);
    expect(problemsOf({ SANKHYA_MODE: 'prod' })).toEqual(["SANKHYA_MODE must be 'fake' (default) or 'live'."]);
  });

  it('builds the real read-only gateway only with everything explicit', () => {
    const gateway = createGateway(LIVE_ENV, { transport: () => Promise.reject(new Error('never called')) });
    expect(gateway).toBeInstanceOf(RealSankhyaGateway);
    expect(gateway.describe()).toMatchObject({ mode: 'live', environmentKind: 'sandbox', host: TEST_HOST });
  });

  it('lists every missing piece at once, by variable name only', () => {
    const problems = problemsOf({ SANKHYA_MODE: 'live' }).join('\n');
    for (const name of ['SANKHYA_ALLOWED_HOSTS', 'SANKHYA_BASE_URL', 'SANKHYA_ENVIRONMENT', 'SANKHYA_CLIENT_ID', 'SANKHYA_CLIENT_SECRET', 'SANKHYA_X_TOKEN']) {
      expect(problems).toContain(name);
    }
  });

  it('refuses live mode without an allow-list (no default)', () => {
    const { SANKHYA_ALLOWED_HOSTS: _omitted, ...env } = LIVE_ENV;
    void _omitted;
    expect(problemsOf(env).join('\n')).toContain('SANKHYA_ALLOWED_HOSTS');
  });

  it('refuses a base URL whose host is not allow-listed, without echoing it', () => {
    const problems = problemsOf({ ...LIVE_ENV, SANKHYA_BASE_URL: 'https://not-listed.example.test' });
    expect(problems.join('\n')).toContain('not listed in SANKHYA_ALLOWED_HOSTS');
    expect(problems.join('\n')).not.toContain('not-listed');
  });

  it('refuses production, whatever else is set (SNK-3, U-03)', () => {
    const problems = problemsOf({ ...LIVE_ENV, SANKHYA_ENVIRONMENT: 'production' });
    expect(problems.join('\n')).toMatch(/production is refused/);
  });

  it('allows production READ only in the production installation, on the production account host (owner ruling 2026-12-01)', () => {
    const PROD_HOST = 'example.sankhyacloud.com.br';
    const prod = { ...LIVE_ENV, SANKHYA_BASE_URL: `https://${PROD_HOST}`, SANKHYA_ALLOWED_HOSTS: PROD_HOST, SANKHYA_ENVIRONMENT: 'production', SF_DEPLOY_ENVIRONMENT: 'production', SANKHYA_PRODUCTION_ACCOUNT_HOST: PROD_HOST };
    expect(problemsOf(prod)).toEqual([]);
    expect(createGateway(prod, { transport: () => Promise.reject(new Error('never called')) }).describe()).toMatchObject({ environmentKind: 'production', host: PROD_HOST });
    // staging / unset deployment environment: still refused
    expect(problemsOf({ ...prod, SF_DEPLOY_ENVIRONMENT: 'staging' }).join('\n')).toMatch(/production is refused/);
    expect(problemsOf({ ...prod, SF_DEPLOY_ENVIRONMENT: undefined }).join('\n')).toMatch(/production is refused/);
    // fail closed without the account host configuration
    expect(problemsOf({ ...prod, SANKHYA_PRODUCTION_ACCOUNT_HOST: undefined }).join()).toContain('SANKHYA_PRODUCTION_ACCOUNT_HOST');
    // any other host, even allow-listed, is refused
    expect(problemsOf({ ...prod, SANKHYA_BASE_URL: `https://${TEST_HOST}`, SANKHYA_ALLOWED_HOSTS: TEST_HOST }).join('\n')).toContain('SANKHYA_BASE_URL');
    // the production installation never reads the Sandbox
    expect(problemsOf({ ...LIVE_ENV, SF_DEPLOY_ENVIRONMENT: 'production' }).join('\n')).toContain('SANKHYA_ENVIRONMENT');
    // PROD-GL-3: the production API host (OAuth + gateway) is accepted too, and nothing else
    const API_HOST = 'api.sankhya.com.br';
    const prodApi = { ...prod, SANKHYA_BASE_URL: `https://${API_HOST}`, SANKHYA_ALLOWED_HOSTS: API_HOST };
    expect(problemsOf(prodApi)).toEqual([]);
    expect(createGateway(prodApi, { transport: () => Promise.reject(new Error('never called')) }).describe()).toMatchObject({ environmentKind: 'production', host: API_HOST });
    expect(problemsOf({ ...prodApi, SANKHYA_BASE_URL: 'https://api.sandbox.sankhya.com.br', SANKHYA_ALLOWED_HOSTS: 'api.sandbox.sankhya.com.br' }).join('\n')).toContain('SANKHYA_BASE_URL');
    expect(problemsOf({ ...prodApi, SANKHYA_BASE_URL: 'https://api.sankhya.com.br.evil.test', SANKHYA_ALLOWED_HOSTS: 'api.sankhya.com.br.evil.test' }).join('\n')).toContain('SANKHYA_BASE_URL');
    // sandbox and homologation refuse both production hosts
    for (const host of [API_HOST, PROD_HOST]) {
      for (const environment of ['sandbox', 'homologation']) {
        const problems = problemsOf({ ...LIVE_ENV, SANKHYA_PRODUCTION_ACCOUNT_HOST: PROD_HOST, SANKHYA_ENVIRONMENT: environment, SANKHYA_BASE_URL: `https://${host}`, SANKHYA_ALLOWED_HOSTS: host });
        expect(problems.join('\n')).toContain('production Sankhya host is refused');
      }
    }
    // the API host with write switches stays refused in production
    for (const write of ['SANKHYA_ORDER_WRITE_ENABLED', 'SANKHYA_CUSTOMER_WRITE_ENABLED', 'SANKHYA_PROFILE_PHOTO_WRITE_ENABLED']) {
      expect(problemsOf({ ...prodApi, [write]: 'true' }).length).toBeGreaterThan(0);
    }
    // every write switch stays refused in production
    for (const write of ['SANKHYA_ORDER_WRITE_ENABLED', 'SANKHYA_CUSTOMER_WRITE_ENABLED', 'SANKHYA_PROFILE_PHOTO_WRITE_ENABLED']) {
      expect(problemsOf({ ...prod, [write]: 'true' }).length).toBeGreaterThan(0);
    }
  });

  it('never echoes credential values in problems', () => {
    const problems = problemsOf({ ...LIVE_ENV, SANKHYA_ENVIRONMENT: 'nonsense', SANKHYA_PAGE_SIZE: 'abc' }).join('\n');
    for (const secret of Object.values(TEST_CREDENTIALS)) expect(problems).not.toContain(secret);
  });

  it('validates the optional numeric settings', () => {
    const problems = problemsOf({ ...LIVE_ENV, SANKHYA_PAGE_SIZE: '5000', SANKHYA_REQUEST_TIMEOUT_MS: '5', SANKHYA_DB_UTC_OFFSET_MINUTES: 'x' }).join('\n');
    expect(problems).toContain('SANKHYA_PAGE_SIZE');
    expect(problems).toContain('SANKHYA_REQUEST_TIMEOUT_MS');
    expect(problems).toContain('SANKHYA_DB_UTC_OFFSET_MINUTES');
  });

  it('validates SANKHYA_INCLUDE_TIMEOUT_MS (1 s to 10 min) and accepts a valid value', () => {
    expect(problemsOf({ ...LIVE_ENV, SANKHYA_INCLUDE_TIMEOUT_MS: '5' }).join('\n')).toContain('SANKHYA_INCLUDE_TIMEOUT_MS');
    expect(problemsOf({ ...LIVE_ENV, SANKHYA_INCLUDE_TIMEOUT_MS: '999999' }).join('\n')).toContain('SANKHYA_INCLUDE_TIMEOUT_MS');
    expect(problemsOf({ ...LIVE_ENV, SANKHYA_INCLUDE_TIMEOUT_MS: '90000' }).join('\n')).not.toContain('SANKHYA_INCLUDE_TIMEOUT_MS');
  });

  it('requires a validator when SF_CONFIG_FILE is set', () => {
    expect(problemsOf({ ...LIVE_ENV, SF_CONFIG_FILE: '/tmp/config.json' }).join('\n')).toContain('SF_CONFIG_FILE');
  });

  it('reads the configuration through the bootstrap file when SF_CONFIG_FILE is set', async () => {
    const gateway = createGateway(
      { ...LIVE_ENV, SF_CONFIG_FILE: 'config.json' },
      {
        transport: () => Promise.reject(new Error('never called')),
        readConfigurationText: () => Promise.resolve('{"schemaVersion":1}'),
        validateConfiguration: (raw) => ({ ok: true, value: raw as never }),
        now: () => Date.parse('2026-09-18T00:00:00.000Z'),
      },
    );
    expect(gateway.describe().capabilities.reads.configuration).toBe('supported');
    const configuration = await gateway.readConfiguration();
    expect(configuration.source).toMatchObject({ kind: 'bootstrap-file', syncedAt: '2026-09-18T00:00:00.000Z' });
  });

  it('a factory-built live gateway works end to end over an injected transport', async () => {
    const clock = { now: 1_800_000_000_000 };
    const mock = new MockSankhya({ tables: erpTablesFromDataset(getDemoDataset()), clock });
    const gateway = createGateway(LIVE_ENV, { transport: mock.transport, now: () => clock.now });
    const rows: unknown[] = [];
    for await (const batch of gateway.readSellers()) rows.push(...batch);
    expect(rows).toHaveLength(12);
  });
});
