import { z } from 'zod';
import { ListPriceStateSchema, ProductImageSchema } from './catalog.js';
import { DatasetIdentitySchema } from './configuration.js';
import { ReleaseLevelSchema } from './release-queue.js';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  UuidSchema,
  codeInt,
  named,
  MAX_PAGE_SIZE,
  paginationQueryShape,
  queryBoolean,
  queryDate,
  queryDecimalFilter,
  queryInt,
  queryIntList,
  queryUuidList,
  querySearch,
} from './primitives.js';

/**
 * There is no discarded state (D-Y): the seller deletes an order that never reached Sankhya.
 * Discount approval (DISC-2..6, ORD-1, ORD-2): `awaiting_approval` (submitted above the owner's authority), `approved`,
 * `approval_rejected` (reprovado by the approver; editable, an edit returns it to `draft`). `rejected` stays the ERP rejection.
 *
 * ERP-delivery states that no code path produces while ERP submission is disabled (SNK-4, SNK-6):
 * `queued` = awaiting ERP, `sent` = the ERP accepted it (synced with the ERP), `rejected`, `unknown`.
 * "Confirmed by the ERP" and "invoiced" have NO status here: nothing mirrors them yet, so they must
 * never be shown. `status` is also never `needs_review`: review is the derived `review` field.
 */
export const OrderStatusSchema = named(
  'OrderStatus',
  z.enum(['draft', 'awaiting_approval', 'approved', 'approval_rejected', 'queued', 'sent', 'rejected', 'unknown']),
);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

/**
 * Group of statuses for the sales tabs (same split as the app): `unsent` = Salvo, Aguardando aprovação, Desconto aprovado,
 * Desconto reprovado, Aguardando envio and Precisa de correção; `unsent` also holds Conferindo envio (owner 2026-11-25); `sent` = Enviado ao Sankhya only.
 */
export const OrderGroupSchema = named('OrderGroup', z.enum(['unsent', 'sent']));
export type OrderGroup = z.infer<typeof OrderGroupSchema>;

/**
 * What the customer's own orders RECORDED IN SALES FORCE say about how they buy (order-screen customer strip). Never Sankhya/ERP
 * history (not mirrored): a purchase made elsewhere is not counted, so no "never bought" is derived from this.
 */
/**
 * Freight of the order (owner data, Vidya production): who pays the freight, or none. Own-carrier freight (R/D) is not offered.
 * Sent to the ERP as CIF_FOB C | F | S with TIPFRETE N | N | S (NEEDS VALIDATION in the Sandbox).
 */
export const FreightTypeSchema = named('FreightType', z.enum(['CIF', 'FOB', 'SEM_FRETE']));
export type FreightType = z.infer<typeof FreightTypeSchema>;

export const CustomerOrderHabitsSchema = named(
  'CustomerOrderHabits',
  z.object({
    /** Orders of the customer sent for approval or delivery in Sales Force (drafts and rejected orders are not counted). */
    orderCount: z.number().int().nonnegative(),
    /** Negotiation type used by most of those orders (ties go to the most recent); `null` = no order yet. */
    mostUsedNegotiationTypeCode: codeInt().nullable(),
    /** How many of the `orderCount` orders used it. */
    mostUsedNegotiationOrderCount: z.number().int().nonnegative(),
    /** Freight of the customer's most recent Sales Force order that carries one (same orders as above); `null` = none yet. Pre-fills the next order. */
    lastFreightType: FreightTypeSchema.nullable(),
  }),
);
export type CustomerOrderHabits = z.infer<typeof CustomerOrderHabitsSchema>;

/**
 * A draft that can no longer be sent as it stands. Derived by the server on every read from the CURRENT
 * customer data (never persisted, never a silent change of the draft or of `status`): `needs_review`
 * with `reason: customer_ineligible`; `customerBlock` says why the customer is ineligible.
 */
export const OrderReviewSchema = named(
  'OrderReview',
  z.object({
    status: z.literal('needs_review'),
    reason: z.literal('customer_ineligible'),
    customerBlock: z.enum([
      'customer_unavailable',
      'customer_inactive',
      'customer_blocked',
      'customer_without_seller',
    ]),
  }),
);
export type OrderReview = z.infer<typeof OrderReviewSchema>;

/** Stable codes of the domain draft invariants, reported in `ApiError.details.issues[].code`. */
export const DraftIssueCodeSchema = named(
  'DraftIssueCode',
  z.enum([
    'installation_not_enabled',
    'status_not_editable',
    'invalid_line_number',
    'duplicate_line_number',
    'invalid_quantity',
    'invalid_quantity_step',
    'invalid_discount',
    'price_state_inconsistent',
    'price_reference_missing',
    'line_total_mismatch',
    'line_not_orderable',
    'product_without_price',
    'product_without_mobility',
    'product_unavailable',
    'product_inactive',
    'product_unknown',
    'product_not_sellable',
    'negotiation_type_not_configured',
    'order_top_not_eligible',
    'carrier_unknown',
    'order_total_mismatch',
    'order_total_out_of_range',
  ]),
);
export type DraftIssueCode = z.infer<typeof DraftIssueCodeSchema>;

/* ---------- list ---------- */

export const OrderSortSchema = named(
  'OrderSort',
  // `nunota` / `-nunota`: by the Sankhya number (`erpNumber`); orders without one come last in both directions, ties by draft number.
  z.enum([
    'updatedAt',
    '-updatedAt',
    'draftNumber',
    '-draftNumber',
    'nunota',
    '-nunota',
    // Customer name (A-Z), creation date, and the situation in the order of the flow (not alphabetical): the whole list, on the server.
    'customer',
    '-customer',
    'createdAt',
    '-createdAt',
    'stage',
    '-stage',
  ]),
);

/**
 * Which date the period filter (`from`/`to`) applies to. Sales Force only records two dates for an order:
 * when the draft was created (the "Data" shown in the list) and when it last changed. There is no separate
 * emission / sale / invoice date until the ERP submission exists.
 */
export const OrderDateFieldSchema = named('OrderDateField', z.enum(['createdAt', 'updatedAt']));

/** How several product filters combine: the order has AT LEAST ONE of them (`any`) or ALL of them (`all`). */
export const OrderProductMatchSchema = named('OrderProductMatch', z.enum(['any', 'all']));

export const MAX_ORDER_PRODUCT_FILTER = 20;

/** Most order ids one list call may ask for (the device refreshing the ERP status of the orders it holds). */
export const MAX_ORDER_IDS_FILTER = 100;

/** Stage codes of the order following Sankhya (same list as the domain `ORDER_STAGE_CODES`; a test keeps them aligned). */
export const OrderStageCodeSchema = z.enum(['sent_to_force', 'send_error', 'quotation', 'received', 'in_review', 'financial_check', 'in_dispatch', 'in_invoicing', 'invoiced', 'barred']);

const ORDER_STATUS_VALUES = ['draft', 'awaiting_approval', 'approved', 'approval_rejected', 'queued', 'sent', 'rejected', 'unknown'] as const;
const ORDER_STAGE_QUERY_VALUES = ['sent_to_force', 'send_error', 'quotation', 'received', 'in_review', 'financial_check', 'in_dispatch', 'in_invoicing', 'invoiced', 'barred', 'awaiting_release'] as const;

/** Comma-separated values of a closed set (`?stages=received,invoiced`): one plain string on the wire; duplicates dropped, order kept. */
const queryEnumList = <const T extends readonly [string, ...string[]]>(values: T, max: number) =>
  z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(values)).min(1).max(max));

export const OrdersQuerySchema = z.object({
  search: querySearch().optional(),
  status: OrderStatusSchema.optional(),
  /** Tab group (see {@link OrderGroupSchema}); combines with `status` (both must hold). */
  group: OrderGroupSchema.optional(),
  /** Only orders created by the signed-in account (the resume-draft prompt must never offer someone else's draft). */
  mine: queryBoolean().optional(),
  customerCode: queryInt(0).optional(),
  /** Only orders of this seller (PAR-1, owner 2026-12-03). Still inside the caller's scope: it narrows, never widens. */
  sellerCode: queryInt(0).optional(),
  /** Several sellers at once (additive; `sellerCode` keeps working). */
  sellerCodes: queryIntList(50).optional(),
  /** Period, inclusive on both ends, as calendar dates in the business time zone (America/Sao_Paulo). */
  from: queryDate().optional(),
  to: queryDate().optional(),
  /** Date the period applies to; `createdAt` when omitted. */
  dateField: OrderDateFieldSchema.optional(),
  /** Product codes, comma-separated (at most 20): orders with a line for those products. */
  productCodes: queryIntList(MAX_ORDER_PRODUCT_FILTER).optional(),
  /** `any` (default): at least one of the products; `all`: every one of them. Ignored without `productCodes`. */
  productMatch: OrderProductMatchSchema.optional(),
  /** Text of a product description (or a product code): orders with a line that contains it. Combines with `productCodes`. */
  productSearch: querySearch().optional(),
  /**
   * Order ids, comma-separated (at most 100): only those orders, and only the ones inside the caller's scope (an id outside it is
   * simply absent). Same list items, so the ERP status of the orders a device holds is read with it (owner ruling 2026-11-13).
   */
  ids: queryUuidList(MAX_ORDER_IDS_FILTER).optional(),
  /**
   * Stage following Sankhya, the same classification as the `erpStage` chip (read-only, additive). Orders read by the worker match
   * their stored stage; `sent_to_force` (queued, no note yet) and `send_error` (rejected, no note) are derived from the order's own
   * delivery state while no stage is stored. Drafts and orders with no known stage match no stage. `total` counts the filter.
   */
  /**
   * `awaiting_release` ("Aguardando liberação", owner 2026-12-03) is not a stage: it matches every order with a pending release line,
   * that is the stages `in_review` and `financial_check`, inside the caller's scope (a manager sees the whole team).
   */
  stage: z.union([OrderStageCodeSchema, z.literal('awaiting_release')]).optional(),
  /** Several delivery statuses at once ("Não enviados"); combines with the other filters. */
  statuses: queryEnumList(ORDER_STATUS_VALUES, ORDER_STATUS_VALUES.length).optional(),
  /** Several Sankhya stages at once ("Enviados"); `awaiting_release` allowed. An order matches when it matches any of them. */
  stages: queryEnumList(ORDER_STAGE_QUERY_VALUES, ORDER_STAGE_QUERY_VALUES.length).optional(),
  /** Type: `quote` = orçamento (quotation TOP of the configuration), `order` = pedido de venda. Nota fiscal is not mirrored as a type yet. */
  kind: z.enum(['quote', 'order']).optional(),
  /** Exact ERP order number (`erpNumber`). */
  orderNumber: queryInt(0).optional(),
  /** Exact invoice number (`erpInvoiceNumber` or the stage's invoice number). */
  invoiceNumber: queryInt(0).optional(),
  /** Operation (TOP) of the order, several at once (owner 2026-12-15); the names come from `GET /orders/filter-options`. */
  topCodes: queryIntList(50).optional(),
  /** Company of the note as the worker last read it, several at once. */
  companyCodes: queryIntList(50).optional(),
  /** Column filters of the list header (inclusive ranges, text contains): they narrow the whole list on the server, never only the page. */
  orderNumberFrom: queryInt(0).optional(),
  orderNumberTo: queryInt(0).optional(),
  loadOrderFrom: queryInt(0).optional(),
  loadOrderTo: queryInt(0).optional(),
  totalFrom: queryDecimalFilter().optional(),
  totalTo: queryDecimalFilter().optional(),
  /** Customer name contains. */
  customerName: querySearch().optional(),
  sort: OrderSortSchema.default('-updatedAt'),
  ...paginationQueryShape,
});
export type OrdersQuery = z.infer<typeof OrdersQuerySchema>;

/**
 * Where the order's discounts stand against the discount authority (DISC-2), computed server-side for the
 * account that saved the draft. `not_evaluated`: the draft predates the rule. `blocked`: a discount the rule
 * refuses (authority not configured, no usable price base, role outside the chain, above the highest level;
 * the absolute ceiling is not decided). No cost, margin or limit value is part of it (P-20).
 */
export const DiscountAuthorityStatusSchema = named(
  'DiscountAuthorityStatus',
  z.enum(['not_evaluated', 'within_authority', 'needs_manager', 'needs_director', 'blocked']),
);
export type DiscountAuthorityStatus = z.infer<typeof DiscountAuthorityStatusSchema>;

export const OrderListItemSchema = named(
  'OrderListItem',
  z.object({
    id: UuidSchema,
    draftNumber: z.number().int().min(1),
    customerCode: codeInt(),
    customerName: z.string(),
    sellerCode: codeInt().nullable(),
    /** Additive: seller name from the ERP mirror; `null`/absent when unknown. */
    sellerName: z.string().nullable().optional(),
    /** Additive: invoice number once issued (ERP stage or status); `null`/absent otherwise. */
    invoiceNumber: z.number().int().nullable().optional(),
    /** Additive: name of the negotiation type (payment condition) the order carries; `null`/absent when none. */
    negotiationTypeName: z.string().nullable().optional(),
    status: OrderStatusSchema,
    /** Additive (SHARE-1): `customer_link` = the customer built it from a shared link (shown as "Pedido do cliente" while a draft). Absent = `seller`. */
    origin: z.enum(['seller', 'customer_link']).optional(),
    /** Owner ruling 2026-12-03: true when the order was born in Sankhya (Vidya or typed there) and is only mirrored: read-only, never edited, confirmed, deleted or resent by the Force. Absent = born in the Force. Additive. */
    external: z.boolean().optional(),
    /** TOP the order carries (D-A): the eligible order TOP or the quotation TOP. `null` on drafts saved before it existed. */
    topCode: codeInt().nullable(),
    /**
     * Owner 2026-11-30: the screens never show the TOP code, they show this name (ERP operation description read from Sankhya at every
     * configuration sync; a neutral text when Sankhya gave none). `null` only when `topCode` is `null`. Additive.
     */
    topName: z.string().nullable().optional(),
    /** Company and load order of the note as the ERP last reported them; `null`/absent when not read or none (additive, owner 2026-12-15). */
    companyCode: z.number().int().nullable().optional(),
    loadOrder: z.number().int().nullable().optional(),
    /**
     * Owner 2026-11-30 ("Transformar em pedido"): true when the document is a quote (saved or already sent) that can still be edited
     * (same rule as `canEdit` for a sent one) and the installation has a non-quote TOP to turn it into. Absent = false. Additive.
     */
    canConvert: z.boolean().optional(),
    /** Optional carrier chosen on the order (D-C), or `null`. */
    carrierCode: codeInt().nullable(),
    /** Freight chosen on the order, or `null` while the draft has none (required to send). */
    freightType: FreightTypeSchema.nullable(),
    /** Informational: the seller confirmed a discount above the product limit. Never blocks or changes state; the server always sends it (false when never marked); optional so older fixtures stay valid. */
    discountAboveLimitAccepted: z.boolean().optional(),
    /** Estimate from list prices; the final value is calculated by the ERP. */
    estimatedTotal: DecimalStringSchema,
    /** Net estimate plus the estimated IPI (D-D), the same number as the detail's `ipi.grandTotalEstimated`. Display only. */
    grandTotalEstimated: DecimalStringSchema.optional(),
    itemCount: z.number().int().min(0),
    /**
     * Descriptions of up to 3 lines, for a glance at the list. When the list is filtered by product, the
     * matching lines come first; otherwise they follow the line number.
     */
    itemPreview: z.array(z.string()).max(3),
    /** True when at least one line has no price, so the estimate does not cover the whole order. */
    isPartial: z.boolean(),
    /** ERP order number once the order exists there; always `null` while submission is disabled. */
    erpNumber: z.number().int().nullable(),
    /**
     * ERP status as last read by the worker (Vidya-compatible code and label); `null` until the first read, and for
     * orders that were never sent. The code list and precedence are NEEDS VALIDATION (spike 9.48).
     */
    erpStatus: z
      .object({
        code: z.number().int(),
        label: z.string(),
        invoiceNumber: z.number().int().nullable(),
        checkedAt: IsoTimestampSchema,
        /** D6b, order detail only: release (TSILIB) event codes last read; `label` comes from `erp.liberationEventLabels`, else `null`. */
        releaseEvents: z.array(z.object({ code: z.number().int().min(0), label: z.string().nullable() })).optional(),
      })
      .nullable(),
    /**
     * ERP release (liberação) state of a sent order, from its release lines; `null` when none was read or the ERP has no
     * release lines. "Awaiting" is the NORMAL state of a freshly sent order. `events` (description per line) only on the
     * order detail; the releasing user is never exposed.
     */
    erpRelease: z
      .object({
        state: z.enum(['awaiting', 'released', 'denied']),
        checkedAt: IsoTimestampSchema,
        events: z
          .array(z.object({ code: z.number().int().min(0), label: z.string().nullable(), state: z.enum(['awaiting', 'released', 'denied']) }))
          .optional(),
      })
      .nullable()
      .optional(),
    /**
     * ERP billing (faturamento) status of a sent order, as last read; `null` until read or when no state applies.
     * Precedence cancelled > denied > awaiting_release > invoiced > awaiting_billing > sent ("Enviado, sem confirmação").
     * `items` (invoiced = QTDENTREGUE; cut = QTDNEG − QTDENTREGUE when no longer pending) only on the order detail.
     */
    erpBilling: z
      .object({
        state: z.enum(['cancelled', 'denied', 'awaiting_release', 'invoiced', 'awaiting_billing', 'sent']),
        /** `YYYY-MM-DD` of the earliest invoicing date. */
        invoicedAt: z.string().nullable().optional(),
        nfeAuthorized: z.boolean().optional(),
        items: z
          .array(z.object({ sequence: z.number().int(), productCode: z.number().int(), invoicedQuantity: z.string(), cutQuantity: z.string() }))
          .optional(),
      })
      .nullable()
      .optional(),
    /**
     * Stage of the order following Sankhya (docs/implementation/order-status-following-sankhya.md): decided by the server from
     * the release, load order and invoicing link, never from AD_STATUS / AD_FAROL / AD_EXPEDICAO. `null`/absent = not known yet
     * (never read, or not sent). `updatedAt` = when the stage last CHANGED; `checkedAt` = last successful read. `readError` =
     * the last read failed (the stage and times above are the last known ones): the clients show the standard error popup with a
     * retry. A quotation (`stage` = 'quotation') shows its number only, no timeline. Optional: old apps ignore it.
     */
    erpStage: z
      .object({
        stage: OrderStageCodeSchema,
        label: z.string(),
        pendingSector: z.string().nullable(),
        /** Release level awaited (owner 2026-11-25): same object and text as the release queue item. Absent/null = not read yet. */
        releaseLevel: ReleaseLevelSchema.nullable().optional(),
        nunota: z.number().int().nullable(),
        invoiceNumber: z.number().int().nullable(),
        updatedAt: IsoTimestampSchema,
        checkedAt: IsoTimestampSchema.nullable().optional(),
        readError: z.object({ errorClass: z.string(), errorCode: z.string(), at: IsoTimestampSchema }).nullable().optional(),
      })
      .nullable()
      .optional(),
    /**
     * Why the last ERP delivery was refused (K3, D-X): class and stable code, never the stored text. Present only
     * on `rejected` orders; clients map it to a human label. `message` is the ERP's own short refusal text and is set
     * only when the ERP refused the order (`erp_refused_order`): masked, at most 200 characters, no request data.
     */
    erpDelivery: z.object({ errorClass: z.string(), errorCode: z.string().nullable(), message: z.string().max(200).nullable().optional() }).nullable().optional(),
    /** `null` unless the draft needs review (its customer became ineligible). Clients show it and block sending. */
    review: OrderReviewSchema.nullable(),
    /**
     * Owner ruling 2026-11-27 ("Editar pedido"): true only when the order may be edited by delete-and-recreate in Sankhya (still
     * not confirmed, invoiced or financially settled there). A hint from the worker mirror; the worker revalidates live before
     * deleting. Absent = false. Additive.
     */
    canEdit: z.boolean().optional(),
    version: z.number().int().min(1),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  }),
);
export type OrderListItem = z.infer<typeof OrderListItemSchema>;

/** Values the Vendas filters offer, from the orders inside the caller's scope: the operations (by name, never the code alone) and the companies. */
export const OrderFilterOptionsSchema = named(
  'OrderFilterOptions',
  z.object({
    operations: z.array(z.object({ code: z.number().int(), name: z.string() })),
    companies: z.array(z.object({ code: z.number().int(), name: z.string() })),
  }),
);
export type OrderFilterOptions = z.infer<typeof OrderFilterOptionsSchema>;

/**
 * RT-1: `removedIds` answers a list asked with `ids`: the requested orders (inside the caller's scope) whose ERP note no longer exists in
 * Sankhya. They are absent from `items`; a device drops its local copy of them (never one with unsent local work). Always present on
 * the server's answer (empty when none or when `ids` was not sent); optional in the type so older fixtures stay valid.
 */
export const OrdersResponseSchema = named(
  'OrdersResponse',
  z.object({
    items: z.array(OrderListItemSchema),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE),
    total: z.number().int().min(0),
    removedIds: z.array(UuidSchema).max(MAX_ORDER_IDS_FILTER).optional(),
  }),
);
export type OrdersResponse = z.infer<typeof OrdersResponseSchema>;

/* ---------- detail ---------- */

/** Priced order line, as computed server-side from the price mirror (mirrors the domain `OrderItem`). */
export const OrderItemSchema = named(
  'OrderItem',
  z.object({
    lineNo: z.number().int().min(1),
    productCode: codeInt(),
    productDescription: z.string(),
    unit: z.string(),
    quantity: DecimalStringSchema,
    /** `null` when the price state is `none` (missing price is never 0). */
    unitListPrice: DecimalStringSchema.nullable(),
    priceState: ListPriceStateSchema,
    priceTableCode: codeInt().nullable(),
    priceVersionId: codeInt().nullable(),
    /** Percentage discount on the list price (`"0"` when none). Whether it needs approval is `OrderDetail.discountAuthority` (DISC-2). */
    discountPercent: DecimalStringSchema,
    /** Only on orders born in the ERP (`external`): the ERP's IPI of the line; null = not given. Additive. */
    erpIpiAmount: DecimalStringSchema.nullable().optional(),
    /** Estimate from the list price with the line discount; `null` when the price state is `none`. */
    estimatedLineTotal: DecimalStringSchema.nullable(),
  }),
);
export type OrderItem = z.infer<typeof OrderItemSchema>;

/** Order line in the detail response: the priced line plus the shared product media metadata (one source with the catalog). */
/** Estimated IPI of one line (D-D): display only, never validated nor sent to the ERP. */
export const ItemIpiSchema = named(
  'ItemIpi',
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('estimated'), amount: DecimalStringSchema, percentual: DecimalStringSchema }),
    /** "IPI não disponível": no IPI code or no rate for it. Never zero. */
    z.object({ status: z.literal('unavailable') }),
    /** "IPI por pauta — não estimado". */
    z.object({ status: z.literal('tariff') }),
    /** "IPI isento/não informado": the ERP code has no rate; estimated at 0.00 (H1). */
    z.object({ status: z.literal('exempt'), amount: DecimalStringSchema }),
  ]),
);
export type ItemIpi = z.infer<typeof ItemIpiSchema>;

export const OrderIpiSchema = named(
  'OrderIpi',
  z.object({
    /** Sum of the estimated line IPI ("IPI estimado"). */
    ipiEstimated: DecimalStringSchema,
    /** Net total + estimated IPI ("Total estimado (com IPI)"). */
    grandTotalEstimated: DecimalStringSchema,
    unavailableLineCount: z.number().int().min(0),
    tariffLineCount: z.number().int().min(0),
    /** Lines whose IPI code has no rate (estimated at 0.00; not unavailable). */
    exemptLineCount: z.number().int().min(0),
    /** True when at least one line has no estimated IPI. */
    isPartial: z.boolean(),
  }),
);
export type OrderIpi = z.infer<typeof OrderIpiSchema>;

export const OrderItemDetailSchema = named(
  'OrderItemDetail',
  OrderItemSchema.extend({
    /** Estimated IPI of the line (additive; absent from older servers). */
    ipi: ItemIpiSchema.optional(),
    /** `null`/absent = no photo. Bytes are never inlined. */
    image: ProductImageSchema.nullable().optional(),
    /** Barcode (EAN) of the product, printed on the order document; `null`/absent = none. Not restricted data. */
    barcode: z.string().nullable().optional(),
  }),
);
export type OrderItemDetail = z.infer<typeof OrderItemDetailSchema>;

export const OrderTotalsSchema = named(
  'OrderTotals',
  z.object({
    estimatedTotal: DecimalStringSchema,
    lineCount: z.number().int().min(0),
    unpricedLineCount: z.number().int().min(0),
    isPartial: z.boolean(),
  }),
);
export type OrderTotals = z.infer<typeof OrderTotalsSchema>;

/** Level that must approve (the seller level never needs an approver). */
export const ApprovalLevelSchema = named('ApprovalLevel', z.enum(['manager', 'director']));
export type ApprovalLevel = z.infer<typeof ApprovalLevelSchema>;

/** The latest discount approval request of an order, as the seller sees it (DISC-6): level, decision, who and the comment. */
export const OrderApprovalSchema = named(
  'OrderApproval',
  z.object({
    requestedLevel: ApprovalLevelSchema,
    requestedAt: IsoTimestampSchema,
    /** `invalidated` = the order was edited or discarded while the request was pending. */
    decision: z.enum(['pending', 'approved', 'rejected', 'invalidated']),
    decidedAt: IsoTimestampSchema.nullable(),
    /** Display name of who approved or rejected; `null` while pending or invalidated. */
    decidedByName: z.string().nullable(),
    comment: z.string().nullable(),
  }),
);
export type OrderApproval = z.infer<typeof OrderApprovalSchema>;

export const OrderDetailSchema = named(
  'OrderDetail',
  z.object({
    // The detail lists every line, so the list preview does not apply.
    ...OrderListItemSchema.omit({ itemPreview: true }).shape,
    negotiationTypeCode: codeInt().nullable(),
    notes: z.string().nullable(),
    /** Only on orders born in the ERP (`external`): the document as the ERP has it; null = not given. Additive. */
    erpDocument: z
      .object({
        total: DecimalStringSchema,
        ipiAmount: DecimalStringSchema.nullable(),
        freightAmount: DecimalStringSchema.nullable(),
        carrierName: z.string().nullable(),
      })
      .optional(),
    /** Quotation this order was duplicated from ("Duplicar como pedido"), or `null`. */
    sourceOrderId: UuidSchema.nullable(),
    discountAuthority: DiscountAuthorityStatusSchema,
    /** D-O: ERP "expedição" flag the order was born with. Present only for admin/technical, read-only; never on seller screens. */
    expedicao: z.boolean().optional(),
    /** Latest approval request (any decision), or `null` when the order never needed one. */
    approval: OrderApprovalSchema.nullable(),
    items: z.array(OrderItemDetailSchema),
    totals: OrderTotalsSchema,
    /** Estimated IPI of the order (D-D, additive). */
    ipi: OrderIpiSchema.optional(),
    /** Owner 2026-11-30: the TOPs "Transformar em pedido" accepts (eligible, not quotes), with their Sankhya names. Present only when `canConvert`. */
    convertTargets: z.array(z.strictObject({ code: codeInt(), name: z.string() })).optional(),
    /** D-Z: the last simulated (dry-run) delivery of a draft: when and the payload hash. Nothing was sent. */
    dryRun: z.object({ at: IsoTimestampSchema, payloadHash: z.string() }).nullable().optional(),
    /** D-AA: the order created from this quotation ("Duplicar como pedido"). Force-only link; Sankhya has no ERP link for it. */
    convertedInto: z.object({ id: UuidSchema, draftNumber: z.number().int(), erpNumber: z.number().int().nullable() }).nullable().optional(),
    /**
     * Lines that block sending RIGHT NOW (owner ruling 2026-11-13), derived on every read from the current catalog and the
     * customer's price table; never persisted, never a silent change of the draft. Only on a sendable draft.
     * `product_without_mobility`: the product left the mobile catalog; `product_without_price`: no price above zero in
     * the customer's table. `message` is the text to show ("Produto sem mobilidade" / "Produto sem preço" / "Produto indisponível" / "Produto inativo").
     */
    sendBlocks: z
      .array(
        z.object({
          lineNo: z.number().int(),
          productCode: codeInt(),
          code: z.enum(['product_without_mobility', 'product_without_price', 'product_unavailable', 'product_inactive']),
          message: z.string(),
        }),
      )
      .optional(),
  }),
);
export type OrderDetail = z.infer<typeof OrderDetailSchema>;

export const OrderPathSchema = z.object({ id: UuidSchema });

/* ---------- create / replace draft ---------- */

export const MAX_ORDER_ITEMS = 500;

/**
 * Dataset trust boundary: every request that creates or changes an order from client-chosen data states the dataset
 * (`GET /order-entry/configuration` -> `dataset`) the data originated from. The server compares it with its own declared
 * identity BEFORE any write and answers 409 `dataset_mismatch` (also when it declares none). Required, no default.
 */
export const expectedDatasetField = DatasetIdentitySchema;

/**
 * A requested line: product, quantity and an optional discount percentage. Prices, totals and descriptions are always
 * resolved server-side from the mirror; a client-sent price is rejected (unrecognized key), never
 * silently ignored (P-09).
 */
export const OrderItemInputSchema = named(
  'OrderItemInput',
  z.strictObject({
    productCode: codeInt(),
    /** Positive decimal string with at most 4 decimals (validated again by the domain). */
    quantity: DecimalStringSchema,
    /** Percentage discount on the list price, 0 to 99.99 with at most 2 decimals; omitted means 0. Validated again by the domain. */
    discountPercent: DecimalStringSchema.optional(),
  }),
);
export type OrderItemInput = z.infer<typeof OrderItemInputSchema>;

const orderDraftFields = {
  customerCode: codeInt(),
  /**
   * Order TOP (D-A). Omitted or `null` = the installation's default order TOP on create, the current TOP on replace.
   * Must be one of the installation's eligible TOPs; otherwise 400 `validation_failed` with issue `order_top_not_eligible`.
   */
  topCode: codeInt().nullable().optional(),
  /**
   * Optional carrier (D-C): a code from `GET /carriers`; omitted keeps the current one on replace, `null` clears it. An unknown or
   * inactive code answers 400 `validation_failed` with issue `carrier_unknown`.
   */
  carrierCode: codeInt().nullable().optional(),
  /** Freight (CIF, FOB or SEM_FRETE); may be empty on a draft, required to send. Omitted keeps the current one on replace, `null` clears it. */
  freightType: FreightTypeSchema.nullable().optional(),
  /** Informational mark (discount above the product limit confirmed by the seller). Optional; omitted = false on create, unchanged on replace. Never gates anything. */
  discountAboveLimitAccepted: z.boolean().optional(),
  negotiationTypeCode: codeInt().nullable(),
  notes: z.string().max(2000).nullable(),
  items: z.array(OrderItemInputSchema).max(MAX_ORDER_ITEMS),
};

/** `POST /orders`. Idempotent on `clientRequestId`: a replay returns the original order. */
export const CreateOrderRequestSchema = named(
  'CreateOrderRequest',
  z.strictObject({
    clientRequestId: UuidSchema,
    expectedDataset: expectedDatasetField,
    ...orderDraftFields,
    /** Minimum order that only warns: `false` = ask before creating, `true` = the user confirmed; absent = never ask. */
    belowMinimumAccepted: z.boolean().optional(),
  }),
);
export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

/** `PUT /orders/{id}`: full replace of a draft with optimistic concurrency. */
export const ReplaceOrderRequestSchema = named(
  'ReplaceOrderRequest',
  z.strictObject({
    expectedVersion: z.number().int().min(1),
    expectedDataset: expectedDatasetField,
    ...orderDraftFields,
  }),
);
export type ReplaceOrderRequest = z.infer<typeof ReplaceOrderRequestSchema>;

/**
 * `POST /orders/{id}/edit` (owner ruling 2026-11-27): edit an order already sent to Sankhya by deleting the unconfirmed note and
 * recreating it. Same body as a replace plus the idempotency key of the command (a repeated tap with the same key does nothing new).
 */
export const EditOrderRequestSchema = named(
  'EditOrderRequest',
  z.strictObject({
    clientRequestId: UuidSchema,
    expectedVersion: z.number().int().min(1),
    expectedDataset: expectedDatasetField,
    ...orderDraftFields,
  }),
);
export type EditOrderRequest = z.infer<typeof EditOrderRequestSchema>;

/**
 * `POST /orders/{id}/convert` (owner 2026-11-30): turn a quote (saved or already sent to Sankhya) into an order under the chosen TOP.
 * Same lines and negotiation; the server reads them from the stored order, the client sends none. `topCode` must be an eligible TOP
 * that is not a quote (`OrderDetail.convertTargets`).
 */
export const ConvertQuoteRequestSchema = named(
  'ConvertQuoteRequest',
  z.strictObject({
    clientRequestId: UuidSchema,
    expectedVersion: z.number().int().min(1),
    expectedDataset: expectedDatasetField,
    topCode: codeInt(),
    /** Minimum order that only warns: `false` = ask before creating, `true` = the user confirmed; absent = never ask. */
    belowMinimumAccepted: z.boolean().optional(),
  }),
);
export type ConvertQuoteRequest = z.infer<typeof ConvertQuoteRequestSchema>;

/**
 * `POST /customers/{code}/orders/repeat-last`. One `clientRequestId` per user action (it becomes the
 * new draft's own request id), same shape as `UseOrderTemplateRequest`.
 */
export const RepeatLastOrderRequestSchema = named(
  'RepeatLastOrderRequest',
  z.strictObject({
    clientRequestId: UuidSchema,
    expectedDataset: expectedDatasetField,
    /** Minimum order that only warns: `false` = ask before creating, `true` = the user confirmed; absent = never ask. */
    belowMinimumAccepted: z.boolean().optional(),
  }),
);
export type RepeatLastOrderRequest = z.infer<typeof RepeatLastOrderRequestSchema>;

/**
 * `POST /orders/{id}/duplicate-as-order` ("Duplicar como pedido", D-B): a new draft with the default order TOP from an
 * order carrying the quotation TOP. One `clientRequestId` per user action (it becomes the new draft's own request id).
 */
export const DuplicateAsOrderRequestSchema = named(
  'DuplicateAsOrderRequest',
  z.strictObject({
    clientRequestId: UuidSchema,
    expectedDataset: expectedDatasetField,
    /** Minimum order that only warns: `false` = ask before creating, `true` = the user confirmed; absent = never ask. */
    belowMinimumAccepted: z.boolean().optional(),
  }),
);
export type DuplicateAsOrderRequest = z.infer<typeof DuplicateAsOrderRequestSchema>;
