import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  codeInt,
  named,
  paginated,
  paginationQueryShape,
  queryBoolean,
  queryDate,
  queryInt,
  queryIntList,
  querySearch,
} from './primitives.js';

export const CustomerSortSchema = named('CustomerSort', z.enum(['name', '-name', 'code', '-code']));

/**
 * Purchase segments (cards at the top of the list; each one is also a filter). Computed on the server from the mirrored orders and
 * the monthly purchase totals, dates in America/Sao_Paulo: `month` bought in the current month; `week` since Monday of this week;
 * `today`; `no_orders_30d` bought before but not in the last 30 days; `never` never bought.
 */
export const CustomerSegmentSchema = named('CustomerSegment', z.enum(['month', 'week', 'today', 'no_orders_30d', 'never']));
export type CustomerSegment = z.infer<typeof CustomerSegmentSchema>;

/** Extra list filters (button Filtro), shared by the list, the A-Z index and the segment counts. All additive and optional. */
const customerExtraFilters = {
  segment: CustomerSegmentSchema.optional(),
  /** Pessoa física (`F`) or jurídica (`J`). */
  personType: z.enum(['F', 'J']).optional(),
  /** Região: UF of the customer (2 letters). */
  state: z.string().trim().length(2).transform((v) => v.toUpperCase()).optional(),
  /** Cidade: exact, accent/case-insensitive. */
  city: z.string().trim().min(1).max(80).optional(),
  /** Financeiro: `overdue` = has at least one overdue title (only where the installation shows overdue titles). */
  financial: z.enum(['overdue']).optional(),
  /** Situação (owner 2026-12-15), several at once: `overdue` has an overdue title, `current` has none, `no_seller` has no seller. */
  situations: z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(['overdue', 'current', 'no_seller'])).min(1).max(3))
    .optional(),
  /**
   * Vendas (owner 2026-12-15): `bought` / `not_bought` in the period `purchaseFrom`..`purchaseTo` (both required, a purchase is a sent
   * sale order that is not a quote, or an invoice); `idle_6m` has no purchase in the last six months (and needs no period).
   */
  purchase: z.enum(['bought', 'not_bought', 'idle_6m']).optional(),
  purchaseFrom: queryDate().optional(),
  purchaseTo: queryDate().optional(),
  /** Grupo: the group of the customer's seller (as the management panel groups the sellers), several at once. */
  groupCodes: queryIntList(50).optional(),
  /** Column filters of the list header (inclusive code range, name contains). */
  codeFrom: queryInt(0).optional(),
  codeTo: queryInt(0).optional(),
  nameContains: querySearch().optional(),
};

export const CustomersQuerySchema = z.object({
  search: querySearch().optional(),
  sellerCode: queryInt(0).optional(),
  /** Several sellers at once (additive; `sellerCode` keeps working). */
  sellerCodes: queryIntList(50).optional(),
  hasPriceTable: queryBoolean().optional(),
  ...customerExtraFilters,
  /** Initial of the name for the A-Z index: a letter A-Z (accents folded) or `#` for any other start. */
  initial: z.string().regex(/^[A-Z#]$/).optional(),
  sort: CustomerSortSchema.default('name'),
  ...paginationQueryShape,
});
export type CustomersQuery = z.infer<typeof CustomersQuerySchema>;

/** Same filters as the list (without paging, sort and initial): the count per initial letter, for the A-Z index. */
export const CustomerLettersQuerySchema = z.object({
  search: querySearch().optional(),
  sellerCode: queryInt(0).optional(),
  /** Several sellers at once (additive; `sellerCode` keeps working). */
  sellerCodes: queryIntList(50).optional(),
  hasPriceTable: queryBoolean().optional(),
  ...customerExtraFilters,
});
export type CustomerLettersQuery = z.infer<typeof CustomerLettersQuerySchema>;

export const CustomerLettersResponseSchema = named(
  'CustomerLettersResponse',
  z.object({ letters: z.array(z.object({ letter: z.string(), count: z.number().int().min(1) })) }),
);
export type CustomerLettersResponse = z.infer<typeof CustomerLettersResponseSchema>;

/** Counts of the cards: same scope, search and seller filters as the list, ignoring `segment`. `total` = every visible customer. */
export const CustomerSegmentsQuerySchema = z.object({
  search: querySearch().optional(),
  sellerCode: queryInt(0).optional(),
  sellerCodes: queryIntList(50).optional(),
  hasPriceTable: queryBoolean().optional(),
  personType: customerExtraFilters.personType,
  state: customerExtraFilters.state,
  city: customerExtraFilters.city,
  financial: customerExtraFilters.financial,
  situations: customerExtraFilters.situations,
  purchase: customerExtraFilters.purchase,
  purchaseFrom: customerExtraFilters.purchaseFrom,
  purchaseTo: customerExtraFilters.purchaseTo,
  groupCodes: customerExtraFilters.groupCodes,
  codeFrom: customerExtraFilters.codeFrom,
  codeTo: customerExtraFilters.codeTo,
  nameContains: customerExtraFilters.nameContains,
});
export type CustomerSegmentsQuery = z.infer<typeof CustomerSegmentsQuerySchema>;

export const CustomerSegmentsResponseSchema = named(
  'CustomerSegmentsResponse',
  z.object({
    total: z.number().int().min(0),
    month: z.number().int().min(0),
    week: z.number().int().min(0),
    today: z.number().int().min(0),
    noOrders30d: z.number().int().min(0),
    never: z.number().int().min(0),
  }),
);
export type CustomerSegmentsResponse = z.infer<typeof CustomerSegmentsResponseSchema>;

/** What the Clientes filters offer: the seller groups seen from the caller's scope (empty for a seller, who has one). */
export const CustomerFilterOptionsSchema = named(
  'CustomerFilterOptions',
  z.object({ groups: z.array(z.object({ code: z.number().int(), name: z.string() })) }),
);
export type CustomerFilterOptions = z.infer<typeof CustomerFilterOptionsSchema>;

/**
 * Registry data of the customer as the ERP records it, for the order PDF (spike §9.70). Every field is `null` when the ERP holds
 * nothing for it; `mobile` stays `null` until a validated ERP column exists. Never cost, margin or any restricted data (P-20).
 */
export const CustomerRegistrySchema = named(
  'CustomerRegistry',
  z.object({
    postalCode: z.string().nullable(),
    street: z.string().nullable(),
    number: z.string().nullable(),
    complement: z.string().nullable(),
    neighborhood: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    mobile: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
);
export type CustomerRegistry = z.infer<typeof CustomerRegistrySchema>;

export const CustomerListItemSchema = named(
  'CustomerListItem',
  z.object({
    code: codeInt(),
    name: z.string(),
    tradeName: z.string().nullable(),
    document: z.string().nullable(),
    active: z.boolean(),
    /** Blocked flag as mirrored; its business meaning is configuration/rule territory. */
    blocked: z.boolean(),
    sellerCode: codeInt().nullable(),
    sellerName: z.string().nullable(),
    /** `null` = the customer has no price table of its own. */
    priceTableCode: codeInt().nullable(),
    /**
     * Read-only financial hint (D-I): the customer has at least one overdue title. Only ever `true` when the installation shows
     * the financial area and overdue titles; absent/false otherwise. Information only: it never blocks a sale.
     */
    overdue: z.boolean().optional(),
    /** Additive: `F`/`J` as mirrored; `null`/absent when unknown. */
    personType: z.enum(['F', 'J']).nullable().optional(),
    city: z.string().nullable().optional(),
    state: z.string().nullable().optional(),
    /** Fingerprint of the mirrored phone and e-mail: the app sends it back as `baseContactVersion` to detect an edit made over a stale copy. */
    contactVersion: z.string().optional(),
    /** Additive (sync-protocol: optional field, no version bump): registry data for the order PDF; absent from older servers. */
    registry: CustomerRegistrySchema.optional(),
    /**
     * Additive: code of the customer's default carrier. `null` until a validated ERP source exists (spike §9.70).
     */
    defaultCarrierCode: z.string().nullable().optional(),
  }),
);
export type CustomerListItem= z.infer<typeof CustomerListItemSchema>;

export const CustomersResponseSchema = paginated('CustomersResponse', CustomerListItemSchema);
export type CustomersResponse = z.infer<typeof CustomersResponseSchema>;

export const CustomerPathSchema = z.object({ code: queryInt(0) });

export const CustomerDetailSchema = named(
  'CustomerDetail',
  CustomerListItemSchema.extend({
    priceTableName: z.string().nullable(),
    /** Table that actually applies to this customer per configuration; `null` = no resolved table. */
    resolvedPriceTable: z
      .object({ code: codeInt(), source: z.enum(['customer', 'fallback']) })
      .nullable(),
    /** Only present when the installation configuration enables showing credit limits. */
    creditLimit: DecimalStringSchema.nullable(),
    /** Monthly credit limit as reported by the ERP; same flag as `creditLimit`; `null` = not shown or not reported. */
    monthlyCreditLimit: DecimalStringSchema.nullable(),
    syncedAt: IsoTimestampSchema,
  }),
);
export type CustomerDetail = z.infer<typeof CustomerDetailSchema>;

const DueDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CustomerFinancialTitleSchema = named(
  'CustomerFinancialTitle',
  z.object({
    nufin: codeInt(),
    /** Sales document number the title came from, when any. */
    documentNumber: codeInt().nullable(),
    dueDate: DueDateSchema,
    amount: DecimalStringSchema,
    /** Amount still open (amount - already paid). */
    balance: DecimalStringSchema,
    /** Due date before today (America/Sao_Paulo); always `false` when the installation does not show overdue titles. */
    overdue: z.boolean(),
  }),
);
export type CustomerFinancialTitle = z.infer<typeof CustomerFinancialTitleSchema>;

export const CustomerFinancialSummarySchema = z.object({
  openCount: z.number().int().nonnegative(),
  openAmount: DecimalStringSchema,
  /** `null` when the installation does not show overdue titles. */
  overdueCount: z.number().int().nonnegative().nullable(),
  overdueAmount: DecimalStringSchema.nullable(),
  oldestOverdueDueDate: DueDateSchema.nullable(),
});

/**
 * Read-only financial information of one customer (D-I): mirrored from the ERP, never blocks a sale. Credit limits only when the
 * installation shows them (`customers.creditFeatures.showCreditLimit`).
 */
export const CustomerFinancialSchema = named(
  'CustomerFinancial',
  z.object({
    customerCode: codeInt(),
    creditLimit: DecimalStringSchema.nullable(),
    monthlyCreditLimit: DecimalStringSchema.nullable(),
    blocked: z.boolean(),
    blockReason: z.string().nullable(),
    situation: z.string().nullable(),
    summary: CustomerFinancialSummarySchema,
    titles: z.array(CustomerFinancialTitleSchema),
    /** When the ERP information was last read (latest title sync, else the customer sync). */
    checkedAt: IsoTimestampSchema,
  }),
);
export type CustomerFinancial = z.infer<typeof CustomerFinancialSchema>;
