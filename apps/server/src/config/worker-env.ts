import { ERP_IDENTIFIER_PATTERN, MANAGEMENT_RULE_TABLE_MAX_LENGTH, type ManagementSellerConfig } from '@salesforce/sankhya';
import { externalLoginFields } from './external-login-env.js';
import { RegionalHolidaysEnv } from './holidays-env.js';
import { parseMailSettings, type MailSettings } from './mail-env.js';
import {
  createGateway,
  DEFAULT_SALES_HISTORY_WINDOW_MONTHS,
  GatewayConfigError,
  parseOrderWriteSettings,
  parseCustomerWriteSettings,
  parseProfilePhotoWriteSettings,
  type ProfilePhotoWriteSettings,
  type CustomerWriteSettings,
  RequestBudget,
  type GatewayDescription,
  type OrderWriteSettings,
  type SankhyaGateway,
} from '@salesforce/sankhya';
import { z } from 'zod';
import type { PanelCommissionConfig } from '../sync/mirror-entities.js';
import { DEFAULT_MIRROR_CRONS } from '../sync/schedules.js';
import { salesHistorySyncConfigFromEnv, type SalesHistorySyncConfig } from '../sync/sales-history-config.js';
import { validateInstallationConfiguration } from '../configuration/validate.js';
import { setMaskTargets, type MaskTargets } from '../observability/mask-error-message.js';
import { mediaDirField, mediaDirProblems, mediaMaxBytesField } from './media-env.js';
import {
  databaseUrlField,
  EnvValidationError,
  integerField,
  logLevelField,
  nodeEnvField,
  isLoopbackHost,
  parseEnv,
  portField,
  withoutEmptyValues,
  type EnvSource,
} from './env.js';

const MIN_MASKED_SECRET = 6;

/** D-Q: the Sankhya hosts and literal credentials that stored error texts must never contain. */
export function sankhyaMaskTargets(source: EnvSource): MaskTargets {
  const read = (name: string): string => {
    const value = source[name];
    return typeof value === 'string' ? value : '';
  };
  const hosts = new Set<string>();
  try {
    const host = new URL(read('SANKHYA_BASE_URL')).hostname;
    if (host !== '') hosts.add(host);
  } catch {
    // no base URL configured (fake gateway): nothing to mask
  }
  for (const entry of read('SANKHYA_ALLOWED_HOSTS').split(',')) {
    const host = entry.trim();
    if (host !== '') hosts.add(host);
  }
  const secrets = ['SANKHYA_CLIENT_ID', 'SANKHYA_CLIENT_SECRET', 'SANKHYA_X_TOKEN'].map(read).filter((v) => v.length >= MIN_MASKED_SECRET);
  return { hosts: [...hosts], secrets };
}

/**
 * Worker process environment (STACK-2/STACK-3). The worker is the only process that reads
 * `SANKHYA_*` (and `SF_CONFIG_FILE`): those are parsed and validated by `createGateway` from
 * `@salesforce/sankhya`, which reports its own problems by variable name only.
 */
const cronField = (defaultValue: string) =>
  z
    .string()
    .regex(/^\S+(\s+\S+){4}$/,{ error: 'must be a 5-field cron expression, e.g. "*/10 * * * *".' })
    .default(defaultValue);

const topListField = z
  .string()
  .regex(/^(\d+(\s*,\s*\d+)*)?$/, { error: 'must be a comma-separated list of TOP codes, e.g. "1000,2000" (empty = none).' })
  .default('')
  .transform((value) => (value.trim() === '' ? [] : value.split(',').map((part) => Number(part.trim()))));

const erpIdentifierField = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().regex(ERP_IDENTIFIER_PATTERN, { error: 'must be an ERP identifier (uppercase letters, digits and underscore).' }).optional(),
);

export const WorkerEnvSchema = z.object({
  /** State and city holidays of the installation (the 7h summary counts worked days). */
  REGIONAL_HOLIDAYS: RegionalHolidaysEnv,
  NODE_ENV: nodeEnvField,
  DATABASE_URL: databaseUrlField,
  LOG_LEVEL: logLevelField,
  DB_POOL_MAX: integerField({ min: 1, max: 100 }, 10),
  /** Loopback health endpoint used by the container HEALTHCHECK. Never bind it to a public address. */
  WORKER_HEALTH_HOST: z.string().min(1).default('127.0.0.1'),
  /** Explicit override that lets `WORKER_HEALTH_HOST` be a non-loopback address (`1`). Off by default. */
  WORKER_HEALTH_ALLOW_NON_LOOPBACK: z.string().optional(),
  WORKER_HEALTH_PORT: portField(3001),
  /** Cron expression (5 fields) of the `sync.heartbeat` scheduled job. */
  HEARTBEAT_CRON: z
    .string()
    .regex(/^\S+(\s+\S+){4}$/, { error: 'must be a 5-field cron expression, e.g. "* * * * *".' })
    .default('* * * * *'),
  /**
   * Mirror synchronization (WP 0.8). `false` = no scheduled mirror jobs (a manual `sync:once` still
   * works). The default crons are the PROPOSED frequencies of the spec (RF-SNK-1, spike §4) and stay
   * proposals until the Sankhya request limits are measured (S0.2). Default `true` for the fake
   * gateway only: with `SANKHYA_MODE=live` the variable is mandatory (checked in `loadWorkerConfig`).
   */
  SYNC_MIRROR_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('true')
    .transform((value) => value === 'true'),
  SYNC_CRON_SELLERS: cronField(DEFAULT_MIRROR_CRONS.sellers),
  SYNC_CRON_CUSTOMERS: cronField(DEFAULT_MIRROR_CRONS.customers),
  SYNC_CRON_PRODUCTS: cronField(DEFAULT_MIRROR_CRONS.products),
  /** One schedule for the whole price model (price tables, versions, list prices). */
  SYNC_CRON_PRICES: cronField(DEFAULT_MIRROR_CRONS.prices),
  /** Open receivable titles (read-only financial information). */
  SYNC_CRON_OPEN_TITLES: cronField(DEFAULT_MIRROR_CRONS.openTitles),
  /** Sales-history mirror (read-only aggregates). PROPOSED daily off-hours schedule; runs only when SALES_HISTORY_SALE_TOPS is set. */
  SYNC_CRON_SALES_HISTORY: cronField(DEFAULT_MIRROR_CRONS.salesHistory),
  /**
   * Sales history (CFG-3), all NEEDS VALIDATION with the ERP owner: comma-separated TOP codes that count as a sale / a return.
   * Empty = the sales-history mirror is off. No default TOP: the values belong to the installation, never to the source.
   */
  SALES_HISTORY_SALE_TOPS: topListField,
  SALES_HISTORY_RETURN_TOPS: topListField,
  /** TOP codes whose sale orders (by DTNEG, billed or not, not cancelled) make up the goals realized (owner ruling 2026-12-02). Empty = off. */
  SALES_ORDER_REALIZED_TOPS: topListField,
  /** Management panel: ERP user group of the managers, left out when naming a seller by its user. Same value as in the API. */
  EXTERNAL_MANAGER_GROUP_CODE: externalLoginFields.EXTERNAL_MANAGER_GROUP_CODE,
  /** Management panel, optional: seller column holding the sales group and its registry table. Both or neither. */
  SANKHYA_SELLER_GROUP_FIELD: erpIdentifierField,
  SANKHYA_SELLER_GROUP_TABLE: erpIdentifierField,
  /** Management panel, optional: TOPs of the receivable titles holding the purchase history imported before the ERP had notes. */
  SANKHYA_LEGACY_HISTORY_TOPS: topListField,
  /** Management panel, optional: the installation's ERP function computing the commission of one item. Empty = commission off. */
  SANKHYA_COMMISSION_FUNCTION: erpIdentifierField,
  /** Management panel, optional: the ERP function over a seller's month invoiced. */
  SANKHYA_COMMISSION_BILLING_FUNCTION: erpIdentifierField,
  /** Management panel, optional: sale TOPs flagged as promotional in the commission. */
  SANKHYA_PROMO_TOPS: topListField,
  /**
   * Management panel, optional: header table of the commission rules (bands, groups and sellers are the same name with the
   * suffixes FAI, GRP and VEN). Empty = rules are not mirrored and no commission forecast is shown.
   */
  SANKHYA_COMMISSION_RULE_TABLE: erpIdentifierField.refine((value) => value === undefined || value.length <= MANAGEMENT_RULE_TABLE_MAX_LENGTH, {
    error: 'must have at most 27 characters (the child tables add a three-letter suffix).',
  }),
  /** `STATUSNOTA` letters of a valid note (comma-separated). Default `L` is the simplest reading, to confirm with the ERP owner. */
  SALES_HISTORY_STATUS_CODES: z
    .string()
    .regex(/^[A-Z](\s*,\s*[A-Z])*$/, { error: 'must be comma-separated uppercase status letters, e.g. "L".' })
    .default('L')
    .transform((value) => value.split(',').map((part) => part.trim())),
  /** Note date that places a sale in a month: `DTNEG` (negotiation) or `DTFATUR` (invoicing). To confirm with the ERP owner. */
  SALES_HISTORY_DATE_FIELD: z.enum(['DTNEG', 'DTFATUR'], { error: "must be 'DTNEG' or 'DTFATUR'." }).default('DTNEG'),
  /** Calendar months of history kept (the current month included). */
  SALES_HISTORY_WINDOW_MONTHS: integerField({ min: 1, max: 120 }, DEFAULT_SALES_HISTORY_WINDOW_MONTHS),
  /**
   * Login-directory mirror: keeps ONLY `sellers` + `directoryUsers` fresh (read-only) so the Sankhya-only login can create and
   * reconcile accounts. Off by default; works with `SYNC_MIRROR_ENABLED=false` and never enables another entity. When the full
   * mirror is on, its own schedule already covers both entities and this switch only adds the startup sync.
   */
  AUTH_DIRECTORY_SYNC_ENABLED: z
    .enum(['0', '1', 'true', 'false'], { error: "must be '1' or '0' (or 'true'/'false')." })
    .default('0')
    .transform((value) => value === '1' || value === 'true'),
  AUTH_DIRECTORY_SYNC_CRON: cronField(DEFAULT_MIRROR_CRONS.sellers),
  /**
   * CFG-8: the worker reads the Vidya configuration inside Sankhya (read-only) every 15 minutes and at start, and stores a
   * new configuration version over the base file. Off by default; an on-demand `sync:once sync.configuration` works either way.
   */
  CONFIG_SYNC_FROM_SANKHYA: z
    .enum(['0', '1', 'true', 'false'], { error: "must be '1' or '0' (or 'true'/'false')." })
    .default('0')
    .transform((value) => value === '1' || value === 'true'),
  /** How long a graceful shutdown waits for running jobs before giving up. */
  WORKER_SHUTDOWN_TIMEOUT_MS: integerField({ min: 1000, max: 600_000 }, 30_000),

  /**
   * Product photo pipeline (`media.products`): reads photos from the ERP and stores them in the object
   * store. Off by default; `true` requires `PRODUCT_MEDIA_DIR`. The photo reads are as unmeasured as the
   * mirror ones (spike S0.2), so a real ERP never starts this by omission: the default is `false`.
   */
  PRODUCT_MEDIA_SYNC_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /** Absolute path of the persistent directory of the interim filesystem object store (a mounted volume). */
  PRODUCT_MEDIA_DIR: mediaDirField,
  PRODUCT_MEDIA_MAX_BYTES: mediaMaxBytesField,
  /** PROPOSED frequency (daily, 03:30): the photo read cost against the ERP is unmeasured. */
  PRODUCT_MEDIA_SYNC_CRON: cronField('30 3 * * *'),
  /** Images downloaded at once (each is a sequence of chunked ERP reads). */
  PRODUCT_MEDIA_SYNC_CONCURRENCY: integerField({ min: 1, max: 8 }, 2),
  /** Also confirm that the stored object still exists for unchanged products (repairs a lost object). */
  PRODUCT_MEDIA_VERIFY_OBJECTS: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('true')
    .transform((value) => value === 'true'),
  /**
   * The photo pipeline stores only what a LIVE gateway returned. Storing the synthetic fake gateway's images
   * (development, tests, a staging running the fake) needs this explicit opt-in, and it is only honoured when the
   * worker already allows the fake gateway (checked below). Switching gateway mode needs a reset of the volume
   * and of `product_media` (docs/implementation/product-media.md).
   */
  PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /** Consecutive runs a product may fail with the ERP unavailable before it is parked as `source_unavailable`. */
  PRODUCT_MEDIA_SOURCE_FAILURE_LIMIT: integerField({ min: 1, max: 20 }, 3),
  /**
   * ERP user photos (`media.user-photos`, owner item 1b): reads `TSIUSU.FOTO` (read-only) and stores one normalized avatar per
   * user in the same persistent directory as the product photos. Off by default; `true` requires `PRODUCT_MEDIA_DIR`. The fake
   * gateway's images follow PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY.
   */
  USER_PHOTO_SYNC_ENABLED: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'." })
    .default('false')
    .transform((value) => value === 'true'),
  /** Daily, 04:10 (after the product photos): user photos change rarely. */
  USER_PHOTO_SYNC_CRON: cronField('10 4 * * *'),
  /** Largest ERP user photo downloaded (announced sizes above are refused without a transfer). */
  USER_PHOTO_MAX_BYTES: integerField({ min: 1024, max: 10 * 1024 * 1024 }, 2 * 1024 * 1024),
  USER_PHOTO_SYNC_CONCURRENCY: integerField({ min: 1, max: 8 }, 2),
  /**
   * SNK-7 D-4: header TOPs whose orders are included in the ERP but never confirmed (the quotation TOP 1000
   * must stay unconfirmed). Comma-separated; read only when order writing is enabled. NEEDS VALIDATION against
   * the installation's TOP list; empty = confirm every order.
   */
  /** RT-1: period of the order status cycle in milliseconds (default 30000, minimum 10000). */
  ORDER_STATUS_CYCLE_MS: z.coerce.number().int().min(10_000).default(30_000),
  ORDER_DELIVERY_UNCONFIRMED_TOPS: z
    .string()
    .regex(/^(\d+(\s*,\s*\d+)*)?$/, { error: 'must be a comma-separated list of TOP codes, e.g. "1000".' })
    .default('1000')
    .transform((value) => (value.trim() === '' ? [] : value.split(',').map((part) => Number(part.trim())))),
});

export type WorkerEnv = z.output<typeof WorkerEnvSchema>;

export interface WorkerConfig {
  readonly env: WorkerEnv;
  readonly gateway: SankhyaGateway;
  readonly gatewayDescription: GatewayDescription;
  /** SNK-7 D-1: ERP order submission switches. Disabled unless explicitly enabled; worker only. */
  readonly orderWrite: OrderWriteSettings;
  /** D-AR: customer upsert to Sankhya; closed by default, Sandbox-on-staging only. */
  readonly customerWrite: CustomerWriteSettings;
  /** Spike S1.8: profile photo write to Sankhya (TSIUSU.FOTO); closed by default, Sandbox-on-staging only. */
  readonly profilePhotoWrite: ProfilePhotoWriteSettings;
  /** M3: set only in order-write `live` mode. */
  readonly orderRequestBudget: RequestBudget | null;
  /** CFG-3: the sales-history TOP/status/window configuration; `null` = not configured (the mirror stays off). */
  readonly salesHistory: SalesHistorySyncConfig | null;
  /** TOPs of the sale orders that make up the goals realized; empty = the saleOrderTotals mirror is off. */
  readonly saleOrderTops: readonly number[];
  /** Management panel: how the seller identity is read. */
  readonly panelSellers: ManagementSellerConfig;
  /** Management panel: TOPs of the imported purchase history; empty = invoiced notes only. */
  readonly legacyHistoryTops: readonly number[];
  /** Management panel: commission functions; `null` = the commission mirror is off. */
  readonly panelCommission: PanelCommissionConfig | null;
  /** Customer e-mails: `null` = OFF (no MAIL_SMTP_HOST): the queue stays pending, nothing is sent, no error. */
  readonly mail: MailSettings | null;
}

function panelCommissionOf(env: WorkerEnv): PanelCommissionConfig | null {
  if (env.SANKHYA_COMMISSION_FUNCTION === undefined) return null;
  return {
    commissionFunction: env.SANKHYA_COMMISSION_FUNCTION,
    billingFunction: env.SANKHYA_COMMISSION_BILLING_FUNCTION ?? null,
    promoTopCodes: env.SANKHYA_PROMO_TOPS,
    ruleTable: env.SANKHYA_COMMISSION_RULE_TABLE ?? null,
  };
}

function panelSellersOf(env: WorkerEnv): ManagementSellerConfig {
  const { SANKHYA_SELLER_GROUP_FIELD: field, SANKHYA_SELLER_GROUP_TABLE: table } = env;
  return {
    managerGroupCode: env.EXTERNAL_MANAGER_GROUP_CODE ?? null,
    sellerGroup: field === undefined || table === undefined ? null : { field, table },
  };
}

/**
 * Validates the worker environment and builds the gateway (default: the synthetic fake). Every
 * problem, from both the server variables and the gateway variables, is reported in one error.
 */
export function loadWorkerConfig(source: EnvSource): WorkerConfig {
  const problems: string[] = [];
  let env: WorkerEnv | undefined;
  try {
    env = parseEnv('Worker', WorkerEnvSchema, source, (parsed) => {
      const extra: string[] = [];
      if (parsed.WORKER_HEALTH_ALLOW_NON_LOOPBACK !== '1' && !isLoopbackHost(parsed.WORKER_HEALTH_HOST)) {
        extra.push(
          'WORKER_HEALTH_HOST: must be a loopback address (127.0.0.1, ::1, localhost); ' +
            'a non-loopback bind needs the explicit WORKER_HEALTH_ALLOW_NON_LOOPBACK=1.',
        );
      }
      // Scheduled mirror jobs against a REAL Sankhya are never on by default: the request limits are
      // still unmeasured (spike S0.2). Live mode must say `SYNC_MIRROR_ENABLED=true|false` explicitly.
      const values = withoutEmptyValues(source);
      if (parsed.NODE_ENV === 'production') {
        // Production never falls back to the synthetic gateway by omission (F7).
        const mode = values['SANKHYA_MODE']?.toLowerCase();
        if (mode === undefined) {
          extra.push("SANKHYA_MODE: is required when NODE_ENV=production ('live', or 'fake' with the explicit ALLOW_FAKE_GATEWAY=1); there is no silent default.");
        } else if (mode === 'fake' && values['ALLOW_FAKE_GATEWAY'] !== '1') {
          extra.push('SANKHYA_MODE: the synthetic fake gateway is refused when NODE_ENV=production unless ALLOW_FAKE_GATEWAY=1 is set explicitly.');
        }
      }
      if (values['SANKHYA_MODE']?.toLowerCase() === 'live' && values['SYNC_MIRROR_ENABLED'] === undefined) {
        extra.push(
          'SYNC_MIRROR_ENABLED: must be set explicitly (true or false) when SANKHYA_MODE=live; ' +
            'scheduled mirror jobs never start against a real Sankhya by default (spike S0.2 open).',
        );
      }
      if ((parsed.SANKHYA_SELLER_GROUP_FIELD === undefined) !== (parsed.SANKHYA_SELLER_GROUP_TABLE === undefined)) {
        extra.push('SANKHYA_SELLER_GROUP_FIELD / SANKHYA_SELLER_GROUP_TABLE: set both or neither.');
      }
      for (const name of ['SANKHYA_LEGACY_HISTORY_TOPS', 'SANKHYA_PROMO_TOPS'] as const) {
        if (parsed[name].length > 50 || parsed[name].some((top) => top < 1 || top > 999_999)) {
          extra.push(`${name}: at most 50 TOP codes, each from 1 to 999999.`);
        }
      }
      extra.push(...mediaDirProblems(parsed.PRODUCT_MEDIA_DIR));
      if (parsed.PRODUCT_MEDIA_SYNC_ENABLED && parsed.PRODUCT_MEDIA_DIR === undefined) {
        extra.push('PRODUCT_MEDIA_DIR: is required when PRODUCT_MEDIA_SYNC_ENABLED=true (persistent directory of the photo store).');
      }
      if (parsed.USER_PHOTO_SYNC_ENABLED && parsed.PRODUCT_MEDIA_DIR === undefined) {
        extra.push('PRODUCT_MEDIA_DIR: is required when USER_PHOTO_SYNC_ENABLED=true (persistent directory of the photo store).');
      }
      if (parsed.PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY && parsed.NODE_ENV === 'production' && values['ALLOW_FAKE_GATEWAY'] !== '1') {
        extra.push('PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY: is only honoured when the worker already allows the fake gateway (ALLOW_FAKE_GATEWAY=1).');
      }
      return extra;
    });
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    problems.push(...error.problems);
  }

  let gateway: SankhyaGateway | undefined;
  try {
    gateway = createGateway(withoutEmptyValues(source), {
      validateConfiguration: validateInstallationConfiguration,
    });
  } catch (error) {
    if (!(error instanceof GatewayConfigError)) throw error;
    problems.push(...error.problems);
  }

  const orderWrite = parseOrderWriteSettings({ ...withoutEmptyValues(source) });
  for (const problem of orderWrite.problems) if (!problems.includes(problem)) problems.push(problem);

  const customerWrite = parseCustomerWriteSettings({ ...withoutEmptyValues(source) });
  for (const problem of customerWrite.problems) if (!problems.includes(problem)) problems.push(problem);

  const profilePhotoWrite = parseProfilePhotoWriteSettings({ ...withoutEmptyValues(source) });
  for (const problem of profilePhotoWrite.problems) if (!problems.includes(problem)) problems.push(problem);

  const mail = parseMailSettings(source);
  problems.push(...mail.problems);

  const salesHistory = env === undefined ? { config: null, problems: [] } : salesHistorySyncConfigFromEnv(env);
  problems.push(...salesHistory.problems);

  if (env === undefined || gateway === undefined || problems.length > 0) {
    throw new EnvValidationError('Worker', problems);
  }
  setMaskTargets(sankhyaMaskTargets(source));
  const orderRequestBudget = orderWrite.settings.requestBudget === null ? null : new RequestBudget(orderWrite.settings.requestBudget);
  return { env, gateway, gatewayDescription: gateway.describe(), orderWrite: orderWrite.settings, customerWrite: customerWrite.settings, profilePhotoWrite: profilePhotoWrite.settings, orderRequestBudget, salesHistory: salesHistory.config, saleOrderTops: env.SALES_ORDER_REALIZED_TOPS, panelSellers: panelSellersOf(env), legacyHistoryTops: env.SANKHYA_LEGACY_HISTORY_TOPS, panelCommission: panelCommissionOf(env), mail: mail.settings };
}
