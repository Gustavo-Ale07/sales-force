import { z } from 'zod';
import { PriceTablePricesQuerySchema } from './catalog.js';
import { DecimalStringSchema, IsoTimestampSchema, codeInt, named, queryInt } from './primitives.js';

/**
 * PRICEVER-1 (owner rule 2026-12-01). A customer is bound to a price TABLE in Sankhya; Sankhya picks the version by validity. The
 * Force can pin one customer to an older VERSION until a date (end of that day, Brasilia). Force-only data (never written to the ERP);
 * only manager and administrator read or change it. After the date the customer is back to the current version, evaluated by the server.
 */

export const CustomerPriceVersionPathSchema = z.object({ code: queryInt(0) });

/** A version of the customer's table, labelled by its validity date. */
export const PriceVersionOptionSchema = named(
  'PriceVersionOption',
  z.object({
    versionId: z.number().int(),
    /** Start of the validity of the version, UTC instant. */
    effectiveFrom: IsoTimestampSchema,
    /** Calendar day of the validity in Brasilia, `YYYY-MM-DD`. */
    effectiveFromDate: z.iso.date(),
    /** pt-BR label, e.g. `Vigência 17/08/2026`. */
    label: z.string(),
    /** True for the version Sankhya uses today ("Vigente"). */
    current: z.boolean(),
  }),
);
export type PriceVersionOption = z.infer<typeof PriceVersionOptionSchema>;

/** The stored choice. Kept after it expires (`active: false`) so the manager sees what lapsed; it has no effect then. */
export const CustomerPriceVersionSelectionSchema = named(
  'CustomerPriceVersionSelection',
  z.object({
    versionId: z.number().int(),
    /** Last day it applies, `YYYY-MM-DD` (Brasilia), inclusive. */
    validUntil: z.iso.date(),
    /** Last instant it applies (23:59:59.999 Brasilia of `validUntil`). */
    validUntilAt: IsoTimestampSchema,
    /** True while the choice still applies (server clock). */
    active: z.boolean(),
    /** Optimistic concurrency counter; send it back as `expectedVersion`. */
    version: z.number().int().min(1),
    updatedAt: IsoTimestampSchema,
    updatedByName: z.string().nullable(),
  }),
);
export type CustomerPriceVersionSelection = z.infer<typeof CustomerPriceVersionSelectionSchema>;

/** `GET /customers/{code}/price-version` and the result of `PUT`. */
export const CustomerPriceVersionSchema = named(
  'CustomerPriceVersion',
  z.object({
    customerCode: codeInt(),
    /** The customer's resolved price table; null when it has none (then there is nothing to choose). */
    tableCode: codeInt().nullable(),
    tableName: z.string().nullable(),
    /** Versions of that table already in force, newest first. Empty when there is no table. */
    options: z.array(PriceVersionOptionSchema),
    /** The stored choice, or null = "Vigente" (default). */
    selection: CustomerPriceVersionSelectionSchema.nullable(),
    /** What prices use right now. */
    effectiveVersionId: z.number().int().nullable(),
    effectiveSource: z.enum(['chosen', 'current']),
  }),
);
export type CustomerPriceVersion = z.infer<typeof CustomerPriceVersionSchema>;

/**
 * `PUT /customers/{code}/price-version`. `versionId` and `validUntil` are both set (choose) or both null (back to "Vigente",
 * removes the choice). `validUntil` is today or later (Brasilia); `versionId` must belong to the customer's table and already be in force.
 * `expectedVersion` is the `selection.version` read before (null when there was no choice); a stale value is 409.
 */
export const UpdateCustomerPriceVersionRequestSchema = named(
  'UpdateCustomerPriceVersionRequest',
  z.strictObject({
    versionId: z.number().int().nullable(),
    validUntil: z.iso.date().nullable(),
    expectedVersion: z.number().int().min(1).nullable(),
  }),
);
export type UpdateCustomerPriceVersionRequest = z.infer<typeof UpdateCustomerPriceVersionRequestSchema>;

/* ---------- sync of the exception prices (seller app; offline) ---------- */

/** One customer of the caller's scope with an ACTIVE choice. Customers without one are absent (they use the table prices). */
export const PriceExceptionSchema = named(
  'PriceException',
  z.object({
    customerCode: codeInt(),
    tableCode: codeInt(),
    versionId: z.number().int(),
    /** Last day it applies, `YYYY-MM-DD` (Brasilia). */
    validUntil: z.iso.date(),
    /** Last instant it applies; the device stops using these prices after it (the server revalidates on submit). */
    validUntilAt: IsoTimestampSchema,
  }),
);
export type PriceException = z.infer<typeof PriceExceptionSchema>;

/** `GET /price-exceptions`: active choices of customers inside the caller's scope. Carries no manager-only data (no author, no history). */
export const PriceExceptionsResponseSchema = named(
  'PriceExceptionsResponse',
  z.object({ items: z.array(PriceExceptionSchema), serverTime: IsoTimestampSchema }),
);
export type PriceExceptionsResponse = z.infer<typeof PriceExceptionsResponseSchema>;

export const PriceExceptionPricesPathSchema = z.object({ versionId: queryInt(0) });
export const PriceExceptionPricesQuerySchema = PriceTablePricesQuerySchema;
export type PriceExceptionPricesQuery = z.infer<typeof PriceExceptionPricesQuerySchema>;

/** `GET /price-exceptions/{versionId}/prices`: list prices of one chosen version (the same item shape as the table prices). */
export const PriceExceptionPricesResponseSchema = named(
  'PriceExceptionPricesResponse',
  z.object({
    tableCode: codeInt(),
    versionId: z.number().int(),
    effectiveFrom: IsoTimestampSchema,
    items: z.array(z.object({ productCode: codeInt(), unitPrice: DecimalStringSchema })),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    total: z.number().int().min(0),
  }),
);
export type PriceExceptionPricesResponse = z.infer<typeof PriceExceptionPricesResponseSchema>;
