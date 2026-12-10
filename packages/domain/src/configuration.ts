import type { IsoTimestamp } from './entities.js';
import { compareDecimalStrings, validateDiscountPercent, type DecimalString } from './money.js';

/**
 * Installation configuration (CFG-1..6): structured, typed, versioned. Customer-specific commercial
 * values live here as data; no default equals any customer's value. The unconfigured state is
 * conservative (see `defaultUnconfiguredConfiguration`).
 */

export type ConfigurationSourceKind = 'sankhya' | 'bootstrap-file' | 'demo';
export type ConfirmationBehavior = 'manual' | 'automatic' | 'disabled';
export type PortfolioOwnershipStrategy =
  | 'customer_seller_field'
  | 'explicit_account_links'
  | 'all_visible';
export type CustomerWithoutPriceTablePolicy = 'no_resolved_table' | 'use_fallback_table';
export type FallbackStrategy = 'none' | 'fixed_table';
/** How Force treats a field of the native ERP order layout; unknown fields follow `unlistedFields`. */
export type FieldSupport = 'SUPPORTED' | 'READ_ONLY' | 'IGNORED_UNTIL_NEEDED';
export type MobilityFilterValidation = 'pending_validation' | 'validated';
export type MobilityFilterMode = 'disabled' | 'enforced';
export type AlternativeTableValidation = 'needs_validation' | 'validated';

export interface OrderLayoutConfiguration {
  readonly layoutNumber: number | null;
  readonly fieldSupport: {
    readonly header: Readonly<Record<string, FieldSupport>>;
    readonly items: Readonly<Record<string, FieldSupport>>;
    readonly unlistedFields: FieldSupport;
  };
}

/** Restricts the mirrored catalog by a product column. `sourceField` is a column NAME. */
export interface MobilityFilter {
  readonly sourceField: string;
  readonly allowedValues: readonly string[];
  readonly validation: MobilityFilterValidation;
  readonly mode: MobilityFilterMode;
}

/**
 * D-V: customer eligibility in the mirror. `requiredFlags` are partner columns that must equal 'S'
 * (e.g. CLIENTE); `columnIn` columns must hold one of the values (a partner classification column).
 * Every entry is a column NAME or a short code, never free text.
 */
export interface CustomerEligibility {
  readonly activeOnly: boolean;
  readonly requiredFlags: readonly string[];
  readonly columnIn: readonly { readonly column: string; readonly values: readonly string[] }[];
}

export interface AlternativeTable {
  readonly tableCode: number;
  readonly validation: AlternativeTableValidation;
  readonly active: boolean;
}

export interface NegotiationType {
  readonly code: number;
  readonly label: string;
  /**
   * `false` marks a type that is not for selling (a return type, for instance): it never reaches an API list and
   * a draft cannot use it. Absent means sellable (D-B).
   */
  readonly sellable?: boolean;
  /** Minimum sale value of the negotiation type in Sankhya (`TGFTPV.VENDAMIN`), money as text. Absent = no minimum. */
  readonly minimumOrderValue?: string;
}

export interface AccountSellerLink {
  readonly accountEmail: string;
  readonly sellerCode: number;
}

/**
 * D-M (resolves R26 for the pilot): `erp` = discount and credit release belong to Sankhya; Force has no
 * approval states, no discount block, no limits screen. `force` = the seller -> manager -> director flow (DISC-2..6).
 */
export const DISCOUNT_AUTHORITY_MODES = ['erp', 'force'] as const;
export type DiscountAuthorityMode = (typeof DISCOUNT_AUTHORITY_MODES)[number];
export const DEFAULT_DISCOUNT_AUTHORITY_MODE: DiscountAuthorityMode = 'erp';

/** The levels of the discount authority chain (P-10, DISC-2): seller -> manager -> director. */
export const DISCOUNT_AUTHORITY_LEVELS = ['seller', 'manager', 'director'] as const;
export type DiscountAuthorityLevel = (typeof DISCOUNT_AUTHORITY_LEVELS)[number];

export type DiscountAuthorityLimits = {
  readonly seller: string | null;
  readonly manager: string | null;
  readonly director: string | null;
};

/**
 * A per-user limit (RF-CAT-3). RESERVED SHAPE ONLY (Q8): accepted and stored so that adding it later needs no
 * migration, but never evaluated and never written by the admin screen until the post-pilot backlog builds it.
 */
export interface UserDiscountAuthorityOverride {
  readonly username: string;
  readonly limits: DiscountAuthorityLimits;
}

/**
 * Discount authority per level (DISC-2, DISC-3): the maximum discount percentage on the item's effective price
 * (decimal string, inclusive: a discount equal to a limit is within that level, Q7). Three levels, always (Q9):
 * the director limit is the absolute ceiling (Q13) and above it nobody approves. `null` = not configured
 * (every discount refused, fail closed). `provisional` marks the values as the owner's provisional ones,
 * "ajustar pelo dono" (Q11).
 */
export interface DiscountAuthorityConfiguration {
  /** D-M: who releases a discount. Absent = `erp` (Sankhya releases through the TOP events; Force routes nothing). */
  readonly mode?: DiscountAuthorityMode;
  readonly limits: DiscountAuthorityLimits;
  readonly provisional?: boolean;
  /** Reserved, not evaluated (Q8). */
  readonly userOverrides?: readonly UserDiscountAuthorityOverride[];
}

/** The owner's provisional limits (Q11): 5 / 15 / 30 percent, to be adjusted by the owner. Apply while nothing is stored. */
export const PROVISIONAL_DISCOUNT_AUTHORITY: DiscountAuthorityConfiguration = {
  limits: { seller: '5', manager: '15', director: '30' },
  provisional: true,
};

/** Known feature flags; unknown keys are allowed (open record). */
export const KNOWN_FEATURE_FLAGS = ['demoMetrics'] as const;
export type KnownFeatureFlag = (typeof KNOWN_FEATURE_FLAGS)[number];

/** CFG-8: where a bridge key was read from in Sankhya, or that it still comes from the base file. */
export type ConfigurationProvenanceEntry =
  | {
      readonly table: string;
      readonly column: string;
      readonly filter?: string;
      readonly readAt: IsoTimestamp;
    }
  | { readonly source: 'base' };

/** CFG-8: display and permission of an ERP order status (read from Sankhya). */
export interface OrderStatusDisplay {
  readonly code: string;
  readonly label: string;
  /** `#RRGGBB`; absent when Sankhya has no valid colour for the status. */
  readonly color?: string;
  readonly canEdit: boolean;
  readonly canDuplicate: boolean;
  readonly canDelete: boolean;
}

/**
 * What the Force reads from the ERP for one operation type (owner 2026-12-01: every TOP rule comes from Sankhya, never from the TOP's name).
 * `null` = the rule was not read: the Force then keeps its current estimate and lets Sankhya decide, never guesses. Meaning of each field
 * is recorded in docs/sankhya-spike.md (hasIpi = "has IPI"; addsIpiToTotal = "add IPI to the document total"; priceBase = the price the
 * ERP uses: sale price or a cost; sharedDifal = shared tax-differential calculation; alwaysRequiresRelease = release always required).
 */
export interface TopRule {
  readonly code: number;
  readonly hasIpi: boolean | null;
  readonly addsIpiToTotal: boolean | null;
  readonly priceBase: string | null;
  readonly bonus: boolean | null;
  readonly quote: boolean | null;
  readonly sharedDifal: boolean | null;
  readonly alwaysRequiresRelease: boolean | null;
}

export interface InstallationConfiguration {
  readonly schemaVersion: 1;
  readonly source: {
    readonly kind: ConfigurationSourceKind;
    readonly version: string;
    readonly syncedAt: IsoTimestamp;
    /** CFG-8: the bootstrap file this snapshot overlays, when `kind` is `sankhya`. */
    readonly base?: { readonly kind: 'bootstrap-file'; readonly version: string };
  };
  /** CFG-8: key path -> origin, for every bridge key actually read. Excluded `readAt` from the content hash. */
  readonly provenance?: Readonly<Record<string, ConfigurationProvenanceEntry>>;
  readonly erp?: {
    readonly orderStatusDisplay?: readonly OrderStatusDisplay[];
    /** D6b: display names of ERP release event codes (key = code as text). */
    readonly liberationEventLabels?: Readonly<Record<string, string>>;
    /** Confirm the note in the ERP after include + reread (CACSP.confirmarNota). Absent = off. NEEDS VALIDATION in the Sandbox. */
    readonly confirmAfterInclude?: boolean;
    /** Order stage rules; absent keys use `DEFAULT_ORDER_STAGE_RULES`. */
    readonly orderStage?: {
      readonly reviewEvents?: readonly { readonly event: number; readonly cascadeSequence?: number }[];
      readonly reviewSector?: string;
      readonly financialSector?: string;
      readonly finalRereadWindowHours?: number;
      /** Release events shown in both sectors of the release queue (PROPOSAL); absent = `DEFAULT_ORDER_STAGE_RULES`. */
      readonly bothSectorsEvents?: readonly number[];
    };
    /**
     * Release queue ("Aguardando liberação", docs/implementation/release-queue.md): which internal (`operations`) users see a sector's queue besides manager/admin (a seller never does, even when listed).
     * Key = sector name (`orderStage.reviewSector` / `financialSector`); value = Sankhya user codes (CODUSU = `account.external_user_id`).
     * Absent or empty = nobody but manager and admin sees any queue (deny by default).
     */
    readonly releaseQueue?: {
      readonly sectorUsers?: Readonly<Record<string, readonly number[]>>;
    };
  };
  readonly general: {
    readonly appMinimumVersion?: string;
    readonly enabled: boolean;
    readonly enabledCompanyCodes: readonly number[];
    /** Absent/null = not configured. When set it must be one of `enabledCompanyCodes`. */
    readonly defaultCompanyCode?: number | null;
  };
  readonly sales: {
    /** The default order TOP. When `eligibleOrderTopCodes` is present it must be one of them. */
    readonly orderTopCode: number | null;
    readonly eligibleOrderTopCodes?: readonly number[];
    readonly orderStockLocationCode?: number | null;
    /** D-O: value of the ERP "expedição" flag new orders are born with ('N' = not marked). Absent = 'N'. */
    readonly expedicaoDefault?: 'S' | 'N';
    readonly orderLayout?: OrderLayoutConfiguration;
    readonly quotationTopCode: number | null;
    readonly defaultNegotiationTypeCode: number | null;
    readonly negotiationTypes: readonly NegotiationType[];
    readonly orderBehavior: {
      readonly allowDraftWithoutPrice: boolean;
      readonly decimalQuantities?: boolean;
    };
    /** CFG-8 bridge keys (all optional, read from Sankhya). */
    readonly topAllowlist?: readonly number[];
    readonly negotiationTypeExclusions?: readonly number[];
    readonly quoteTopCodes?: readonly number[];
    /** Operation names of the enabled order TOPs, read from Sankhya at every configuration sync; never typed by hand. */
    readonly topLabels?: readonly { readonly code: number; readonly label: string }[];
    readonly skipConfirmationTopCodes?: readonly number[];
    /** Rules of each enabled order TOP, mirrored from the ERP (current version) at every configuration sync; never typed by hand. */
    readonly topRules?: readonly TopRule[];
    readonly confirmationBehavior: ConfirmationBehavior;
    /** Absent = the provisional 5/15/30 limits apply (Q11, `PROVISIONAL_DISCOUNT_AUTHORITY`). */
    readonly discountAuthority?: DiscountAuthorityConfiguration;
  };
  readonly customers: {
    readonly portfolioOwnership: { readonly strategy: PortfolioOwnershipStrategy };
    /** CFG-2, PROPOSED shape (U-10). */
    readonly accountSellerLinks: readonly AccountSellerLink[];
    readonly customerWithoutPriceTable: CustomerWithoutPriceTablePolicy;
    readonly creditFeatures: { readonly showCreditLimit: boolean };
    readonly historyDays?: number;
    readonly purchasedWindowDays?: number;
    /**
     * D-V: which ERP partners are mirrored as customers. Absent = the previous rule (flag CLIENTE only).
     * Column names are discovered in the ERP schema; a missing column fails the read closed.
     */
    readonly eligibility?: CustomerEligibility;
  };
  readonly products: {
    /** Raw usage codes that make an active product sellable. Empty = nothing is sellable. */
    readonly sellableUsageValues: readonly string[];
    readonly showInactive: boolean;
    readonly productWithoutPrice: { readonly visible: boolean; readonly orderable: boolean };
    /** Absent = no filter. `mode: 'enforced'` requires `validation: 'validated'`. */
    readonly mobilityFilter?: MobilityFilter;
  };
  readonly pricing: {
    readonly customerTableStrategy: 'customer_table';
    readonly fallbackStrategy: FallbackStrategy;
    readonly fallbackTableCode: number | null;
    readonly catalogReferenceTableCode: number | null;
    readonly missingPrice: 'no_price_state';
    /** Price tables the mirror reads. Absent = not configured. */
    readonly mobilePriceTableCodes?: readonly number[];
    /** Never used as a fallback by the domain; `active` requires `validation: 'validated'`. */
    readonly alternativeTable?: AlternativeTable;
  };
  readonly financial: {
    readonly showFinancialArea: boolean;
    readonly overdueTitles: boolean;
    readonly creditChecks: boolean;
  };
  readonly features: Readonly<Partial<Record<KnownFeatureFlag, boolean>> & Record<string, boolean>>;
}

/**
 * Conservative state used before any configuration exists: the installation is disabled, nothing
 * is sellable, nothing without a price is orderable, no fallback price table, no company enabled.
 */
export function defaultUnconfiguredConfiguration(): InstallationConfiguration {
  return {
    schemaVersion: 1,
    source: {
      kind: 'bootstrap-file',
      version: 'unconfigured',
      syncedAt: '1970-01-01T00:00:00.000Z',
    },
    general: { enabled: false, enabledCompanyCodes: [] },
    sales: {
      orderTopCode: null,
      quotationTopCode: null,
      defaultNegotiationTypeCode: null,
      negotiationTypes: [],
      orderBehavior: { allowDraftWithoutPrice: false },
      confirmationBehavior: 'disabled',
    },
    customers: {
      portfolioOwnership: { strategy: 'explicit_account_links' },
      accountSellerLinks: [],
      customerWithoutPriceTable: 'no_resolved_table',
      creditFeatures: { showCreditLimit: false },
    },
    products: {
      sellableUsageValues: [],
      showInactive: false,
      productWithoutPrice: { visible: false, orderable: false },
    },
    pricing: {
      customerTableStrategy: 'customer_table',
      fallbackStrategy: 'none',
      fallbackTableCode: null,
      catalogReferenceTableCode: null,
      missingPrice: 'no_price_state',
    },
    financial: { showFinancialArea: false, overdueTitles: false, creditChecks: false },
    features: {},
  };
}

export interface ConfigurationIssue {
  readonly code:
    | 'fallback_table_required'
    | 'fallback_table_unexpected'
    | 'default_negotiation_type_unknown'
    | 'default_negotiation_type_not_sellable'
    | 'duplicate_negotiation_type'
    | 'duplicate_account_seller_link'
    | 'account_seller_link_invalid_seller'
    | 'order_top_not_eligible'
    | 'duplicate_eligible_order_top'
    | 'default_company_not_enabled'
    | 'mobility_filter_enforced_unvalidated'
    | 'duplicate_mobile_price_table'
    | 'fallback_table_not_mobile'
    | 'catalog_reference_table_not_mobile'
    | 'alternative_table_active_unvalidated'
    | 'discount_authority_limit_invalid'
    | 'discount_authority_limits_not_ascending';
  readonly path: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Login name as typed: outer whitespace trimmed, NOTHING else (no case change, no domain, no e-mail rules). The ERP
 * user name is forwarded to the directory exactly like this; only LOCAL account matching and throttle keys lowercase it.
 */
export function normalizeUsername(username: string): string {
  return username.trim();
}

/** Internal-consistency checks of a configuration snapshot. Empty list = consistent. */
export function validateConfigurationConsistency(
  config: InstallationConfiguration,
): ConfigurationIssue[] {
  const issues: ConfigurationIssue[] = [];
  const { pricing, sales, customers } = config;

  if (pricing.fallbackStrategy === 'fixed_table' && pricing.fallbackTableCode === null) {
    issues.push({ code: 'fallback_table_required', path: 'pricing.fallbackTableCode' });
  }
  if (pricing.fallbackStrategy === 'none' && pricing.fallbackTableCode !== null) {
    issues.push({ code: 'fallback_table_unexpected', path: 'pricing.fallbackTableCode' });
  }

  const codes = sales.negotiationTypes.map((t) => t.code);
  if (new Set(codes).size !== codes.length) {
    issues.push({ code: 'duplicate_negotiation_type', path: 'sales.negotiationTypes' });
  }
  if (
    sales.defaultNegotiationTypeCode !== null &&
    !codes.includes(sales.defaultNegotiationTypeCode)
  ) {
    issues.push({
      code: 'default_negotiation_type_unknown',
      path: 'sales.defaultNegotiationTypeCode',
    });
  } else if (
    sales.defaultNegotiationTypeCode !== null &&
    sales.negotiationTypes.some((t) => t.code === sales.defaultNegotiationTypeCode && t.sellable === false)
  ) {
    issues.push({ code: 'default_negotiation_type_not_sellable', path: 'sales.defaultNegotiationTypeCode' });
  }

  if (customers.accountSellerLinks.some((l) => !Number.isSafeInteger(l.sellerCode) || l.sellerCode < 1)) {
    issues.push({ code: 'account_seller_link_invalid_seller', path: 'customers.accountSellerLinks' });
  }

  const linkKeys = customers.accountSellerLinks.map(
    (l) => `${normalizeEmail(l.accountEmail)}|${l.sellerCode}`,
  );
  if (new Set(linkKeys).size !== linkKeys.length) {
    issues.push({ code: 'duplicate_account_seller_link', path: 'customers.accountSellerLinks' });
  }

  const eligible = sales.eligibleOrderTopCodes;
  if (eligible !== undefined) {
    if (new Set(eligible).size !== eligible.length) {
      issues.push({ code: 'duplicate_eligible_order_top', path: 'sales.eligibleOrderTopCodes' });
    }
    if (sales.orderTopCode !== null && !eligible.includes(sales.orderTopCode)) {
      issues.push({ code: 'order_top_not_eligible', path: 'sales.orderTopCode' });
    }
  }

  const defaultCompany = config.general.defaultCompanyCode;
  if (
    defaultCompany !== undefined &&
    defaultCompany !== null &&
    !config.general.enabledCompanyCodes.includes(defaultCompany)
  ) {
    issues.push({ code: 'default_company_not_enabled', path: 'general.defaultCompanyCode' });
  }

  const filter = config.products.mobilityFilter;
  if (filter !== undefined && filter.mode === 'enforced' && filter.validation !== 'validated') {
    issues.push({
      code: 'mobility_filter_enforced_unvalidated',
      path: 'products.mobilityFilter.mode',
    });
  }

  const mobileTables = pricing.mobilePriceTableCodes;
  if (mobileTables !== undefined) {
    if (new Set(mobileTables).size !== mobileTables.length) {
      issues.push({ code: 'duplicate_mobile_price_table', path: 'pricing.mobilePriceTableCodes' });
    }
    if (pricing.fallbackTableCode !== null && !mobileTables.includes(pricing.fallbackTableCode)) {
      issues.push({ code: 'fallback_table_not_mobile', path: 'pricing.fallbackTableCode' });
    }
    if (
      pricing.catalogReferenceTableCode !== null &&
      !mobileTables.includes(pricing.catalogReferenceTableCode)
    ) {
      issues.push({
        code: 'catalog_reference_table_not_mobile',
        path: 'pricing.catalogReferenceTableCode',
      });
    }
  }

  const alt = pricing.alternativeTable;
  if (alt !== undefined && alt.active && alt.validation !== 'validated') {
    issues.push({
      code: 'alternative_table_active_unvalidated',
      path: 'pricing.alternativeTable.active',
    });
  }

  const authority = sales.discountAuthority;
  if (authority !== undefined) {
    const present: DecimalString[] = [];
    for (const level of DISCOUNT_AUTHORITY_LEVELS) {
      const limit = authority.limits[level];
      if (limit === null) continue;
      const valid = validateDiscountPercent(limit);
      if (valid.ok) present.push(valid.value);
      else issues.push({ code: 'discount_authority_limit_invalid', path: `sales.discountAuthority.limits.${level}` });
    }
    if (present.some((value, index) => index > 0 && compareDecimalStrings(present[index - 1] as DecimalString, value) > 0)) {
      issues.push({ code: 'discount_authority_limits_not_ascending', path: 'sales.discountAuthority.limits' });
    }
  }
  return issues;
}
