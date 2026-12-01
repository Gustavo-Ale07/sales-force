import { z } from 'zod';
import {
  DecimalStringSchema,
  MAX_PAGE_SIZE,
  codeInt,
  named,
  paginationQueryShape,
  queryBoolean,
  queryInt,
  queryIntList,
  querySearch,
} from './primitives.js';

/** Most groups one product list filter can name at once. */
export const MAX_PRODUCT_GROUP_FILTER = 50;

/** `priced`: row with a value above zero. `zero`: explicit zero row. `none`: no row/table/version. */
export const ListPriceStateSchema = named('ListPriceState', z.enum(['priced', 'zero', 'none']));
export type ListPriceState = z.infer<typeof ListPriceStateSchema>;

export const NoPriceReasonSchema = named(
  'NoPriceReason',
  z.enum(['no_resolved_table', 'no_effective_version', 'no_price_row']),
);
export type NoPriceReason = z.infer<typeof NoPriceReasonSchema>;

/**
 * List price of a product in the price context of the request. Missing price is never 0: it is
 * `state: 'none'` with a reason. List price is not the final transactional price (the ERP decides).
 */
export const ListPriceContextSchema = named(
  'ListPriceContext',
  z.discriminatedUnion('state', [
    z.object({
      state: z.literal('priced'),
      unitPrice: DecimalStringSchema,
      tableCode: codeInt(),
      versionId: codeInt(),
      noPriceReason: z.null(),
    }),
    z.object({
      state: z.literal('zero'),
      unitPrice: DecimalStringSchema,
      tableCode: codeInt(),
      versionId: codeInt(),
      noPriceReason: z.null(),
    }),
    z.object({
      state: z.literal('none'),
      unitPrice: z.null(),
      tableCode: codeInt().nullable(),
      versionId: codeInt().nullable(),
      noPriceReason: NoPriceReasonSchema,
    }),
  ]),
);
export type ListPriceContext = z.infer<typeof ListPriceContextSchema>;

/** Which price table the prices of a response were resolved against. */
export const PriceContextSchema = named(
  'PriceContext',
  z.object({
    /** Customer the context was resolved for; `null` = catalog reference table. */
    customerCode: codeInt().nullable(),
    tableCode: codeInt().nullable(),
    tableName: z.string().nullable(),
    source: z.enum(['customer', 'fallback', 'catalog_reference', 'none']),
  }),
);
export type PriceContext = z.infer<typeof PriceContextSchema>;

/* ---------- product groups ---------- */

export const ProductGroupSchema = named(
  'ProductGroup',
  z.object({
    code: codeInt(),
    name: z.string(),
    /** `null` = top level of the cascade (Grupo). */
    parentCode: codeInt().nullable(),
    /** Level as the ERP reports it (1 = Grupo); the cascade itself follows `parentCode`. */
    degree: z.number().int().min(1),
    /** The next level (Subgrupo / Linha) has options under this group. */
    hasChildren: z.boolean(),
    /** This group plus all descendants (hidden ones too), ascending: the codes `GET /products?group=` matches. Offline filter set. */
    subtreeCodes: z.array(codeInt()),
  }),
);
export type ProductGroup= z.infer<typeof ProductGroupSchema>;

export const ProductGroupsResponseSchema = named(
  'ProductGroupsResponse',
  z.object({
    items: z.array(ProductGroupSchema),
    /** `false` = the hierarchy is not mirrored yet: a flat list, no parent/child. */
    hierarchical: z.boolean(),
    /** Some product has no group: the filter offers "Sem grupo" (the `group` query value `0`). */
    hasUngrouped: z.boolean(),
  }),
);
export type ProductGroupsResponse = z.infer<typeof ProductGroupsResponseSchema>;

/* ---------- carriers ---------- */

/** An active carrier (transportadora) the seller may choose on an order (D-C). Code and name only. */
export const CarrierSchema = named('Carrier', z.object({ code: codeInt(), name: z.string() }));
export type Carrier = z.infer<typeof CarrierSchema>;

export const CarriersResponseSchema = named('CarriersResponse', z.object({ items: z.array(CarrierSchema) }));
export type CarriersResponse = z.infer<typeof CarriersResponseSchema>;

/* ---------- products ---------- */

export const ProductSortSchema = named(
  'ProductSort',
  z.enum(['description', '-description', 'code', '-code']),
);

export const ProductsQuerySchema = z.object({
  search: querySearch().optional(),
  group: queryInt(0).optional(),
  /** Several groups at once (`?groups=10,20`, `0` = "Sem grupo"); each includes its descendants. Wins over `group` when both come. */
  groups: queryIntList(MAX_PRODUCT_GROUP_FILTER).optional(),
  sellable: queryBoolean().optional(),
  /** When present, prices are resolved for this customer's price table; otherwise the catalog reference table. */
  customerCode: queryInt(0).optional(),
  sort: ProductSortSchema.default('description'),
  ...paginationQueryShape,
});
export type ProductsQuery = z.infer<typeof ProductsQuerySchema>;

/* ---------- product image (source-agnostic; bytes are never in JSON) ---------- */

export const ProductImageVariantSchema = named('ProductImageVariant', z.enum(['thumb', 'full']));
export type ProductImageVariant = z.infer<typeof ProductImageVariantSchema>;

/** Largest accepted value of an image `version` (opaque token; also the base of the HTTP ETag). */
export const MAX_PRODUCT_IMAGE_VERSION_LENGTH = 128;

/**
 * Metadata of a product image. The bytes are served by `GET /products/{code}/image` (never inlined in a
 * list). `version` is opaque and changes whenever the image changes: clients cache by it and must not parse it.
 * The URLs are relative API paths built by the server; a client never composes or supplies one.
 */
export const ProductImageSchema = named(
  'ProductImage',
  z.object({
    version: z.string().min(1).max(MAX_PRODUCT_IMAGE_VERSION_LENGTH),
    thumbnailUrl: z.string(),
    url: z.string(),
  }),
);
export type ProductImage = z.infer<typeof ProductImageSchema>;

export const ProductImageQuerySchema = z.object({ variant: ProductImageVariantSchema.default('thumb') });
export type ProductImageQuery = z.infer<typeof ProductImageQuerySchema>;

/** IPI reference of a product (D-D): the rate to estimate the IPI of a line; never validated nor sent to the ERP. */
export const IpiRefSchema = named(
  'IpiRef',
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('rate'), percentual: z.string() }),
    z.object({ status: z.literal('tariff') }),
    z.object({ status: z.literal('exempt') }),
    z.object({ status: z.literal('unavailable') }),
  ]),
);
export type IpiRef = z.infer<typeof IpiRefSchema>;

export const ProductListItemSchema = named(
  'ProductListItem',
  z.object({
    code: codeInt(),
    description: z.string(),
    active: z.boolean(),
    /** Derived from configuration (sellable usage values), never a hard-coded rule. */
    sellable: z.boolean(),
    unit: z.string(),
    brand: z.string().nullable(),
    reference: z.string().nullable(),
    groupCode: codeInt().nullable(),
    groupName: z.string().nullable(),
    /** Additive: selling step (multiples of it); absent or null = hundredths (at most 2 decimals). */
    quantityStep: z.string().nullable().optional(),
    /**
     * Additive: discount ceiling registered on the ERP product (percent, decimal text, e.g. "12"). `null` or absent = no
     * limit registered (clients show no warning). Sankhya is the only source. A product attribute, not cost or margin.
     */
    maxDiscountPercent: z.string().nullable().optional(),
    /** Additive: barcode (EAN) registered in the ERP, printed on the order PDF; `null` or absent = none. Not restricted data. */
    barcode: z.string().nullable().optional(),
    /** Additive: ERP usage of the product (as mirrored), shown in the detail; `null` or absent = not informed. */
    usageCode: z.string().nullable().optional(),
    listPrice: ListPriceContextSchema,
    /** `null` (or absent) = the product has no image; the catalog works without one. */
    image: ProductImageSchema.nullable().optional(),
    /** Additive: absent from older servers (treated as "IPI não disponível"). */
    ipi: IpiRefSchema.optional(),
  }),
);
export type ProductListItem = z.infer<typeof ProductListItemSchema>;

export const ProductsResponseSchema = named(
  'ProductsResponse',
  z.object({
    items: z.array(ProductListItemSchema),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE),
    total: z.number().int().min(0),
    priceContext: PriceContextSchema,
  }),
);
export type ProductsResponse = z.infer<typeof ProductsResponseSchema>;

export const ProductPathSchema = z.object({ code: queryInt(0) });

export const ProductDetailQuerySchema = z.object({ customerCode: queryInt(0).optional() });

export const ProductDetailSchema = named(
  'ProductDetail',
  z.object({
    ...ProductListItemSchema.shape,
    /** Raw usage code as mirrored (informational; sellability comes from configuration). */
    usageCode: z.string().nullable(),
    priceContext: PriceContextSchema,
  }),
);
export type ProductDetail = z.infer<typeof ProductDetailSchema>;

/* ---------- product resolution (batch of pasted / imported identifiers) ---------- */

/** Largest value of a PostgreSQL `integer` column: the range of every ERP code (matches the server mirror). */
const PG_INT_MAX = 2_147_483_647;

export const MAX_PRODUCT_RESOLUTION_IDENTIFIERS = 500;
export const MAX_PRODUCT_IDENTIFIER_LENGTH = 40;
/** Candidates returned for an ambiguous identifier (more would only be noise for a picker). */
export const MAX_PRODUCT_RESOLUTION_CANDIDATES = 5;

/** A product code or reference as typed, pasted or imported: trimmed, 1..40 characters, no control characters. */
const ProductIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_PRODUCT_IDENTIFIER_LENGTH)
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f-\u009f]+$/, 'Control characters are not allowed');

/**
 * `POST /product-resolutions`. A read (nothing is created or changed); it is a POST only because the
 * batch does not fit a query string. Matching is exact and never heuristic: see the route description.
 */
export const ResolveProductsRequestSchema = named(
  'ResolveProductsRequest',
  z.strictObject({
    /** When present, prices are resolved for this customer's price table (within scope); otherwise the catalog reference table. */
    customerCode: z.number().int().min(1).max(PG_INT_MAX).optional(),
    identifiers: z.array(ProductIdentifierSchema).min(1).max(MAX_PRODUCT_RESOLUTION_IDENTIFIERS),
  }),
);
export type ResolveProductsRequest = z.infer<typeof ResolveProductsRequestSchema>;

export const ProductResolutionStatusSchema = named(
  'ProductResolutionStatus',
  z.enum(['found', 'not_found', 'ambiguous']),
);
export type ProductResolutionStatus = z.infer<typeof ProductResolutionStatusSchema>;

/** One answer per request identifier, in request order. `found` carries `product`; `ambiguous` carries 2..5 `candidates`; `not_found` neither. */
export const ProductResolutionItemSchema = named(
  'ProductResolutionItem',
  z
    .object({
      /** The identifier as sent (after trim). */
      identifier: z.string(),
      status: ProductResolutionStatusSchema,
      product: ProductListItemSchema.optional(),
      candidates: z.array(ProductListItemSchema).max(MAX_PRODUCT_RESOLUTION_CANDIDATES).optional(),
    })
    .superRefine((item, ctx) => {
      const problem = (path: string, message: string): void => {
        ctx.addIssue({ code: 'custom', path: [path], message });
      };
      if (item.status === 'found') {
        if (item.product === undefined) problem('product', 'A found identifier carries its product');
        if (item.candidates !== undefined) problem('candidates', 'A found identifier carries no candidates');
      } else if (item.status === 'ambiguous') {
        if (item.candidates === undefined || item.candidates.length < 2) {
          problem('candidates', 'An ambiguous identifier carries 2 to 5 candidates');
        }
        if (item.product !== undefined) problem('product', 'An ambiguous identifier carries no product');
      } else {
        if (item.product !== undefined) problem('product', 'A not_found identifier carries no product');
        if (item.candidates !== undefined) problem('candidates', 'A not_found identifier carries no candidates');
      }
    }),
);
export type ProductResolutionItem = z.infer<typeof ProductResolutionItemSchema>;

export const ResolveProductsResponseSchema = named(
  'ResolveProductsResponse',
  z.object({
    items: z.array(ProductResolutionItemSchema),
    priceContext: PriceContextSchema,
  }),
);
export type ResolveProductsResponse = z.infer<typeof ResolveProductsResponseSchema>;

/** Prices of one table are downloaded whole by the device, so this page may be larger than the catalog's. */
export const MAX_PRICE_TABLE_PAGE_SIZE = 1000;

export const PriceTablePathSchema = z.object({ code: queryInt(0) });

export const PriceTablePricesQuerySchema = z.object({
  page: queryInt(1).default(1),
  pageSize: queryInt(1, MAX_PRICE_TABLE_PAGE_SIZE).default(MAX_PRICE_TABLE_PAGE_SIZE),
});
export type PriceTablePricesQuery = z.infer<typeof PriceTablePricesQuerySchema>;

/** One product price of the table: the list price only, never cost or margin (P-20). */
export const PriceTablePriceSchema = named(
  'PriceTablePrice',
  z.object({ productCode: codeInt(), unitPrice: DecimalStringSchema }),
);
export type PriceTablePrice = z.infer<typeof PriceTablePriceSchema>;

export const PriceTablePricesResponseSchema = named(
  'PriceTablePricesResponse',
  z.object({
    tableCode: codeInt(),
    tableName: z.string().nullable(),
    /** The effective version the prices belong to. */
    versionId: z.number().int(),
    effectiveFrom: z.string(),
    items: z.array(PriceTablePriceSchema),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(MAX_PRICE_TABLE_PAGE_SIZE),
    total: z.number().int().min(0),
  }),
);
export type PriceTablePricesResponse = z.infer<typeof PriceTablePricesResponseSchema>;
