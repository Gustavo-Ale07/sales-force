import { z } from 'zod';
import { DATASET_ID_SLUG_PATTERN, ServerCodeApiUrlSchema, type DatasetIdentity } from '@salesforce/contracts';
import { passwordHashFields, passwordHashProblems } from './auth-env.js';
import { RegionalHolidaysEnv } from './holidays-env.js';
import { externalLoginFields, externalLoginProblems, externalVerifierOf, type ExternalVerifierSettings } from './external-login-env.js';
import {
  DEFAULT_PRODUCT_MEDIA_THUMB_MAX_BYTES,
  MIN_PRODUCT_MEDIA_THUMB_MAX_BYTES,
  mediaDirField,
  mediaDirProblems,
  mediaMaxBytesField,
} from './media-env.js';
import {
  EnvValidationError,
  databaseUrlField,
  integerField,
  logLevelField,
  nodeEnvField,
  parseEnv,
  portField,
  trustProxyField,
  type EnvSource,
} from './env.js';

/**
 * API process environment (STACK-2/STACK-3). The API never reads `SANKHYA_*` or any other Sankhya
 * setting: unknown variables are ignored, so a stray credential in the API environment is never
 * even parsed. Everything the API needs to say about the integration comes from the database.
 */
export const ApiEnvSchema = z.object({
  // Required, no default: a missing NODE_ENV must never silently select development guards.
  NODE_ENV: nodeEnvField,
  DATABASE_URL: databaseUrlField,
  LOG_LEVEL: logLevelField,
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: portField(3000),
  DB_POOL_MAX: integerField({ min: 1, max: 100 }, 10),
  /** How long a request waits for a free pooled connection before failing (bounded, never forever). */
  DB_CONNECTION_TIMEOUT_MS: integerField({ min: 100, max: 60_000 }, 5000),
  /** Server-side `statement_timeout` of every pooled connection: a slow query is cancelled by PostgreSQL. */
  DB_STATEMENT_TIMEOUT_MS: integerField({ min: 100, max: 600_000 }, 15_000),
  /** `/ready` results are reused this long (ms; 0 = no cache): the endpoint is public, its cost must be bounded. */
  READINESS_CACHE_TTL_MS: integerField({ min: 0, max: 60_000 }, 3000),
  /**
   * SNK-7: queue a submitted order for the ERP (the worker delivers it). `false` by default and refused in
   * production (SNK-6): ERP order submission stays disabled until its write-safety gates close.
   */
  ERP_ORDER_PRODUCTION_AUTHORIZED: z.string().optional(),
  ERP_ORDER_ENQUEUE_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * D-AR: accept customer creations (`POST /customers`). `false` by default and accepted only on staging: the worker
   * writes to the ERP only when its own `SANKHYA_CUSTOMER_WRITE_ENABLED` is also on (Sandbox only).
   */
  /** PROD-GL-7 (owner decision 2026-12-03): the literal that lets the production installation accept customer create/edit. */
  ERP_CUSTOMER_PRODUCTION_AUTHORIZED: z.string().optional(),
  ERP_CUSTOMER_ENQUEUE_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /** CUST-RT: how long `POST /customers` waits for the worker's delivery result before answering 202 (milliseconds, default 8000). */
  ERP_CUSTOMER_CONFIRM_WAIT_MS: z.coerce.number().int().min(0).max(30_000).default(8_000),
  /**
   * D-AP: open `PATCH /customers/{code}`. `false` by default; staging only; needs customer creation open. Open = the API records the
   * edit (phone, e-mail, notes) as a `customer_update` outbox command; the worker writes it to the ERP only with its own customer-write
   * switch on (`SANKHYA_CUSTOMER_WRITE_ENABLED`: staging + live + allow-listed Sandbox host, SNK-3/SNK-6). Closed = 409 `customer_edit_disabled`,
   * nothing stored. Owner approval of `updatePartner`: 2026-11-25, Sandbox only.
   */
  ERP_CUSTOMER_EDIT_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Spike S1.8: queue the profile photo write to the ERP (`PUT /me/photo`). `false` by default and accepted only on staging; the
   * worker validates the SAME variable (staging + Sandbox only) before it ever calls Sankhya. The API never calls Sankhya.
   */
  ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /** Argon2id hashes running at once (they block the event loop); beyond it a login answers 429. */
  LOGIN_MAX_CONCURRENT_HASHES: integerField({ min: 1, max: 64 }, 4),
  /** Failed password checks per minute the whole installation tolerates, every client together (login DoS budget). */
  LOGIN_GLOBAL_MAX_PER_MINUTE: integerField({ min: 10, max: 100_000 }, 300),

  // Authentication. `dev` needs an explicit opt-in (ALLOW_DEV_AUTH=1) on top of a non-production
  // NODE_ENV (both checked below). `local` is the production-capable mode: Force-local Argon2id login
  // for the admin and technical profiles only (AUTH-5, ROLE-1); no external verifier, no dev shortcut. Unknown values are refused.
  // `external` (PB-1) is the production target: the Sankhya verifier is mandatory for operational users, local Argon2id only for admin/technical.
  AUTH_MODE: z.enum(['dev', 'local', 'external'], { error: "must be 'dev', 'local' or 'external'." }).default('dev'),
  ALLOW_DEV_AUTH: z.string().optional(),
  /** Idle expiry of a session; every request within the window slides it (security model §3.2: 12 h). */
  SESSION_IDLE_TIMEOUT_MINUTES: integerField({ min: 5, max: 10_080 }, 720),
  /** Hard cap on a session's lifetime, however active (documented default: 7 days). */
  SESSION_ABSOLUTE_TIMEOUT_HOURS: integerField({ min: 1, max: 720 }, 168),
  /** Comma-separated origins allowed to send state-changing requests (CSRF Origin check). */
  ALLOWED_ORIGINS: z.string().optional(),
  /** Brand printed on documents the API renders itself (the public PDF of an order). */
  DOCUMENT_BRAND_NAME: z.string().trim().max(60).optional(),
  /** Public origin of this API as clients reach it (e.g. https://api.example.com, no path): goes into the server code as `a`. Unset = rotation answers 503. */
  SF_PUBLIC_API_URL: z.string().trim().optional(),
  ...passwordHashFields,
  ...externalLoginFields,
  /**
   * Management panel: comma-separated account logins (case-insensitive) allowed in. Unset or empty = every manager.
   * A value that names nobody (only separators) is refused, so a typo never opens the panel to every manager.
   */
  MANAGEMENT_PANEL_LOGINS: z
    .string()
    .optional()
    .refine((value) => value === undefined || value.trim() === '' || value.split(',').some((part) => part.trim() !== ''), {
      error: 'must be a comma-separated list of logins, or empty.',
    })
    .transform((value) => {
      const logins = (value ?? '').split(',').map((part) => part.trim().toLowerCase()).filter((part) => part !== '');
      return logins.length === 0 ? null : logins;
    }),

  /** State and city holidays of the installation (see `holidays-env.ts`). Unset = only the national ones. */
  REGIONAL_HOLIDAYS: RegionalHolidaysEnv,

  /** Managers (comma-separated logins) who, besides the administrator, may release the owner view. Unset = administrator only. */
  OWNER_VIEW_GRANTOR_LOGINS: z
    .string()
    .optional()
    .transform((value) => {
      const logins = (value ?? '').split(',').map((part) => part.trim().toLowerCase()).filter((part) => part !== '');
      return logins.length === 0 ? null : logins;
    }),

  /**
   * Logins (comma-separated, case-insensitive) with full access: everything of the manager and of the administrator, on the site
   * and in the app (owner 2026-12-18). Only an administrator or manager account can hold it. Unset = nobody.
   */
  FULL_ACCESS_LOGINS: z
    .string()
    .optional()
    .transform((value) => {
      const logins = (value ?? '').split(',').map((part) => part.trim().toLowerCase()).filter((part) => part !== '');
      return logins.length === 0 ? null : logins;
    }),

  /**
   * Explicit installation dataset identity (DEV-phase working mechanism, not a secret). Both or none
   * (checked below). Never derived from any SANKHYA_* setting: the API does not read those.
   */
  /**
   * Which installation this process belongs to (I1): `staging` | `production`. Required when NODE_ENV=production
   * (checked below; empty = refused). NODE_ENV is the run mode; this is the deployment environment and the only
   * thing the ERP order-submission switch looks at. Distinct from SF_ERP_ENVIRONMENT (the ERP dataset identity).
   */
  SF_DEPLOY_ENVIRONMENT: z
    .enum(['staging', 'production'], { error: "must be 'staging' or 'production'." })
    .optional(),
  // D-X: the ERP environment uses the Sankhya vocabulary. It must equal the worker's SANKHYA_ENVIRONMENT: the delivery
  // refuses (environment_mismatch) every order stamped with another environment.
  SF_ERP_ENVIRONMENT: z.enum(['sandbox', 'production'], { error: "must be 'sandbox' or 'production'." }).optional(),
  SF_DATASET_ID: z
    .string()
    .regex(DATASET_ID_SLUG_PATTERN, { error: 'must be a slug of 3-64 characters: lowercase letters, digits, . - or _, e.g. acme-sandbox-real-1.' })
    .optional(),

  /**
   * Product photos: absolute path of the persistent directory the worker fills (mounted read-only into
   * the API). Unset = no product has an image. The API only reads it; it never calls the ERP.
   */
  /**
   * Profile photos: absolute path of a persistent directory the API WRITES (object store of the account photos; separate
   * from the product media, which is mounted read-only). Unset = photo routes answer 503 and no session carries a photo.
   */
  ACCOUNT_PHOTO_DIR: mediaDirField,
  PRODUCT_MEDIA_DIR: mediaDirField,
  /** Lesson videos of "Aprender": absolute path of a persistent directory the operator fills (mounted read-only). Unset = none served. */
  LEARN_MEDIA_DIR: mediaDirField,
  PRODUCT_MEDIA_MAX_BYTES: mediaMaxBytesField,
  /** Largest generated thumbnail the API reads and serves (the worker bounds its rendition at 256 KiB; keep this >= that). */
  PRODUCT_MEDIA_THUMB_MAX_BYTES: integerField({ min: MIN_PRODUCT_MEDIA_THUMB_MAX_BYTES, max: 5 * 1024 * 1024 }, DEFAULT_PRODUCT_MEDIA_THUMB_MAX_BYTES),

  // HTTP server hardening.
  /**
   * Reverse-proxy hops or proxy CIDRs trusted for X-Forwarded-For (default outside production: none).
   * REQUIRED when NODE_ENV=production (checked below): `0` states "no proxy in front" on purpose.
   */
  TRUST_PROXY: trustProxyField,
  REQUEST_TIMEOUT_MS: integerField({ min: 1000, max: 600_000 }, 30_000),
  KEEP_ALIVE_TIMEOUT_MS: integerField({ min: 1000, max: 600_000 }, 65_000),
  CONNECTION_TIMEOUT_MS: integerField({ min: 1000, max: 3_600_000 }, 120_000),
});

export type ApiEnv = z.output<typeof ApiEnvSchema>;

/** Origins accepted in development and tests when `ALLOWED_ORIGINS` is not set (Vite dev and preview). */
export const DEVELOPMENT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
] as const;

function originProblems(raw: string | undefined, nodeEnv: string): { origins: string[]; problems: string[] } {
  if (raw === undefined) {
    return nodeEnv === 'production'
      ? { origins: [], problems: ['ALLOWED_ORIGINS: is required when NODE_ENV=production (comma-separated origins).'] }
      : { origins: [...DEVELOPMENT_ALLOWED_ORIGINS], problems: [] };
  }
  const origins = raw.split(',').map((entry) => entry.trim());
  const valid = origins.every((entry) => {
    try {
      const url = new URL(entry);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === entry;
    } catch {
      return false;
    }
  });
  return valid
    ? { origins, problems: [] }
    : { origins: [], problems: ['ALLOWED_ORIGINS: must be comma-separated origins such as https://app.example.com (no path, no trailing slash).'] };
}

/** The API environment plus the parsed origin allow-list (validated together, reported at once). */
export interface ParsedApiEnv extends ApiEnv {
  readonly allowedOrigins: readonly string[];
  /** `null` when the installation declares no dataset identity. */
  readonly dataset: DatasetIdentity | null;
  /** Internal verifier of the directory (Sankhya user) login; `null` = that login is off. */
  readonly externalVerifier: ExternalVerifierSettings | null;
}

export function parseApiEnv(source: EnvSource): ParsedApiEnv {
  let allowedOrigins: string[] = [];
  const env = parseEnv('API', ApiEnvSchema, source, (parsed) => {
    const problems: string[] = [];
    if (parsed.AUTH_MODE === 'dev') {
      if (parsed.NODE_ENV === 'production') {
        problems.push('AUTH_MODE: the dev mode is refused when NODE_ENV=production.');
      }
      if (parsed.ALLOW_DEV_AUTH !== '1') {
        problems.push('ALLOW_DEV_AUTH: the dev authentication mode needs the explicit opt-in ALLOW_DEV_AUTH=1.');
      }
    }
    if (parsed.AUTH_MODE !== 'dev' && parsed.ALLOW_DEV_AUTH !== undefined) {
      // No dev-only switch may travel with a production-capable mode (a leftover must not look harmless).
      problems.push(`ALLOW_DEV_AUTH: must not be set when AUTH_MODE=${parsed.AUTH_MODE} (it only applies to the dev mode).`);
    }
    if (parsed.AUTH_MODE === 'external') {
      // PB-1: the verifier is mandatory (verifier URL / secret problems come from externalLoginProblems), no demo bypass.
      if (parsed.EXTERNAL_LOGIN_ENABLED !== '1') {
        problems.push('EXTERNAL_LOGIN_ENABLED: must be 1 when AUTH_MODE=external (the Sankhya verifier is mandatory for operational users).');
      }
      if (source['SF_ALLOW_DEMO_ACCOUNTS'] !== undefined) {
        problems.push('SF_ALLOW_DEMO_ACCOUNTS: must not be set when AUTH_MODE=external (no demo accounts with a known password).');
      }
    }
    if (parsed.NODE_ENV === 'production' && (source['TRUST_PROXY'] ?? '').trim() === '') {
      problems.push(
        'TRUST_PROXY: is required when NODE_ENV=production (proxy hop count or proxy IPs/CIDRs; 0 = no proxy in front). ' +
          'A wrong value lets clients choose their own address (rate limiting, audit) or collapses them into one.',
      );
    }
    const origins = originProblems(parsed.ALLOWED_ORIGINS, parsed.NODE_ENV);
    allowedOrigins = origins.origins;
    // I1: the gate is the deployment environment, not NODE_ENV (staging runs with NODE_ENV=production by design).
    if (parsed.NODE_ENV === 'production' && parsed.SF_DEPLOY_ENVIRONMENT === undefined) {
      problems.push("SF_DEPLOY_ENVIRONMENT: is required when NODE_ENV=production ('staging' or 'production'); empty means refused.");
    }
    // PROD-GL-5 (owner decision 2026-12-02): production may queue orders only with the explicit marker and a production dataset identity.
    const productionOrdersAuthorized =
      parsed.SF_DEPLOY_ENVIRONMENT === 'production' && parsed.ERP_ORDER_PRODUCTION_AUTHORIZED === 'PROD-GL-5' && parsed.SF_ERP_ENVIRONMENT === 'production';
    if (
      parsed.ERP_ORDER_ENQUEUE_ENABLED &&
      parsed.SF_DEPLOY_ENVIRONMENT !== 'staging' &&
      !productionOrdersAuthorized &&
      !(parsed.SF_DEPLOY_ENVIRONMENT === undefined && parsed.NODE_ENV !== 'production')
    ) {
      problems.push(
        'ERP_ORDER_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging, or production with ERP_ORDER_PRODUCTION_AUTHORIZED=PROD-GL-5 and SF_ERP_ENVIRONMENT=production (otherwise ERP order submission stays disabled, SNK-6).',
      );
    }
    // PROD-GL-7 (owner decision 2026-12-03): production may accept customer create/edit only with the explicit marker and a production dataset identity.
    const productionCustomersAuthorized =
      parsed.SF_DEPLOY_ENVIRONMENT === 'production' && parsed.ERP_CUSTOMER_PRODUCTION_AUTHORIZED === 'PROD-GL-7' && parsed.SF_ERP_ENVIRONMENT === 'production';
    if (parsed.ERP_CUSTOMER_ENQUEUE_ENABLED && parsed.SF_DEPLOY_ENVIRONMENT !== 'staging' && !productionCustomersAuthorized && !(parsed.SF_DEPLOY_ENVIRONMENT === undefined && parsed.NODE_ENV !== 'production')) {
      problems.push('ERP_CUSTOMER_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging, or production with ERP_CUSTOMER_PRODUCTION_AUTHORIZED=PROD-GL-7 and SF_ERP_ENVIRONMENT=production (customer creation stays disabled elsewhere).');
    }
    if (parsed.ERP_PROFILE_PHOTO_ENQUEUE_ENABLED && parsed.SF_DEPLOY_ENVIRONMENT !== 'staging' && !(parsed.SF_DEPLOY_ENVIRONMENT === undefined && parsed.NODE_ENV !== 'production')) {
      problems.push('ERP_PROFILE_PHOTO_ENQUEUE_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging (the photo write to the ERP stays disabled elsewhere, SNK-6).');
    }
    if (parsed.ERP_CUSTOMER_EDIT_ENABLED && !parsed.ERP_CUSTOMER_ENQUEUE_ENABLED) {
      problems.push('ERP_CUSTOMER_EDIT_ENABLED: requires ERP_CUSTOMER_ENQUEUE_ENABLED=true (customer edit builds on the customer write path).');
    }
    if (parsed.ERP_CUSTOMER_EDIT_ENABLED && parsed.SF_DEPLOY_ENVIRONMENT !== 'staging' && !productionCustomersAuthorized && !(parsed.SF_DEPLOY_ENVIRONMENT === undefined && parsed.NODE_ENV !== 'production')) {
      problems.push('ERP_CUSTOMER_EDIT_ENABLED: is only accepted when SF_DEPLOY_ENVIRONMENT=staging, or production with the PROD-GL-7 authorization (customer edit stays disabled elsewhere).');
    }
    if (parsed.SF_ERP_ENVIRONMENT !== undefined && parsed.SF_DATASET_ID === undefined) {
      problems.push('SF_DATASET_ID: is required when SF_ERP_ENVIRONMENT is set (set both or neither).');
    }
    if (parsed.SF_DATASET_ID !== undefined && parsed.SF_ERP_ENVIRONMENT === undefined) {
      problems.push('SF_ERP_ENVIRONMENT: is required when SF_DATASET_ID is set (set both or neither).');
    }
    if (parsed.NODE_ENV === 'production') {
      // An undeclared dataset disables the expectedDataset guard (every client would pass it): never in production.
      if (parsed.SF_ERP_ENVIRONMENT === undefined) {
        problems.push('SF_ERP_ENVIRONMENT: is required when NODE_ENV=production (the installation must declare its dataset identity).');
      }
      if (parsed.SF_DATASET_ID === undefined) {
        problems.push('SF_DATASET_ID: is required when NODE_ENV=production (the installation must declare its dataset identity).');
      }
    }
    if (parsed.SF_PUBLIC_API_URL !== undefined && parsed.SF_PUBLIC_API_URL !== '' && !ServerCodeApiUrlSchema.safeParse(parsed.SF_PUBLIC_API_URL).success) {
      problems.push('SF_PUBLIC_API_URL: must be an http(s) origin such as https://api.example.com (no trailing slash, query or fragment).');
    }
    problems.push(...origins.problems,...passwordHashProblems(parsed), ...externalLoginProblems(parsed), ...mediaDirProblems(parsed.PRODUCT_MEDIA_DIR), ...mediaDirProblems(parsed.LEARN_MEDIA_DIR).map((p) => p.replace('PRODUCT_MEDIA_DIR', 'LEARN_MEDIA_DIR')), ...mediaDirProblems(parsed.ACCOUNT_PHOTO_DIR).map((p) => p.replace('PRODUCT_MEDIA_DIR', 'ACCOUNT_PHOTO_DIR')));
    return problems;
  });
  const dataset =
    env.SF_ERP_ENVIRONMENT !== undefined && env.SF_DATASET_ID !== undefined
      ? { environment: env.SF_ERP_ENVIRONMENT, datasetId: env.SF_DATASET_ID }
      : null;
  let externalVerifier: ExternalVerifierSettings | null;
  try {
    externalVerifier = externalVerifierOf(env);
  } catch (error) {
    throw new EnvValidationError('API', [error instanceof Error ? error.message : 'VERIFIER_SHARED_SECRET: unusable.']);
  }
  return { ...env, allowedOrigins, dataset, externalVerifier };
}
