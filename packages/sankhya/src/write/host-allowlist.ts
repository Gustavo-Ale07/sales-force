import { GatewayConfigError } from '../errors.js';

/**
 * Write host allow-list (SNK-7 S2, SNK-3, SNK-6). Order writes may reach ONLY Sankhya Sandbox hosts: the shared Sandbox API host
 * or an account Sandbox host (`<account>-teste.sankhyacloud.com.br`, Sankhya's convention for non-production accounts). The rule is
 * fixed in code and the installation's own exact allow-list (`SANKHYA_ALLOWED_HOSTS`, required) is applied on top of it, so a copied
 * `.env` can never point a write at a production host. Anything else is refused locally, before any network I/O.
 */
export const SANDBOX_API_HOST = 'api.sandbox.sankhya.com.br';
const SANDBOX_ACCOUNT_HOST_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?-teste\.sankhyacloud\.com\.br$/;

export function isSandboxWriteHost(hostname: string): boolean {
  return hostname === SANDBOX_API_HOST || SANDBOX_ACCOUNT_HOST_PATTERN.test(hostname);
}

export type WriteHostRefusal =
  | 'invalid_url'
  | 'not_https'
  | 'credentials_in_url'
  | 'port_not_allowed'
  | 'host_not_allowed';

/** `hosts` undefined = the Sandbox rule; a list = exact match against it (the production hosts, see `productionWriteHosts`). */
export function writeHostRefusal(rawUrl: string, hosts?: readonly string[]): WriteHostRefusal | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return 'invalid_url';
  }
  if (url.protocol !== 'https:') return 'not_https';
  if (url.username !== '' || url.password !== '') return 'credentials_in_url';
  if (url.port !== '') return 'port_not_allowed';
  // `URL` lower-cases the host and converts IDN to punycode; a trailing dot is kept, so it is rejected
  // by the comparison below (never stripped silently).
  if (hosts === undefined ? !isSandboxWriteHost(url.hostname) : !hosts.includes(url.hostname)) return 'host_not_allowed';
  return null;
}

/**
 * Throws a `GatewayConfigError` (permanent, local, no network) unless the URL is a Sandbox write host.
 * The message never echoes the URL.
 */
export function assertSandboxHost(rawUrl: string): void {
  const refusal = writeHostRefusal(rawUrl);
  if (refusal === null) return;
  throw new GatewayConfigError([
    `Refusing an order write: the target is not an allowed Sandbox write host (${refusal}). Writes are limited to Sankhya Sandbox hosts (SNK-3, SNK-6, SNK-7).`,
  ]);
}

/** The shared production API host (OAuth and `/gateway/v1`). */
export const PRODUCTION_API_HOST = 'api.sankhya.com.br';

/**
 * PROD-GL-5 (owner decision 2026-12-02): the only Sankhya PRODUCTION hosts an order write may reach, and only from the production
 * installation with the explicit authorization marker (see `order-write-config.ts`). The shared API host is fixed in code; the
 * installation's own account host comes from `SANKHYA_PRODUCTION_ACCOUNT_HOST` (no default: unset = only the API host is accepted).
 */
/** A production account host is a bare lower-case `<account>.sankhyacloud.com.br`: never a sandbox (`-teste`) host, a scheme, port or path. */
export function isProductionAccountHost(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.sankhyacloud\.com\.br$/.test(host) && !isSandboxWriteHost(host);
}

export function productionWriteHosts(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  const account = env['SANKHYA_PRODUCTION_ACCOUNT_HOST']?.trim().toLowerCase();
  // A malformed or sandbox value is dropped, never accepted: only the API host stays (fail closed, SNK-3).
  return Object.freeze(account !== undefined && isProductionAccountHost(account) ? [PRODUCTION_API_HOST, account] : [PRODUCTION_API_HOST]);
}

/** Throws a `GatewayConfigError` unless the URL is exactly one of the production write hosts (PROD-GL-5). */
export function assertProductionWriteHost(rawUrl: string, hosts: readonly string[] = [PRODUCTION_API_HOST]): void {
  const refusal = writeHostRefusal(rawUrl, hosts);
  if (refusal === null) return;
  throw new GatewayConfigError([
    `Refusing an order write: the target is not an allowed production write host (${refusal}). Production writes are limited to the Sankhya production hosts of this installation (PROD-GL-5).`,
  ]);
}
