/** Dependency-injection tokens shared by the API and Worker modules. */
export const LOGGER = Symbol('LOGGER');
/** Drizzle `Database` (application queries). */
export const DATABASE = Symbol('DATABASE');
/** The `DbHandle` (pool + close): only readiness and shutdown use it directly. */
export const DATABASE_HANDLE = Symbol('DATABASE_HANDLE');
export const CLOCK = Symbol('CLOCK');
/** API only: `MANAGEMENT_PANEL_LOGINS`, the logins allowed into the management panel; `null` = every manager. */
export const MANAGEMENT_PANEL_LOGINS = Symbol('MANAGEMENT_PANEL_LOGINS');

/** API only: `OWNER_VIEW_GRANTOR_LOGINS`, managers who may release the owner view; `null` = the administrator alone. */
export const OWNER_VIEW_GRANTOR_LOGINS = Symbol('OWNER_VIEW_GRANTOR_LOGINS');
/** API only: `FULL_ACCESS_LOGINS`, the logins with full access (see `iam/full-access.ts`); `null` = nobody. */
export const FULL_ACCESS_LOGINS = Symbol('FULL_ACCESS_LOGINS');
/** `REGIONAL_HOLIDAYS` (API and worker): the state and city holidays of the installation. */
export const REGIONAL_HOLIDAYS = Symbol('REGIONAL_HOLIDAYS');
/** API only: `DOCUMENT_BRAND_NAME`, the brand printed on documents the API renders. */
export const DOCUMENT_BRAND_NAME = Symbol('DOCUMENT_BRAND_NAME');
/** How long `/ready` results are reused (milliseconds; 0 disables the cache). */
export const READINESS_CACHE_TTL_MS = Symbol('READINESS_CACHE_TTL_MS');
/** Installation dataset identity from the validated API environment (`DatasetIdentity | null`). */
export const DATASET_IDENTITY = Symbol('DATASET_IDENTITY');

/**
 * ERP order enqueue switch of the API (`ERP_ORDER_ENQUEUE_ENABLED`, default false). While false, submitting an
 * order ends in `erp_submission_disabled` and no outbox row is ever written (SNK-6, SNK-7 D-1).
 */
export const ORDER_ENQUEUE_ENABLED = Symbol('ORDER_ENQUEUE_ENABLED');

/**
 * Customer-creation switch of the API (`ERP_CUSTOMER_ENQUEUE_ENABLED`, default false): while false, `POST /customers`
 * answers 409 `customer_write_disabled` and nothing is recorded. Separate from the worker's own flag
 * (customer-write switch, which only the worker reads): both must be on for a customer to reach the ERP.
 */
export const CUSTOMER_ENQUEUE_ENABLED = Symbol('CUSTOMER_ENQUEUE_ENABLED');
/**
 * Customer-edit switch of the API (`ERP_CUSTOMER_EDIT_ENABLED`, default false). While false, `PATCH /customers/{code}` answers 409
 * `customer_edit_disabled` and nothing is stored. Open: the edit is recorded as a `customer_update` outbox command and the worker (with its own
 * customer-write switch) writes it to the Sandbox ERP (D-AP; owner approval of `updatePartner` 2026-11-25).
 */
export const CUSTOMER_EDIT_ENABLED = Symbol('CUSTOMER_EDIT_ENABLED');
/**
 * Profile-photo ERP switch of the API (`ERP_PROFILE_PHOTO_ENQUEUE_ENABLED`, default false; spike S1.8): while false, `PUT /me/photo`
 * queues nothing for the ERP. The worker has its own switch and refuses to start unless it targets the Sandbox.
 */
export const PROFILE_PHOTO_ERP_WRITE_ENABLED = Symbol('PROFILE_PHOTO_ERP_WRITE_ENABLED');
/** How long `POST /customers` waits for the worker's confirmation (D-AR: up to 15 s). */
export interface CustomerConfirmWait {
  readonly timeoutMs: number;
  readonly pollMs: number;
  readonly sleep: (ms: number) => Promise<void>;
}
export const CUSTOMER_CONFIRM_WAIT = Symbol('CUSTOMER_CONFIRM_WAIT');

/** `readonly PostalCodeSource[]`: external CEP sources in lookup order (ViaCEP, then BrasilAPI); tests replace it with fakes. */
export const POSTAL_CODE_SOURCES = Symbol('POSTAL_CODE_SOURCES');

/** `readonly CnpjSource[]`: external CNPJ sources in lookup order (BrasilAPI, then publica.cnpj.ws); tests replace it with fakes. */
export const CNPJ_SOURCES = Symbol('CNPJ_SOURCES');

/** `ProductImageSource` (default: no images). */
export const PRODUCT_IMAGE_SOURCE = Symbol('PRODUCT_IMAGE_SOURCE');
/** `ProductImageSettings` (timeout, cache age, size caps). */
export const PRODUCT_IMAGE_SETTINGS = Symbol('PRODUCT_IMAGE_SETTINGS');

/** `ObjectStore` for profile photos, or null when the installation has no photo storage configured (the routes answer 503). */
export const ACCOUNT_PHOTO_STORE = Symbol('ACCOUNT_PHOTO_STORE');

/**
 * Read-only `ObjectStore` holding the ERP user photos the worker stored (owner item 1b), or null when the installation has no
 * photo directory (no ERP photo is then served). The API never writes to it.
 */
export const ERP_USER_PHOTO_STORE = Symbol('ERP_USER_PHOTO_STORE');

/** Directory with the lesson files of "Aprender", or null when the installation has none. The API only reads it. */
export const LEARN_MEDIA_DIR = Symbol('LEARN_MEDIA_DIR');

/** Injected time source; tests replace it (no hidden `Date.now()` in application services). */
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();
