import { PRODUCTION_WRITE_HOSTS, SANDBOX_WRITE_HOSTS, writeHostRefusal } from './host-allowlist.js';

/**
 * The single typed reader of the customer-write switch (D-AR). Only the worker process uses it (STACK-2).
 *
 * `SANKHYA_CUSTOMER_WRITE_ENABLED` (`true`|`false`, default `false`). When `true` it is accepted ONLY with all of:
 *  - `SF_DEPLOY_ENVIRONMENT=staging` (explicit; production or unset is refused, never production);
 *  - `SANKHYA_MODE=live` against `SANKHYA_ENVIRONMENT=sandbox` (explicit);
 *  - `SANKHYA_BASE_URL` exactly one of the Sandbox write hosts fixed in code.
 * PROD-GL-7 (owner decision 2026-12-03): the production installation may also open it, only with ALL of: `SF_DEPLOY_ENVIRONMENT=production`,
 * `SANKHYA_CUSTOMER_WRITE_PROD_AUTH=PROD-GL-7`, `SANKHYA_MODE=live` against `SANKHYA_ENVIRONMENT=production` and a base URL exactly one of the
 * production write hosts fixed in code. Nothing else opens a customer write in production.
 * Any violation becomes a boot problem and the worker refuses to start. While closed nothing else is checked.
 */
export interface CustomerWriteSettings {
  readonly enabled: boolean;
  /**
   * Dedicated origin column of the ERP partner (SNK-5), from `SANKHYA_CUSTOMER_ORIGIN_FIELD`. Required while enabled;
   * never a literal in code and never the Vidya columns.
   */
  readonly originField: string | null;
  /** Default price table of a new customer (`SANKHYA_CUSTOMER_PRICE_TABLE`, a positive integer); `null` = the ERP default applies. */
  readonly priceTableCode: number | null;
}

/** PROD-GL-7 (owner decision 2026-12-03): the literal that authorizes the customer write in the production installation. */
export const PRODUCTION_CUSTOMER_WRITE_AUTHORIZATION = 'PROD-GL-7';

export const CUSTOMER_WRITE_DISABLED: CustomerWriteSettings = Object.freeze({ enabled: false, originField: null, priceTableCode: null });

type Env = Readonly<Record<string, string | undefined>>;

function value(env: Env, name: string): string | undefined {
  const raw = env[name];
  return raw === undefined || raw.trim() === '' ? undefined : raw.trim();
}

export function parseCustomerWriteSettings(env: Env): { settings: CustomerWriteSettings; problems: string[] } {
  const raw = value(env, 'SANKHYA_CUSTOMER_WRITE_ENABLED');
  if (raw === undefined || raw === 'false') return { settings: CUSTOMER_WRITE_DISABLED, problems: [] };
  if (raw !== 'true') {
    return { settings: CUSTOMER_WRITE_DISABLED, problems: ["SANKHYA_CUSTOMER_WRITE_ENABLED must be 'true' or 'false' (default false)."] };
  }

  const problems: string[] = [];
  const deploy = value(env, 'SF_DEPLOY_ENVIRONMENT')?.toLowerCase();
  const production = deploy === 'production';
  if (production) {
    if (value(env, 'SANKHYA_CUSTOMER_WRITE_PROD_AUTH') !== PRODUCTION_CUSTOMER_WRITE_AUTHORIZATION) {
      problems.push('SANKHYA_CUSTOMER_WRITE_ENABLED=true in the production installation requires SANKHYA_CUSTOMER_WRITE_PROD_AUTH=PROD-GL-7 (owner authorization).');
    }
    if (value(env, 'SANKHYA_ENVIRONMENT')?.toLowerCase() !== 'production') {
      problems.push('SANKHYA_CUSTOMER_WRITE_ENABLED=true in the production installation requires SANKHYA_ENVIRONMENT=production (PROD-GL-7).');
    }
    const productionUrl = value(env, 'SANKHYA_BASE_URL');
    if (productionUrl === undefined || writeHostRefusal(productionUrl, PRODUCTION_WRITE_HOSTS) !== null) {
      problems.push(`SANKHYA_CUSTOMER_WRITE_ENABLED=true in the production installation requires SANKHYA_BASE_URL to be exactly one of the production write hosts fixed in code (${PRODUCTION_WRITE_HOSTS.length} allowed, PROD-GL-7).`);
    }
  } else {
    if (deploy !== 'staging') {
      problems.push('SANKHYA_CUSTOMER_WRITE_ENABLED=true requires an explicit SF_DEPLOY_ENVIRONMENT=staging, or production with SANKHYA_CUSTOMER_WRITE_PROD_AUTH=PROD-GL-7; unset is refused.');
    }
    if (value(env, 'SANKHYA_ENVIRONMENT')?.toLowerCase() !== 'sandbox') {
      problems.push("SANKHYA_CUSTOMER_WRITE_ENABLED=true is refused unless SANKHYA_ENVIRONMENT is explicitly 'sandbox' (SNK-3, SNK-6).");
    }
    const baseUrl = value(env, 'SANKHYA_BASE_URL');
    if (baseUrl === undefined || writeHostRefusal(baseUrl) !== null) {
      problems.push(`SANKHYA_CUSTOMER_WRITE_ENABLED=true requires SANKHYA_BASE_URL to be exactly one of the Sandbox write hosts fixed in code (${SANDBOX_WRITE_HOSTS.length} allowed).`);
    }
  }
  if (value(env, 'SANKHYA_MODE')?.toLowerCase() !== 'live') {
    problems.push('SANKHYA_CUSTOMER_WRITE_ENABLED=true requires SANKHYA_MODE=live (the real adapter).');
  }
  const originField = value(env, 'SANKHYA_CUSTOMER_ORIGIN_FIELD');
  if (originField === undefined || !/^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(originField) || /^AD_(VDYORIG|NUVIDYA)$/i.test(originField)) {
    problems.push('SANKHYA_CUSTOMER_ORIGIN_FIELD must name the dedicated partner origin column (letters, digits, underscore) and never a Vidya column (SNK-5).');
  }
  const rawTable = value(env, 'SANKHYA_CUSTOMER_PRICE_TABLE');
  let priceTableCode: number | null = null;
  if (rawTable !== undefined) {
    if (!/^[1-9][0-9]{0,8}$/.test(rawTable)) problems.push('SANKHYA_CUSTOMER_PRICE_TABLE must be a positive integer when set.');
    else priceTableCode = Number(rawTable);
  }
  return {
    settings: { enabled: problems.length === 0, originField: problems.length === 0 ? (originField ?? null) : null, priceTableCode },
    problems,
  };
}

/** Health-page text; carries no host, credential or identifier. */
export function describeCustomerWrite(settings: CustomerWriteSettings, environment: 'sandbox' | 'production' = 'sandbox'): string {
  return settings.enabled ? (environment === 'production' ? 'escrita de cliente: ligada (produção)' : 'escrita de cliente: ligada (Sandbox)') : 'escrita de cliente: desligada';
}
