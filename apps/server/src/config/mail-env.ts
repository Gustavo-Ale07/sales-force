import { isValidMailAddress } from '../mail/recipients.js';
import { withoutEmptyValues, type EnvSource } from './env.js';

export type MailSecurity = 'starttls' | 'tls' | 'none';

/** Customer e-mail configuration. Worker only (STACK-2): the SMTP password never reaches the API process. */
export interface MailSettings {
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly security: MailSecurity;
    readonly user: string | null;
    readonly password: string | null;
    /** Client name announced in HELO/EHLO: the host of the public origin (otherwise the library announces a loopback address). */
    readonly name: string;
  };
  /** Display name of the sender and of the company in the messages (installation configuration, never a literal in code). */
  readonly fromName: string;
  readonly fromAddress: string;
  /** Origin of the public pages, no trailing slash (`https://force.example.com`). */
  readonly publicOrigin: string;
  /** Staging safety: every message goes to this one address instead of the customer. `null` = off. */
  readonly redirectAllTo: string | null;
  /**
   * The automatic order e-mails (received, confirmed, invoiced): their own switch, separate from SMTP, OFF unless
   * `MAIL_ORDER_STATUS_ENABLED=true` (owner 2026-12-16). "Enviar para o cliente" does not depend on it.
   */
  readonly orderStatusEnabled: boolean;
}

export interface MailSettingsResult {
  /** `null` = e-mail OFF (no `MAIL_SMTP_HOST`): nothing is sent, queued rows stay pending, no error. */
  readonly settings: MailSettings | null;
  readonly problems: string[];
}

/**
 * Reads the `MAIL_*` variables of the worker. Without `MAIL_SMTP_HOST` the feature is off. With it, the sender, the public origin
 * and the credentials must be complete; in staging (`SF_DEPLOY_ENVIRONMENT=staging`, the same criterion as every other staging gate)
 * `MAIL_REDIRECT_ALL_TO` is mandatory, so a staging test can never reach a real customer.
 */
export function parseMailSettings(source: EnvSource): MailSettingsResult {
  const values = withoutEmptyValues(source);
  const host = values['MAIL_SMTP_HOST'];
  if (host === undefined) return { settings: null, problems: [] };
  const problems: string[] = [];

  const portText = values['MAIL_SMTP_PORT'] ?? '587';
  const port = /^\d{1,5}$/.test(portText) ? Number(portText) : 0;
  if (port < 1 || port > 65535) problems.push('MAIL_SMTP_PORT: must be a port number (1-65535).');

  const securityText = values['MAIL_SMTP_SECURITY'] ?? 'starttls';
  if (securityText !== 'starttls' && securityText !== 'tls' && securityText !== 'none') {
    problems.push("MAIL_SMTP_SECURITY: must be 'starttls', 'tls' or 'none'.");
  }
  const security: MailSecurity = securityText === 'tls' || securityText === 'none' ? securityText : 'starttls';

  const user = values['MAIL_SMTP_USER'] ?? null;
  const password = values['MAIL_SMTP_PASSWORD'] ?? null;
  if (user === null) problems.push('MAIL_SMTP_USER: is required when MAIL_SMTP_HOST is set.');
  if (password === null) problems.push('MAIL_SMTP_PASSWORD: is required when MAIL_SMTP_HOST is set.');

  const fromName = values['MAIL_FROM_NAME'];
  if (fromName === undefined) problems.push('MAIL_FROM_NAME: is required when MAIL_SMTP_HOST is set.');
  const fromAddress = values['MAIL_FROM_ADDRESS']?.toLowerCase();
  if (fromAddress === undefined) problems.push('MAIL_FROM_ADDRESS: is required when MAIL_SMTP_HOST is set.');
  else if (!isValidMailAddress(fromAddress)) problems.push('MAIL_FROM_ADDRESS: must be a plain e-mail address.');

  const originText = values['MAIL_PUBLIC_ORIGIN'];
  let publicOrigin = '';
  if (originText === undefined) {
    problems.push('MAIL_PUBLIC_ORIGIN: is required when MAIL_SMTP_HOST is set (origin of the public tracking page, e.g. https://force.example.com).');
  } else {
    try {
      const url = new URL(originText);
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.pathname.replace(/\/+$/, '') !== '' || url.search !== '' || url.hash !== '') {
        problems.push('MAIL_PUBLIC_ORIGIN: must be an origin only (scheme and host, no path).');
      }
      publicOrigin = url.origin;
    } catch {
      problems.push('MAIL_PUBLIC_ORIGIN: must be an absolute URL (scheme and host).');
    }
  }

  const redirect = values['MAIL_REDIRECT_ALL_TO']?.toLowerCase() ?? null;
  if (redirect !== null && !isValidMailAddress(redirect)) problems.push('MAIL_REDIRECT_ALL_TO: must be a plain e-mail address.');
  const environment = values['SF_DEPLOY_ENVIRONMENT'];
  if (environment !== 'staging' && environment !== 'production' && environment !== 'development') {
    // An unnamed environment could be a staging worker that lost its variable: it would mail real customers.
    problems.push("SF_DEPLOY_ENVIRONMENT: must be 'staging', 'production' or 'development' when MAIL_SMTP_HOST is set.");
  }
  if (redirect === null && environment === 'staging') {
    problems.push('MAIL_REDIRECT_ALL_TO: is required in staging when MAIL_SMTP_HOST is set (a staging message never goes to a real customer).');
  }
  if (security === 'none' && (environment === 'staging' || environment === 'production')) {
    problems.push("MAIL_SMTP_SECURITY: 'none' sends the password and customer data in cleartext and is refused in staging and production.");
  }

  const orderStatus = values['MAIL_ORDER_STATUS_ENABLED'] ?? 'false';
  if (orderStatus !== 'true' && orderStatus !== 'false') problems.push("MAIL_ORDER_STATUS_ENABLED: must be 'true' or 'false'.");

  if (problems.length > 0 || fromName === undefined || fromAddress === undefined) return { settings: null, problems };
  return {
    settings: { smtp: { host, port, security, user, password, name: new URL(publicOrigin).hostname }, fromName, fromAddress, publicOrigin, redirectAllTo: redirect, orderStatusEnabled: orderStatus === 'true' },
    problems,
  };
}
