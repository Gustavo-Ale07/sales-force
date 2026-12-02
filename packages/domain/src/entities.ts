import type { DecimalString } from './money.js';

/**
 * Sales Force-shaped entities. No ERP table or column names appear here: the integration
 * package maps ERP data into these shapes (P-02, ARCH-1).
 */

/** ISO-8601 timestamp string, e.g. `2026-01-31T12:00:00.000Z`. Domain code never reads the clock. */
export type IsoTimestamp = string;
/** ISO-8601 calendar date, e.g. `2026-01-31`. */
export type IsoDate = string;

/** `technical` (ROLE-1) is a platform-operation profile: not an `admin`, no commercial scope. `operations` (owner ruling 2026-11-23, option A) is internal staff of Pedidos/Financeiro: web only, release queue only, no commercial scope. */
export type AccountRole = 'admin' | 'manager' | 'seller' | 'technical' | 'operations';
export const ACCOUNT_ROLES: readonly AccountRole[] = ['admin', 'manager', 'seller', 'technical', 'operations'];

export interface Seller {
  readonly code: number;
  readonly name: string;
  readonly active: boolean;
  /** ERP seller field: the seller's general discount ceiling (percent decimal text). Absent = none registered. */
  readonly maxDiscountPercent?: DecimalString;
}

/**
 * The installation parameters the manager registers INSIDE the ERP (AD_FORCECFG; first row only). The Force never stores or edits
 * them. A null field = not filled in: the default applies (see `resolveForceConfig`).
 */
export interface ForceConfig {
  readonly id: number;
  readonly daysWithoutSync: number | null;
  readonly defaultPriceTableCode: number | null;
}

/**
 * One discount rule of a seller registered inside the ERP (AD_FORCELIMDESC). `productCode` filled = a product rule; only
 * `groupCode` = a group rule; a row with neither (or without a seller) is not a rule the Force can apply.
 */
export interface ForceDiscountLimit {
  readonly configId: number;
  readonly seq: number;
  readonly sellerCode: number | null;
  readonly groupCode: number | null;
  readonly productCode: number | null;
  readonly percent: DecimalString;
}

/**
 * The official ERP user -> seller relation (the user's own seller registration). Identity is the stable user code, never a
 * name or e-mail; `sellerCode` is `null` when the user has no seller. No personal data, credential or permission here.
 */
export interface DirectoryUser {
  readonly code: number;
  readonly sellerCode: number | null;
  /** TSIUSU.CODGRUPO (the ERP user group); `null` when absent/0. Decides the manager role at login (owner ruling 2026-12-02). */
  readonly groupCode: number | null;
}

/**
 * A carrier (transportadora) mirrored from the ERP partner registry. Only the code, a display name and the active flag:
 * no document number or other personal data.
 */
export interface Carrier {
  readonly code: number;
  readonly name: string;
  readonly active: boolean;
}

/** A city of the ERP address registry. `uf` is the two-letter state abbreviation (resolved from the state table by the adapter). */
export interface City {
  readonly code: number;
  readonly name: string;
  readonly uf: string;
  /** Fiscal municipality code (IBGE) when the source has it. */
  readonly ibge: string | null;
}

/** A neighborhood (bairro) of the ERP address registry. Not linked to a city in the source. */
export interface Neighborhood {
  readonly code: number;
  readonly name: string;
}

/** A street (logradouro) of the ERP address registry. `kind` is the free-text type of the street (rua, avenida...) when present. */
export interface Street {
  readonly code: number;
  readonly name: string;
  readonly kind: string | null;
}

/**
 * One postal code (CEP) of the ERP registry: the city, neighborhood and street it points to. `cep` is the 8-digit code as an
 * integer (leading zeros are restored with `padStart(8, '0')`); a link the ERP leaves empty is 0.
 */
export interface PostalCodeEntry {
  readonly cep: number;
  readonly cityCode: number;
  readonly neighborhoodCode: number;
  readonly streetCode: number;
}

/**
 * Registry data of a partner as the ERP records it (spike §9.70). Every field is `null` when the ERP holds nothing; text is
 * trimmed, never invented. No mobile phone and no default carrier exist in the validated ERP columns, so neither is here.
 */
export interface CustomerRegistryData {
  readonly postalCode: string | null;
  /** "TYPE NAME" when the ERP stores a street type, else the name. */
  readonly street: string | null;
  readonly number: string | null;
  readonly complement: string | null;
  readonly neighborhood: string | null;
  readonly city: string | null;
  /** Two-letter state abbreviation. */
  readonly state: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}

export interface Customer {
  readonly code: number;
  /** Registry data read from the ERP partner; absent when the source did not provide it (fake datasets). */
  readonly registry?: CustomerRegistryData;
  readonly name: string;
  readonly tradeName: string | null;
  readonly document: string | null;
  readonly active: boolean;
  /** Blocked flag as mirrored; its business meaning is configuration/rule territory, not decided here. */
  readonly blocked: boolean;
  /** Seller recorded on the customer, if any. */
  readonly sellerCode: number | null;
  /** `null` means the customer has no price table of its own ("no resolved table" unless a fallback applies). */
  readonly priceTableCode: number | null;
  readonly creditLimit: DecimalString | null;
  /** Monthly credit limit as reported (read-only financial information, D-I). Absent/null = not reported. */
  readonly monthlyCreditLimit?: DecimalString | null;
  /** Free-text reason recorded with the block at the source, shown as information only (D-I). */
  readonly blockReason?: string | null;
  /** Situation code as reported by the source (raw, informational). */
  readonly situation?: string | null;
  /**
   * Raw partner columns the eligibility rule (D-V) may test (e.g. CLIENTE, CLASSIFICMS). Filled only by the fake
   * gateway dataset; the real gateway applies the rule at the source and never delivers it.
   */
  readonly sourceAttributes?: Readonly<Record<string, string | null>>;
}

export interface ProductGroup {
  readonly code: number;
  readonly name: string;
  /** Parent group code; null for a top-level group (the ERP root sentinel is never a parent code). */
  readonly parentCode: number | null;
  /** Hierarchy degree as recorded by the ERP (1 = top level). */
  readonly degree: number;
  /** Analytic flag as recorded (the group itself holds products). */
  readonly analytic: boolean;
  readonly active: boolean;
}

export interface Product {
  readonly code: number;
  readonly description: string;
  readonly active: boolean;
  /** Raw usage code as mirrored. Whether it makes the product sellable is decided by configuration only. */
  readonly usageCode: string | null;
  readonly groupCode: number | null;
  /** Raw value of the installation-configured mobility source field; undefined = not requested, null = blank. */
  readonly mobilityCode?: string | null;
  readonly unit: string;
  readonly brand: string | null;
  readonly reference: string | null;
  /** ERP IPI code pointing to a mirrored rate; undefined = not requested, null = none. Display estimate only (D-D). */
  readonly ipiCode?: number | null;
  /** Selling step (ERP product minimum-group field): quantities are multiples of it. undefined = not requested, null = none (step 0.01). */
  readonly quantityStep?: string | null;
  /**
   * Discount ceiling registered on the ERP product (percent, `0..100`, registered on the ERP product). undefined = not requested,
   * null = no limit registered (no warning). Sankhya is the only source: never a literal or a configuration value.
   * Not cost nor margin (P-20): it is a commercial policy value shown to every authorized profile.
   */
  readonly maxDiscountPercent?: string | null;
  /** Barcode (EAN) of the product as registered in the ERP. undefined = not requested, null = none. Not restricted data. */
  readonly barcode?: string | null;
}

export interface PriceTable {
  readonly code: number;
  readonly name: string;
  readonly active: boolean;
  readonly originTableCode: number | null;
  readonly percent: DecimalString | null;
}

export interface PriceTableVersion {
  readonly versionId: number;
  readonly tableCode: number;
  readonly effectiveFrom: IsoTimestamp;
}

/**
 * Price state of a product in a table version.
 * - `priced`: a row exists with a value above zero.
 * - `zero`: a row exists and is explicitly zero (kept distinct from no price).
 * - `none`: no row / no table / no version. Missing price is never treated as 0.
 */
export type ListPriceState = 'priced' | 'zero' | 'none';
export const LIST_PRICE_STATES: readonly ListPriceState[] = ['priced', 'zero', 'none'];

export interface ListPrice {
  readonly versionId: number;
  readonly productCode: number;
  readonly unitPrice: DecimalString;
}

export type NoPriceReason = 'no_resolved_table' | 'no_effective_version' | 'no_price_row';

export type ResolvedPrice =
  | {
      readonly state: 'priced';
      readonly unitPrice: DecimalString;
      readonly tableCode: number;
      readonly versionId: number;
    }
  | {
      readonly state: 'zero';
      readonly unitPrice: DecimalString;
      readonly tableCode: number;
      readonly versionId: number;
    }
  | {
      readonly state: 'none';
      readonly reason: NoPriceReason;
      readonly tableCode: number | null;
      readonly versionId: number | null;
    };

/** Type only (financial area is out of the slice's rules). Shape is provisional. */
export interface FinancialTitle {
  readonly id: string;
  readonly customerCode: number;
  readonly dueDate: IsoDate;
  readonly openAmount: DecimalString;
}

export interface OrderItem {
  readonly lineNo: number;
  readonly productCode: number;
  readonly productDescription: string;
  readonly unit: string;
  readonly quantity: DecimalString;
  /** `null` when the price state is `none`. */
  readonly unitListPrice: DecimalString | null;
  readonly priceState: ListPriceState;
  readonly priceTableCode: number | null;
  readonly priceVersionId: number | null;
  /** Percentage discount on the list price, `"0"` when none. Whether it needs approval is not decided here (P-10; R35/R36). */
  readonly discountPercent: DecimalString;
  /** Estimate from the list price with the line discount; `null` when the price state is `none`. */
  readonly estimatedLineTotal: DecimalString | null;
}
