import { z } from 'zod';

/**
 * Shared building blocks. Every schema that should appear as a reusable OpenAPI component is
 * registered with `named(id, schema)`; the OpenAPI builder resolves them into `components.schemas`.
 * The registry is local (not Zod's global registry) so importing the package has no global side effect.
 */
export const schemaRegistry = z.registry<{ id: string }>();
const usedIds = new Set<string>();

export function named<T extends z.ZodType>(id: string, schema: T): T {
  if (usedIds.has(id)) throw new Error(`Duplicate contract schema id: ${id}`);
  if (schemaRegistry.has(schema))
    throw new Error(`Schema instance already registered; cannot also name it ${id}`);
  usedIds.add(id);
  schemaRegistry.add(schema, { id });
  return schema;
}

/** Decimal values (money, quantities, prices) always travel as plain decimal strings (DATA-3). */
export const DecimalStringSchema = named(
  'DecimalString',
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, 'Expected a plain non-negative decimal string')
    .max(40)
    .meta({
      description: 'Plain decimal string (no sign, exponent or separators). Never a JSON number.',
    }),
);

/** ISO-8601 timestamp. Server-generated values always use UTC (`Z`). */
export const IsoTimestampSchema = named('IsoTimestamp', z.iso.datetime({ offset: true }));

/** Integer business code mirrored from the ERP (seller, customer, product, table...). */
export const codeInt = (): z.ZodNumber => z.number().int().min(0);
/** A seller code (Sankhya CODVEND) used to GRANT access: >= 1; 0 is the "no seller" placeholder, never a seller. */
export const sellerCodeInt = (): z.ZodNumber => z.number().int().min(1);

export const UuidSchema = z.uuid();

/* ---------- query-string helpers (values arrive as strings) ---------- */

export const queryInt = (min: number, max?: number): z.ZodCoercedNumber => {
  const base = z.coerce.number().int().min(min);
  return (max === undefined ? base : base.max(max)) as z.ZodCoercedNumber;
};

/** `true`/`false` literal strings; never `z.coerce.boolean()` (which treats "false" as true). */
export const queryBoolean = () => z.enum(['true', 'false']).transform((v) => v === 'true');

export const querySearch = () => z.string().trim().min(1).max(100);

/** A non-negative amount typed in a column filter (`1234.50`): at most 12 digits and 2 decimals, never a float. */
export const queryDecimalFilter = () => z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Expected a non-negative amount');

/** Calendar date `YYYY-MM-DD` (no time, no zone): the server reads it in the business time zone. */
export const queryDate = () => z.iso.date();

/**
 * Comma-separated list of non-negative integers (`?productCodes=12,34`): one plain string on the wire, so it
 * survives every client and proxy the same way. Duplicates are dropped, order is kept.
 */
export const queryIntList = (max: number) =>
  z
    .string()
    .regex(/^\d+(,\d+)*$/, 'Expected comma-separated integers')
    .transform((value) => [...new Set(value.split(',').map(Number))])
    .pipe(z.array(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)).min(1).max(max));

/** Comma-separated UUIDs (at most `max`, duplicates dropped, order kept). */
export const queryUuidList = (max: number) =>
  z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.uuid()).min(1).max(max));

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

/** Fields shared by every paginated list query. */
export const paginationQueryShape = {
  page: queryInt(1).default(1),
  pageSize: queryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
};

/** Pagination envelope `{items,page,pageSize,total}`. */
export function paginated<T extends z.ZodType>(id: string, item: T) {
  return named(
    id,
    z.object({
      items: z.array(item),
      page: z.number().int().min(1),
      pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE),
      total: z.number().int().min(0),
    }),
  );
}
