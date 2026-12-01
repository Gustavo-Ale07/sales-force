import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  codeInt,
  named,
  paginated,
  paginationQueryShape,
  queryBoolean,
  queryInt,
  queryIntList,
  querySearch,
} from './primitives.js';

export const CustomerSortSchema = named('CustomerSort', z.enum(['name', '-name', 'code', '-code']));

export const CustomersQuerySchema = z.object({
  search: querySearch().optional(),
  sellerCode: queryInt(0).optional(),
  /** Several sellers at once (additive; `sellerCode` keeps working). */
  sellerCodes: queryIntList(50).optional(),
  hasPriceTable: queryBoolean().optional(),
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
});
export type CustomerLettersQuery = z.infer<typeof CustomerLettersQuerySchema>;

export const CustomerLettersResponseSchema = named(
  'CustomerLettersResponse',
  z.object({ letters: z.array(z.object({ letter: z.string(), count: z.number().int().min(1) })) }),
);
export type CustomerLettersResponse = z.infer<typeof CustomerLettersResponseSchema>;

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
