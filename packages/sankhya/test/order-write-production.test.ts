import { describe, expect, it } from 'vitest';
import { assertProductionWriteHost, productionWriteHosts, writeHostRefusal } from '../src/write/host-allowlist.js';
import { parseOrderWriteSettings } from '../src/write/order-write-config.js';

/** PROD-GL-5 (owner decision 2026-12-02): production order writes open only by the explicit marker, against the fixed production hosts. */
const PRODUCTION_WRITE_HOSTS_FIXTURE = productionWriteHosts({ SANKHYA_PRODUCTION_ACCOUNT_HOST: 'example.sankhyacloud.com.br' });
const PRODUCTION_LIVE = {
  NODE_ENV: 'production',
  SF_DEPLOY_ENVIRONMENT: 'production',
  SANKHYA_MODE: 'live',
  SANKHYA_ENVIRONMENT: 'production',
  SANKHYA_BASE_URL: 'https://api.sankhya.com.br',
  SANKHYA_PRODUCTION_ACCOUNT_HOST: 'example.sankhyacloud.com.br',
  SANKHYA_ORDER_WRITE_ENABLED: 'true',
  SANKHYA_ORDER_WRITE_MODE: 'live',
  SANKHYA_ORDER_WRITE_GATES_CLOSED: '1',
  SANKHYA_ORDER_ORIGIN_FIELD: 'AD_FORCEORIGEM',
  SANKHYA_ORDER_WRITE_REQUEST_BUDGET: '300',
  SANKHYA_ORDER_WRITE_PROD_AUTH: 'PROD-GL-5',
};

describe('production order write (PROD-GL-5)', () => {
  it('is accepted with the marker, the production environment and a production host, with the 300/min budget', () => {
    const { settings, problems } = parseOrderWriteSettings(PRODUCTION_LIVE);
    expect(problems).toEqual([]);
    expect(settings).toEqual({ enabled: true, mode: 'live', originField: 'AD_FORCEORIGEM', requestBudget: 300 });
  });

  it('accepts the production account host too', () => {
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_BASE_URL: 'https://example.sankhyacloud.com.br' }).problems).toEqual([]);
  });

  it.each([
    ['no marker', { SANKHYA_ORDER_WRITE_PROD_AUTH: undefined }],
    ['a different marker', { SANKHYA_ORDER_WRITE_PROD_AUTH: 'true' }],
    ['a lower-case marker', { SANKHYA_ORDER_WRITE_PROD_AUTH: 'prod-gl-5' }],
  ])('is refused with %s', (_label, override) => {
    const { problems } = parseOrderWriteSettings({ ...PRODUCTION_LIVE, ...override });
    expect(problems.join('\n')).toContain('PROD-GL-5');
  });

  it('is refused against the Sandbox environment or a Sandbox host', () => {
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_ENVIRONMENT: 'sandbox' }).problems.join()).toContain('SANKHYA_ENVIRONMENT=production');
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_BASE_URL: 'https://api.sandbox.sankhya.com.br' }).problems.join()).toContain('production write hosts');
  });

  it('is refused without the gates marker, without the origin field and outside live mode of the gateway', () => {
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_ORDER_WRITE_GATES_CLOSED: undefined }).problems.join()).toContain('GATES_CLOSED');
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_ORDER_ORIGIN_FIELD: undefined }).problems.join()).toContain('ORIGIN_FIELD');
    expect(parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_MODE: 'fake' }).problems.join()).toContain('SANKHYA_MODE=live');
  });

  it('the marker never opens staging to a production host, and never opens the Sandbox path to production', () => {
    const staging = { ...PRODUCTION_LIVE, SF_DEPLOY_ENVIRONMENT: 'staging', SANKHYA_ENVIRONMENT: 'sandbox' };
    expect(parseOrderWriteSettings(staging).problems.join()).toContain('Sandbox write host');
  });

  it('switch off stays off with the marker present', () => {
    const { settings, problems } = parseOrderWriteSettings({ ...PRODUCTION_LIVE, SANKHYA_ORDER_WRITE_ENABLED: 'false' });
    expect(problems).toEqual([]);
    expect(settings.mode).toBe('off');
  });
});

describe('production write host allow-list (PROD-GL-5)', () => {
  it('lists exactly the two production hosts and no Sandbox host', () => {
    expect([...productionWriteHosts({ SANKHYA_PRODUCTION_ACCOUNT_HOST: 'example.sankhyacloud.com.br' })].sort()).toEqual(['api.sankhya.com.br', 'example.sankhyacloud.com.br']);
    // A sandbox host, a scheme, a port or a path is never accepted as the production account host (fail closed, SNK-3).
    for (const bad of ['example-teste.sankhyacloud.com.br', 'api.sandbox.sankhya.com.br', 'https://example.sankhyacloud.com.br', 'example.sankhyacloud.com.br:443', 'example.sankhyacloud.com.br/x', 'other.example.com']) {
      expect([...productionWriteHosts({ SANKHYA_PRODUCTION_ACCOUNT_HOST: bad })]).toEqual(['api.sankhya.com.br']);
    }
  });

  it('accepts only https on the exact hostname, no port, no credentials, no look-alike', () => {
    expect(writeHostRefusal('https://api.sankhya.com.br/gateway/v1/x', PRODUCTION_WRITE_HOSTS_FIXTURE)).toBeNull();
    expect(writeHostRefusal('http://api.sankhya.com.br', PRODUCTION_WRITE_HOSTS_FIXTURE)).toBe('not_https');
    expect(writeHostRefusal('https://api.sankhya.com.br:8443', PRODUCTION_WRITE_HOSTS_FIXTURE)).toBe('port_not_allowed');
    expect(writeHostRefusal('https://api.sankhya.com.br.evil.example', PRODUCTION_WRITE_HOSTS_FIXTURE)).toBe('host_not_allowed');
    expect(writeHostRefusal('https://example-teste.sankhyacloud.com.br', PRODUCTION_WRITE_HOSTS_FIXTURE)).toBe('host_not_allowed');
    expect(() => assertProductionWriteHost('https://api.sandbox.sankhya.com.br')).toThrow(/production write host/);
    expect(() => assertProductionWriteHost('https://api.sankhya.com.br')).not.toThrow();
  });
});
