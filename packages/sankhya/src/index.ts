export * from './errors.js';
export { Secret } from './secret.js';
export * from './gateway.js';
export * from './management.js';
export * from './owner.js';
export {
  DEFAULT_SALES_HISTORY_WINDOW_MONTHS,
  SALES_HISTORY_DATE_FIELDS,
  monthKey,
  validateSalesHistoryConfig,
  validateSaleOrderConfig,
  type SaleOrderReadConfig,
  type SaleOrderReadOptions,
  type ValidatedSaleOrderConfig,
  type SalesHistoryCustomerProductRow,
  type SalesHistoryDateField,
  type SalesHistoryMonthlyRow,
  type SalesHistoryReadConfig,
  type SalesHistoryReadOptions,
  type ValidatedSalesHistoryConfig,
} from './sales-history.js';
export { validateExternalOrderSince, type ExternalOrder, type ExternalOrderItem, type ExternalOrderReadOptions } from './external-orders.js';
export {
  MAX_MEDIA_SIGNATURE_PAGE,
  MEDIA_CHUNK_BYTES,
  MEDIA_SAMPLE_BYTES,
  mediaFingerprintOfBytes,
  type ProductMediaSignature,
  type ReadProductMediaBytesOptions,
  type ReadProductMediaSignaturesOptions,
  type SankhyaProductMediaPort,
} from './media.js';
export {
  type ReadUserPhotoBytesOptions,
  type ReadUserPhotoSignaturesOptions,
  type SankhyaUserPhotoReadPort,
  type UserPhotoSignature,
} from './user-photo.js';
export { selectEffectiveVersions, customerExclusion, type ReadScope, type CustomerEligibilityScope, type CustomerExclusion } from './read-scope.js';
export {
  BootstrapFileConfigurationSource,
  NO_CONFIGURATION_SOURCE_MESSAGE,
  UnavailableConfigurationSource,
  type BootstrapFileConfigurationSourceOptions,
  type ConfigurationSource,
  type ConfigurationValidationResult,
  type ConfigurationValidator,
} from './configuration-source.js';
export {
  FORBIDDEN_ORIGIN_FIELDS,
  ORDER_WRITE_DISABLED,
  PRODUCTION_ORDER_WRITE_AUTHORIZATION,
  productionOrderWriteAuthorized,
  isValidOriginField,
  parseOrderWriteSettings,
  type OrderWriteMode,
  type OrderWriteSettings,
} from './write/order-write-config.js';
export {
  CUSTOMER_WRITE_DISABLED,
  describeCustomerWrite,
  parseCustomerWriteSettings,
  type CustomerWriteSettings,
} from './write/customer-write-config.js';
export { PRODUCTION_API_HOST, SANDBOX_API_HOST, assertProductionWriteHost, assertSandboxHost, isSandboxWriteHost, productionWriteHosts, writeHostRefusal } from './write/host-allowlist.js';
export * from './configuration-facts.js';
export {
  PLAC_CONFIGURATION_FACTS,
  PLAC_FIXTURE_READ_AT,
  PLAC_SANDBOX_CONFIGURATION_FACTS,
  PLAC_SANDBOX_ORDER_STATUS_ROWS,
  SANDBOX_MISSING_Q1_COLUMNS,
} from './fake/configuration-facts-fixture.js';
export { CONFIG_QUERY_TEXTS, Q1_COLUMN_DISCOVERY_SQL, Q1_DESIRED_COLUMNS, Q1_REQUIRED_COLUMNS } from './real/configuration-queries.js';
export { createGateway, type CreateGatewayDependencies, type GatewayEnvironment } from './factory.js';

export { FakeGateway, type FakeGatewayFault, type FakeGatewayMediaOptions, type FakeGatewayOptions } from './fake/fake-gateway.js';
export {
  DEMO_ORDER_TOP,
  DEMO_RETURN_TOP,
  DEMO_SALE_TOP,
  DEMO_SALES_HISTORY_AS_OF,
  buildDemoSalesNotes,
  type DemoSalesNote,
  type DemoSalesNoteItem,
} from './fake/demo-sales-history.js';
export { syntheticProductImage, type SyntheticImageKind } from './fake/media-fixtures.js';
export { DEMO_ACCOUNTS, DEMO_ACCOUNT_EMAILS, type DemoAccount } from './fake/accounts.js';
export {
  DEMO_CONFIGURATION,
  DEMO_CONFIGURATION_SYNCED_AT,
  DEMO_DERIVED_TABLE_CODE,
  DEMO_FALLBACK_TABLE_CODE,
  DEMO_MAIN_TABLE_CODE,
} from './fake/demo-configuration.js';
export {
  DEMO_EFFECTIVE_VERSION_FROM,
  DEMO_OLDER_VERSION_FROM,
  DEMO_SEED,
  generateDemoDataset,
  getDemoDataset,
  type DemoDataset,
  type DemoSellerManagerLink,
} from './fake/demo-data.js';

export {
  DEFAULT_DB_UTC_OFFSET_MINUTES,
  DEFAULT_PAGE_SIZE,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_INCLUDE_TIMEOUT_MS,
  MAX_PAGE_SIZE,
  RealSankhyaGateway,
  type RealSankhyaGatewayOptions,
} from './real/real-gateway.js';
export { BUDGET_CIRCUIT_OPEN_CODE, BUDGET_EXHAUSTED_CODE, budgetedTransport, DEFAULT_LIVE_REQUEST_BUDGET, isBudgetExhaustedError, RequestBudget } from './request-budget.js';
export { createFetchTransport, type HttpRequest, type HttpResponse, type HttpTransport } from './real/transport.js';
export type { SankhyaCredentials } from './real/token-provider.js';
export * from './write/order-contract.js';
export * from './write/partner-contract.js';
export * from './write/profile-photo-contract.js';
export {
  PROFILE_PHOTO_WRITE_DISABLED,
  describeProfilePhotoWrite,
  parseProfilePhotoWriteSettings,
  type ProfilePhotoWriteSettings,
} from './write/profile-photo-config.js';
export { buildUserPhotoRequestText, buildUserPhotoUpload, parseUserPhotoResponse, parseUserPhotoUploadResponse } from './write/profile-photo-wire.js';
export { FakeUserPhotoBook, type FakeUserPhotoOutcome } from './fake/fake-user-photo-book.js';
export {
  ICMS_CLASSIFICATIONS,
  PARTNER_FORBIDDEN_COLUMNS,
  PARTNER_LIMITS,
  PartnerFieldError,
  buildPartnerCreateRequestText,
  buildPartnerEditRequestText,
  buildPartnerLocalFields,
  canonicalCompanyDocument,
  classifyPartnerRefusal,
  documentCandidates,
  parsePartnerSaveResponse,
  validatePartnerRequest,
  type PartnerEditRequest,
} from './write/partner-wire.js';
export {
  FakePartnerBook,
  type FakePartnerCall,
  type FakePartnerOperation,
  type FakePartnerOutcome,
  type FakeStoredPartner,
} from './fake/fake-partner-book.js';
export {
  CONFIRMAR_NOTA_PATH,
  buildConfirmarNotaBody,
  buildConfirmarNotaRequestText,
  maskConfirmResponse,
  parseConfirmarNotaResponse,
  type ConfirmOrderOutcome,
  type ConfirmOrderResult,
} from './write/confirmar-nota.js';
export {
  EXCLUIR_NOTAS_PATH,
  buildExcluirNotasBody,
  buildExcluirNotasRequestText,
  parseExcluirNotasResponse,
  type DeleteOrderResult,
} from './write/excluir-notas.js';
export { FakeOrderBook, type FakeOrderBookOptions, type FakeOrderCall, type FakeOrderOperation, type FakeOrderOutcome, type FakeStoredOrder } from './fake/fake-order-book.js';
export {
  INCLUIR_NOTA_PATH,
  OBSERVATION_MAX_LENGTH,
  buildIncluirNotaBody,
  usesInformedPrice,
  buildIncluirNotaRequestText,
  parseIncluirNotaResponse,
} from './write/incluir-nota.js';
