import { describe, expect, it } from 'vitest';
import { PRODUCTION_CUSTOMER_WRITE_AUTHORIZATION, describeCustomerWrite, parseCustomerWriteSettings } from '../src/write/customer-write-config.js';

/** PROD-GL-7 (owner decision 2026-12-03): the customer write opens in production only with the explicit marker, against the fixed production hosts. */
const PRODUCTION_ON = {
  NODE_ENV: 'production',
  SF_DEPLOY_ENVIRONMENT: 'production',
  SANKHYA_MODE: 'live',
  SANKHYA_ENVIRONMENT: 'production',
  SANKHYA_BASE_URL: 'https://example.sankhyacloud.com.br',
  SANKHYA_PRODUCTION_ACCOUNT_HOST: 'example.sankhyacloud.com.br',
  SANKHYA_CUSTOMER_WRITE_ENABLED: 'true',
  SANKHYA_CUSTOMER_WRITE_PROD_AUTH: 'PROD-GL-7',
  SANKHYA_CUSTOMER_ORIGIN_FIELD: 'AD_FORCEORIGEM',
  SANKHYA_CUSTOMER_PRICE_TABLE: '5',
};

describe('production customer write (PROD-GL-7)', () => {
  it('names the authorization literal', () => {
    expect(PRODUCTION_CUSTOMER_WRITE_AUTHORIZATION).toBe('PROD-GL-7');
  });

  it('is accepted with the marker, the production environment, a production host and the origin column', () => {
    expect(parseCustomerWriteSettings(PRODUCTION_ON)).toEqual({ settings: { enabled: true, originField: 'AD_FORCEORIGEM', priceTableCode: 5 }, problems: [] });
    expect(parseCustomerWriteSettings({ ...PRODUCTION_ON, SANKHYA_BASE_URL: 'https://api.sankhya.com.br' }).settings.enabled).toBe(true);
  });

  it.each([
    ['no marker', { SANKHYA_CUSTOMER_WRITE_PROD_AUTH: undefined }],
    ['the order marker', { SANKHYA_CUSTOMER_WRITE_PROD_AUTH: 'PROD-GL-5' }],
    ['a loose "true"', { SANKHYA_CUSTOMER_WRITE_PROD_AUTH: 'true' }],
    ['a Sandbox environment', { SANKHYA_ENVIRONMENT: 'sandbox' }],
    ['a Sandbox host', { SANKHYA_BASE_URL: 'https://api.sandbox.sankhya.com.br' }],
    ['a host off the allowlist', { SANKHYA_BASE_URL: 'https://example.com' }],
    ['no base url', { SANKHYA_BASE_URL: undefined }],
    ['the fake gateway', { SANKHYA_MODE: 'fake' }],
    ['no origin column', { SANKHYA_CUSTOMER_ORIGIN_FIELD: undefined }],
    ['a Vidya origin column', { SANKHYA_CUSTOMER_ORIGIN_FIELD: 'AD_VDYORIG' }],
  ])('refuses at boot: %s', (_name, override) => {
    const r = parseCustomerWriteSettings({ ...PRODUCTION_ON, ...override });
    expect(r.settings.enabled).toBe(false);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('the production marker never opens staging against a production host, nor an unset environment', () => {
    expect(parseCustomerWriteSettings({ ...PRODUCTION_ON, SF_DEPLOY_ENVIRONMENT: 'staging' }).settings.enabled).toBe(false);
    expect(parseCustomerWriteSettings({ ...PRODUCTION_ON, SF_DEPLOY_ENVIRONMENT: undefined }).settings.enabled).toBe(false);
  });

  it('stays closed by default in production and says so', () => {
    expect(parseCustomerWriteSettings({ ...PRODUCTION_ON, SANKHYA_CUSTOMER_WRITE_ENABLED: 'false' }).settings.enabled).toBe(false);
    expect(parseCustomerWriteSettings({ SF_DEPLOY_ENVIRONMENT: 'production', SANKHYA_MODE: 'live' }).problems).toEqual([]);
    expect(describeCustomerWrite({ enabled: true, originField: 'AD_FORCEORIGEM', priceTableCode: 5 }, 'production')).toBe('escrita de cliente: ligada (produção)');
  });
});
