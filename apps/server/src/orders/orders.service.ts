import { Inject, Injectable } from '@nestjs/common';
import type {
  ConvertQuoteRequest,
  CreateOrderRequest,
  EditOrderRequest,
  CustomerOrderHabits,
  DatasetIdentity,
  DiscountAuthorityStatus,
  DuplicateAsOrderRequest,
  OrderDetail,
  OrderFilterOptions,
  OrdersQuery,
  OrdersResponse,
  RepeatLastOrderRequest,
  RepeatLastOrderResponse,
  ReplaceOrderRequest,
} from '@salesforce/contracts';
import {
  TOP_NAME_FALLBACK,
  canConvertQuote,
  canEditFromStage,
  RESEND_NEEDS_MANAGER_MESSAGE,
  UNCONFIRMED_DELIVERY_CODE,
  convertTargetTopCodes,
  customerOrderBlock,
  isQuoteTopCode,
  quoteTopCodesOf,
  isIpiFreeTop,
  checkMinimumOrder,
  minimumOrderOutcome,
  topNameOf,
  datasetOriginForConfigurationSource,
  discountAuthorityModeOf,
  eligibleOrderTopCodesOf,
  isCustomerInScope,
  isOrderDeletable,
  isOrderEditable,
  isQuotationTopCode,
  normalizeDecimalString,
  orderErpIssues,
  orderHeaderIssues,
  presentSkips,
  recomputeOrderAuthority,
  resolveOrderTopCode,
  sellableNegotiationTypes,
  statusAfterEdit,
  type AccountRole,
  type CustomerScope,
  type InstallationConfiguration,
  type RecomputedOrderAuthority,
} from '@salesforce/domain';
import { ProductImageService } from '../catalog/product-image.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { AppError } from '../http/app-error.js';
import { DISCOUNT_ABOVE_LIMIT_MESSAGE } from '../seller-discount-limits/seller-discount-limits.service.js';
import { AUDIT_ACTIONS, AuditService, type AuditDetail } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService, type AccessContext } from '../iam/policy.service.js';
import { isBlockedRaw, MirrorRepository, type CustomerRow, type CustomerStateRow } from '../mirror/mirror.repository.js';
import { assertDatasetMatches } from '../platform/dataset-guard.js';
import { uuidv7 } from '../platform/ids.js';
import { MinimumOrderService } from '../force-config/minimum-order.service.js';
import { SellerDiscountLimitsService } from '../seller-discount-limits/seller-discount-limits.service.js';
import { CLOCK, DATABASE_HANDLE, DATASET_IDENTITY, ORDER_ENQUEUE_ENABLED, type Clock } from '../platform/tokens.js';
import { notifyOrderRefresh } from '../platform/pg-listener.js';
import type { DbHandle } from '@salesforce/db';
import { DraftBuilder, PRODUCT_WITHOUT_MOBILITY_MESSAGE, PRODUCT_WITHOUT_PRICE_MESSAGE, type DraftOutcome, type SendBlock } from './draft-builder.js';
import { changedPriceLines } from './price-lines.js';
import { assertEligibleForErpSubmission } from './erp-eligibility.guard.js';
import { deleteOrderDeliveries, enqueueOrderDelivery, requestDeliveryVerification, requeueRejectedDelivery } from './order-erp-delivery.js';
import { enqueueOrderEdit, findEditCommandOrder, type OrderEditSnapshot } from './order-edit.js';
import { orderFingerprint } from './order-fingerprint.js';
import { InstallationConfigurationService } from '../configuration/configuration.service.js';
import { erpDeliveryOf, freightTypeOf, ipiOverrideOf, listGrandTotal, toOrderApproval, toOrderDetail, toOrderListItem, withoutReplacedDocument } from './order.mapper.js';
import { OrdersRepository, type Executor, type OrderCounts, type OrderListRow, type OrderRow } from './orders.repository.js';

type ValidDraft = Extract<DraftOutcome, { ok: true }>;

/**
 * Extra work that must commit or roll back together with a draft, run inside its create transaction:
 * how a feature that creates drafts (a saved template) locks what it depends on and audits its own
 * action without a second code path for the draft itself. Not run when the request is a replay.
 */
export interface CreateHooks {
  /** Quotation the new draft is duplicated from ("Duplicar como pedido"); stored for traceability. */
  readonly sourceOrderId?: string;
  /** First thing in the transaction (locks, last checks). Throwing aborts the create. */
  readonly beforeInsert?: (tx: Executor) => Promise<void>;
  /** After the draft and its lines are written. */
  readonly afterInsert?: (tx: Executor, order: { readonly id: string; readonly itemCount: number }) => Promise<void>;
}

/** Input of `createFromCustomerLink` (SHARE-1). */
export interface CustomerLinkOrderInput {
  readonly configuration: InstallationConfiguration;
  readonly configVersionId: string;
  readonly customer: CustomerRow;
  readonly linkId: string;
  /** The account that generated the link: owner of the draft. */
  readonly ownerAccountId: string;
  /** Its profile: the minimum order limits links made by sellers. */
  readonly ownerRole: CurrentUser['role'];
  readonly belowMinimumAccepted?: boolean | undefined;
  readonly items: readonly { readonly productCode: number; readonly quantity: string }[];
  readonly notes: string | null;
  readonly claim: (tx: Executor) => Promise<boolean>;
  readonly afterInsert: (tx: Executor, order: { readonly id: string; readonly itemCount: number }) => Promise<void>;
}

export interface CreateResult {
  readonly order: OrderDetail;
  /** True when the request id had already created this very order (served as 200, not 201). */
  readonly replayed: boolean;
}

export interface RepeatLastOrderResult {
  readonly result: RepeatLastOrderResponse;
  /** True when the request id had already created this very draft (served as 200, not 201). */
  readonly replayed: boolean;
}

/**
 * Draft orders (RF-PED, Phase 0 slice). What this class decides is orchestration only: who may see or
 * touch an order (the central policy's scope), idempotency and optimistic concurrency, transactions
 * and audit. Prices, totals and every draft invariant come from the domain through `DraftBuilder`
 * (P-09, P-14); nothing here decides discount authority, credit or payment rules (P-10, R35/R36 are
 * UNDECIDED). Nothing is ever sent to the ERP: `submit` always ends in `erp_submission_disabled`
 * (SNK-4, SNK-6) and touches neither the outbox nor the gateway.
 */
/**
 * A draft is created or changed only for an eligible customer (domain `customerOrderBlock`): active, not
 * blocked and with a valid seller (F4: nobody is chosen on the order, the customer's seller is the
 * attribution). Inactive/blocked -> 409 `customer_ineligible`; no valid seller -> 409 `customer_without_seller`.
 */
/** The seller filter of the list: `sellerCode` and `sellerCodes` together, `undefined` when none was asked (no narrowing). */
function sellerFilterOf(one: number | undefined, many: readonly number[] | undefined): number[] | undefined {
  const all = [...new Set([...(one === undefined ? [] : [one]), ...(many ?? [])])];
  return all.length === 0 ? undefined : all;
}

function assertCustomerEligible(customer: CustomerRow): void {
  const block = customerOrderBlock({
    active: customer.active,
    blocked: isBlockedRaw(customer.blockedRaw),
    sellerCode: customer.sellerCode,
  });
  if (block === null) return;
  if (block === 'customer_without_seller') throw new AppError('customer_without_seller', { details: { reason: block } });
  throw new AppError('customer_ineligible', { details: { reason: block } });
}

/**
 * F5: the origin stamp is immutable, so a replace can only be refused, never re-stamped. A draft priced
 * against another kind of dataset (fake vs sankhya) must not be repriced under the current one;
 * `legacy_dev` drafts are never ERP-eligible and stay editable.
 */
function assertOriginMatchesConfiguration(stamped: string, sourceKind: string): void {
  if (stamped === 'legacy_dev') return;
  if (stamped !== datasetOriginForConfigurationSource(sourceKind)) throw new AppError('dataset_mismatch');
}

function discountedLines(items: readonly { readonly discountPercent: string }[]): number {
  return items.filter((item) => item.discountPercent !== '0').length;
}

/** D-AK: reread divergences of a note that already exists in the ERP: never resent (Reenviar only links to it and rejects again). */
const ERP_DIVERGENCE_CODES: ReadonlySet<string> = new Set(['price_divergence', 'discount_divergence', 'item_mismatch', 'ipi_divergence', 'total_divergence']);

const HEADER_ISSUE_PATH = {
  missing_top: 'topCode',
  missing_negotiation_type: 'negotiationTypeCode',
  missing_freight_type: 'freightType',
  missing_carrier: 'carrierCode',
} as const;

/** The TOP and the negotiation type stored on an order against the given configuration (security review MEDIUM-2 / LOW, P-08). */
function headerEligibilityIssues(
  order: { readonly topCode: number | null; readonly negotiationTypeCode: number | null },
  configuration: InstallationConfiguration,
): { path: string; code: string }[] {
  const issues: { path: string; code: string }[] = [];
  if (order.topCode !== null && !eligibleOrderTopCodesOf(configuration.sales).includes(order.topCode)) {
    issues.push({ path: 'topCode', code: 'order_top_not_eligible' });
  }
  if (order.negotiationTypeCode !== null && !sellableNegotiationTypes(configuration.sales).some((type) => type.code === order.negotiationTypeCode)) {
    issues.push({ path: 'negotiationTypeCode', code: 'negotiation_type_not_configured' });
  }
  return issues;
}

function headerNotEligibleError(issues: { path: string; code: string }[]): AppError {
  return new AppError('validation_failed', {
    message: 'O tipo de operação ou a condição de negociação deste pedido não está mais disponível. Edite o pedido antes de enviá-lo.',
    details: { issues },
  });
}

/**
 * Owner 2026-11-30: the operation NAME the screens show instead of the TOP code, and "Transformar em pedido" (`canConvert`, with the
 * accepted target TOPs on the detail). A quote converts while it is still editable: never sent and editable locally, or sent and
 * `canEdit` (the same mirror hint as Editar; the worker still decides live).
 */
/** Owner rule 2026-12-01: the IPI Sankhya stored, or zero on an IPI-free TOP (ZFM) before any write. */
function ipiOverrideFor(order: OrderRow, sales: InstallationConfiguration['sales']): ReturnType<typeof ipiOverrideOf> {
  return ipiOverrideOf(order.erpIpiAmount ?? null, isIpiFreeTop(sales, order.topCode));
}

function withTopInfo<T extends { readonly canEdit?: boolean | undefined }>(
  dto: T,
  order: OrderRow,
  sales: InstallationConfiguration['sales'],
  includeTargets: boolean,
): T & { topName: string | null; canConvert: boolean; convertTargets?: { code: number; name: string }[] } {
  const targets = convertTargetTopCodes(sales);
  const editable = (order.erpNumber === null && isOrderEditable(order.status as Parameters<typeof isOrderEditable>[0])) || dto.canEdit === true;
  const canConvert = canConvertQuote({ isQuote: isQuoteTopCode(order.topCode, sales), canEdit: editable, targetCount: targets.length });
  return {
    ...dto,
    topName: topNameOf(order.topCode, sales),
    canConvert,
    ...(canConvert && includeTargets ? { convertTargets: targets.map((code) => ({ code, name: topNameOf(code, sales) ?? TOP_NAME_FALLBACK })) } : {}),
  };
}

/** RT-1: minimum time between two refresh requests of the same order. */
export const ORDER_REFRESH_COOLDOWN_MS = 10_000;

@Injectable()
export class OrdersService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(OrdersRepository) private readonly orders: OrdersRepository,
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(DraftBuilder) private readonly builder: DraftBuilder,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ProductImageService) private readonly images: ProductImageService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DATABASE_HANDLE) private readonly handle: DbHandle,
    @Inject(DATASET_IDENTITY) private readonly dataset: DatasetIdentity | null,
    @Inject(ORDER_ENQUEUE_ENABLED) private readonly enqueueEnabled: boolean,
    @Inject(InstallationConfigurationService) private readonly installation: InstallationConfigurationService,
    @Inject(SellerDiscountLimitsService) private readonly sellerLimits: SellerDiscountLimitsService,
    @Inject(MinimumOrderService) private readonly minimumOrders: MinimumOrderService,
  ) {}

  /* ---------- reads ---------- */

  async list(user: CurrentUser, query: OrdersQuery): Promise<OrdersResponse> {
    if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
      throw new AppError('validation_failed', {
        details: { issues: [{ path: 'to', code: 'range_inverted', message: 'A data final não pode ser anterior à inicial.' }] },
      });
    }
    const { scope, configuration } = await this.policy.accessContext(user);
    const { rows, total } = await this.orders.list(
      {
        scope,
        search: query.search,
        status: query.status,
        group: query.group,
        customerCode: query.customerCode,
        from: query.from,
        to: query.to,
        dateField: query.dateField,
        productCodes: query.productCodes,
        productMatch: query.productMatch,
        productSearch: query.productSearch,
        ids: query.ids,
        createdByAccountId: query.mine === true ? user.accountId : undefined,
        sellerCodes: sellerFilterOf(query.sellerCode, query.sellerCodes),
        stage: query.stage,
        statuses: query.statuses,
        stages: query.stages,
        kind: query.kind,
        quoteTopCodes: quoteTopCodesOf(configuration.sales),
        orderNumber: query.orderNumber,
        invoiceNumber: query.invoiceNumber,
        topCodes: query.topCodes,
        companyCodes: query.companyCodes,
        orderNumberFrom: query.orderNumberFrom,
        orderNumberTo: query.orderNumberTo,
        loadOrderFrom: query.loadOrderFrom,
        loadOrderTo: query.loadOrderTo,
        totalFrom: query.totalFrom,
        totalTo: query.totalTo,
        customerName: query.customerName,
        sort: query.sort,
      },
      { page: query.page, pageSize: query.pageSize },
    );
    const removedIds = query.ids === undefined ? [] : await this.orders.removedIdsOf(scope, query.ids);
    return { items: await this.listItemsOf(rows), page: query.page, pageSize: query.pageSize, total, removedIds };
  }

  /** Operations (by name) and companies of the orders the caller may see: the options of the Vendas filters. */
  async filterOptions(user: CurrentUser): Promise<OrderFilterOptions> {
    const { scope, configuration } = await this.policy.accessContext(user);
    const [{ topCodes, companyCodes }, companyNames] = await Promise.all([this.orders.filterOptionCodes(scope), this.orders.companyNames()]);
    return {
      operations: topCodes.map((code) => ({ code, name: topNameOf(code, configuration.sales) ?? TOP_NAME_FALLBACK })),
      companies: companyCodes.map((code) => ({ code, name: companyNames.get(code) ?? `Empresa ${code}` })),
    };
  }

  async get(user: CurrentUser, id: string): Promise<OrderDetail> {
    const { scope } = await this.policy.accessContext(user);
    return this.detailOf(await this.loadVisible(scope, id), user.role === 'admin' || user.role === 'technical' || user.fullAccess === true);
  }

  /**
   * RT-1 "refresh this order now": the caller must see the order; the API never calls Sankhya. It only sends a content-free
   * request (the order id) to the worker over PostgreSQL NOTIFY. A request inside the per-order cooldown is dropped (still 202).
   */
  async requestRefresh(user: CurrentUser, id: string): Promise<{ accepted: boolean }> {
    const { scope } = await this.policy.accessContext(user);
    await this.loadVisible(scope, id);
    const now = this.clock().getTime();
    const last = this.refreshRequests.get(id);
    if (last !== undefined && now - last < ORDER_REFRESH_COOLDOWN_MS) return { accepted: false };
    this.refreshRequests.set(id, now);
    if (this.refreshRequests.size > 5000) {
      for (const [key, at] of this.refreshRequests) if (now - at >= ORDER_REFRESH_COOLDOWN_MS) this.refreshRequests.delete(key);
    }
    await notifyOrderRefresh(this.handle.pool, id);
    return { accepted: true };
  }

  private readonly refreshRequests = new Map<string, number>();

  /** Figures and latest orders for the dashboard, within the caller's scope. */
  async dashboardFigures(scope: CustomerScope): Promise<{ counts: OrderCounts; recent: ReturnType<typeof toOrderListItem>[] }> {
    const [counts, recent] = await Promise.all([
      this.orders.countByStatus(scope),
      this.orders.list({ scope, sort: '-updatedAt' }, { page: 1, pageSize: 5 }),
    ]);
    return { counts, recent: await this.listItemsOf(recent.rows) };
  }

  /** List items with the D-D total (net + estimated IPI), from lines and rates fetched in batch (no per-order queries). */
  private async listItemsOf(rows: readonly OrderListRow[]): Promise<ReturnType<typeof toOrderListItem>[]> {
    const lines = await this.orders.lineTotalsOf(rows.map((row) => row.order.id));
    const codes = [...new Set([...lines.values()].flatMap((list) => list.map((line) => line.productCode)))];
    const lookup = codes.length === 0 ? { codes: new Map<number, number>(), rates: new Map() } : await this.mirror.ipiLookup(codes);
    const { configuration } = await this.installation.current();
    return rows.map((row) => {
      const item = withTopInfo(toOrderListItem(row, listGrandTotal(lines.get(row.order.id) ?? [], lookup, ipiOverrideFor(row.order, configuration.sales))), row.order, configuration.sales, false);
      const named = {
        ...item,
        sellerName: row.sellerName ?? null,
        invoiceNumber: row.order.erpInvoiceNumber ?? row.stage?.invoiceNumber ?? null,
        negotiationTypeName: configuration.sales.negotiationTypes.find((type) => type.code === row.order.negotiationTypeCode)?.label ?? null,
      };
      return row.replacingDocument === true ? withoutReplacedDocument(named, row.order) : named;
    });
  }

  /* ---------- create (idempotent) ---------- */

  async create(user: CurrentUser, body: CreateOrderRequest, hooks: CreateHooks = {}): Promise<CreateResult> {
    // After authN/authZ (route guard), before everything else: also for a replay of an existing clientRequestId.
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);
    const fingerprint = orderFingerprint(body);

    const existing = await this.orders.findByClientRequestId(body.clientRequestId);
    if (existing !== null) return { order: await this.replayOf(existing, user, fingerprint, context.scope), replayed: true };

    const customer = await this.customers.requireForOrder(context.scope, body.customerCode);
    assertCustomerEligible(customer);
    const topCode = this.resolveTop(context.configuration, body.topCode);
    const carrierCode = (await this.resolveCarrier(body.carrierCode)) ?? null;
    const draft = await this.buildValid(context, customer, body);
    await this.assertWithinSellerDiscountLimit(user, customer.sellerCode, body.items);
    await this.assertMeetsMinimumOrder(user, context.configuration, { customerCode: customer.code, sellerCode: customer.sellerCode, negotiationTypeCode: body.negotiationTypeCode, topCode, belowMinimumAccepted: body.belowMinimumAccepted }, draft.draft.items);
    const at = this.clock();

    const created = await this.orders.transaction(async (tx) => {
      await hooks.beforeInsert?.(tx);
      const id = uuidv7(at.getTime());
      const row = await this.orders.insertOrder(
        {
          id,
          customerCode: customer.code,
          sellerCode: customer.sellerCode,
          createdByAccountId: user.accountId,
          status: 'draft',
          negotiationTypeCode: body.negotiationTypeCode,
          topCode,
          carrierCode,
          freightType: body.freightType ?? null,
          discountAboveLimitAccepted: body.discountAboveLimitAccepted ?? false,
          // D-O: born from the installation default (pilot 'N' = not marked), never from the request.
          expedicao: context.configuration.sales.expedicaoDefault === 'S',
          sourceOrderId: hooks.sourceOrderId ?? null,
          notes: body.notes,
          estimatedTotal: draft.totals.estimatedTotal,
          discountAuthority: this.discountAuthorityOf(user.role, draft.draft.items, context.configuration),
          version: 1,
          clientRequestId: body.clientRequestId,
          clientRequestHash: fingerprint,
          configVersionId: context.configVersionId,
          // Stamped by the server from the configuration the draft was priced against, never from the
          // request (SNK-6). The ERP environment stays unbound until an installation-level identity
          // for it is decided: an unbound order is never eligible for the ERP.
          datasetOrigin: datasetOriginForConfigurationSource(context.configuration.source.kind),
          erpEnvironment:
            datasetOriginForConfigurationSource(context.configuration.source.kind) === 'sankhya' ? (this.dataset?.environment ?? null) : null,
          createdAt: at,
          updatedAt: at,
        },
        tx,
      );
      if (row === null) return null;
      await this.orders.insertItems(id, draft.draft.items, () => uuidv7(at.getTime()), tx);
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderCreated, actorAccountId: user.accountId, detail: this.auditDetail(row, draft.draft.items.length, discountedLines(draft.draft.items)) },
        tx,
      );
      await hooks.afterInsert?.(tx, { id: row.id, itemCount: draft.draft.items.length });
      return row;
    });

    if (created === null) {
      // A concurrent request with the same id won the insert: decide like any other replay.
      const winner = await this.orders.findByClientRequestId(body.clientRequestId);
      if (winner === null) throw new AppError('conflict');
      return { order: await this.replayOf(winner, user, fingerprint, context.scope), replayed: true };
    }
    return { order: await this.detailOf(created), replayed: false };
  }

  /**
   * SHARE-1: the draft a customer built from a shared link. No signed-in actor: the owner is the seller who generated the
   * link, the customer was already checked by the caller, the prices are the server's (never the customer's) and every
   * line is revalidated by the same draft builder (closed pack, sellable, priced). No discount, no header fields: the seller
   * completes them. `claim` runs first in the transaction and returns false when the link was already used (a concurrent send);
   * then nothing is written and `null` is returned. Throws `validation_failed` with the failing `items[n]` paths.
   */
  async createFromCustomerLink(input: CustomerLinkOrderInput): Promise<OrderRow | null> {
    const { configuration, customer } = input;
    const outcome = await this.builder.build(
      {
        customer: { code: customer.code, sellerCode: customer.sellerCode, priceTableCode: customer.priceTableCode },
        negotiationTypeCode: null,
        notes: input.notes,
        items: input.items.map((item) => ({ productCode: item.productCode, quantity: item.quantity, discountPercent: '0' })),
      },
      configuration,
    );
    if (!outcome.ok) {
      throw new AppError('validation_failed', {
        details: { issues: outcome.issues.map((issue) => ({ path: issue.path, code: issue.code })) },
      });
    }
    const top = resolveOrderTopCode(undefined, configuration.sales);
    // Checked before the link is claimed: a refusal or a question leaves the link usable. No negotiation type yet: the seller rule applies.
    await this.assertMeetsMinimumOrder(
      { role: input.ownerRole },
      configuration,
      { customerCode: customer.code, sellerCode: customer.sellerCode, negotiationTypeCode: null, topCode: top.ok ? top.value : null, belowMinimumAccepted: input.belowMinimumAccepted },
      outcome.draft.items,
    );
    const at = this.clock();
    const origin = datasetOriginForConfigurationSource(configuration.source.kind);
    return this.orders.transaction(async (tx) => {
      if (!(await input.claim(tx))) return null;
      const id = uuidv7(at.getTime());
      const row = await this.orders.insertOrder(
        {
          id,
          customerCode: customer.code,
          sellerCode: customer.sellerCode,
          createdByAccountId: input.ownerAccountId,
          status: 'draft',
          origin: 'customer_link',
          customerShareLinkId: input.linkId,
          negotiationTypeCode: null,
          topCode: top.ok ? top.value : null,
          carrierCode: null,
          freightType: null,
          discountAboveLimitAccepted: false,
          expedicao: configuration.sales.expedicaoDefault === 'S',
          sourceOrderId: null,
          notes: input.notes,
          estimatedTotal: outcome.totals.estimatedTotal,
          discountAuthority: this.discountAuthorityOf('seller', outcome.draft.items, configuration),
          version: 1,
          // One order per link: the link id is the idempotency key (the unique index also stops a double insert).
          clientRequestId: input.linkId,
          clientRequestHash: null,
          configVersionId: input.configVersionId,
          datasetOrigin: origin,
          erpEnvironment: origin === 'sankhya' ? (this.dataset?.environment ?? null) : null,
          createdAt: at,
          updatedAt: at,
        },
        tx,
      );
      // The claim already marked the link used: an order that was not inserted must roll the claim back, never commit it alone.
      if (row === null) throw new Error('customer link order was not inserted');
      await this.orders.insertItems(id, outcome.draft.items, () => uuidv7(at.getTime()), tx);
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderCreated, actorAccountId: input.ownerAccountId, detail: this.auditDetail(row, outcome.draft.items.length) },
        tx,
      );
      await input.afterInsert(tx, { id: row.id, itemCount: outcome.draft.items.length });
      return row;
    });
  }

  /** Negotiation type most used in the customer's Force orders. Same scope rule as every customer read (404 outside it). */
  async orderHabits(user: CurrentUser, customerCode: number): Promise<CustomerOrderHabits> {
    const { scope } = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(scope, customerCode);
    const habits = await this.orders.orderHabitsOf(scope, customer.code);
    return {
      orderCount: habits.orderCount,
      mostUsedNegotiationTypeCode: habits.negotiationTypeCode,
      mostUsedNegotiationOrderCount: habits.negotiationOrderCount,
      lastFreightType: freightTypeOf(habits.lastFreightType),
    };
  }

  /**
   * "Repetir último pedido" (Phase C): a NEW, independent draft from the customer's own most recent
   * NON-cancelled order recorded in Force — never from Sankhya/ERP history, which is not
   * mirrored here. Only `productCode` and `quantity` are copied; lines are revalidated against the
   * CURRENT catalog by the very same classification a template use goes through, so removed,
   * inactive, hidden, not sellable or unpriced lines are left out and reported, never priced by guess.
   * The new draft goes through the ordinary `create` path, so it gets the customer's CURRENT seller
   * (which may differ from the source order's seller) and its own price, totals and idempotency. The
   * source order is only read here, never locked or mutated: unlike a template it has no version field
   * to protect, and nothing about this flow can change it.
   */
  async repeatLast(user: CurrentUser, customerCode: number, body: RepeatLastOrderRequest): Promise<RepeatLastOrderResult> {
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(context.scope, customerCode);
    assertCustomerEligible(customer);

    // Idempotency comes first, before any resolution of "the latest order" or reclassification of its
    // lines: both depend on mutable state (order history, catalog, prices), so a legitimate retry of
    // the same `clientRequestId` (e.g. after a client timeout) could otherwise recompute a different
    // item set, or find no usable source at all, and wrongly surface `no_previous_order` /
    // `no_usable_lines` / `idempotency_conflict` for what should be a transparent replay of the draft
    // already created. `skippedLines` is not persisted with the order, so a replay reports none: the
    // guarantee owed to a retry is the created draft itself (same id, same items), not a replay of the
    // original informational skip list.
    const priorOrder = await this.orders.findByClientRequestId(body.clientRequestId);
    if (priorOrder !== null) {
      const sameRequest =
        priorOrder.createdByAccountId === user.accountId &&
        priorOrder.customerCode === customer.code &&
        isCustomerInScope({ sellerCode: priorOrder.sellerCode }, context.scope);
      if (!sameRequest) throw new AppError('idempotency_conflict');
      return { result: { order: await this.detailOf(priorOrder), skippedLines: [] }, replayed: true };
    }

    const source = await this.orders.findLatestForCustomer(context.scope, customer.code);
    if (source === null) {
      throw new AppError('conflict', {
        message: 'Nenhum pedido anterior registrado no Force para este cliente.',
        details: { reason: 'no_previous_order' },
      });
    }
    const sourceItems = await this.orders.itemsOf(source.id);

    const { usable, skipped } = await this.builder.classifyTemplateLines(
      { code: customer.code, sellerCode: customer.sellerCode, priceTableCode: customer.priceTableCode },
      sourceItems.map((item) => ({
        lineNo: item.lineNo,
        productCode: item.productCode,
        quantity: normalizeDecimalString(item.quantity),
      })),
      context.configuration,
    );
    if (usable.length === 0) {
      throw new AppError('conflict', {
        message:
          'Nenhum item do último pedido pode ser pedido agora (produtos removidos, inativos, indisponíveis ou sem preço). Nenhum pedido foi criado.',
        details: { reason: 'no_usable_lines', skippedLines: presentSkips(user.role, skipped) },
      });
    }

    const { order, replayed } = await this.create(
      user,
      {
        clientRequestId: body.clientRequestId,
        expectedDataset: body.expectedDataset,
        belowMinimumAccepted: body.belowMinimumAccepted,
        customerCode: customer.code,
        negotiationTypeCode: null,
        // The latest order's freight, or the customer's last choice when that order had none (the seller can change it).
        freightType: freightTypeOf(source.freightType) ?? freightTypeOf((await this.orders.orderHabitsOf(context.scope, customer.code)).lastFreightType),
        notes: null,
        items: usable.map((line) => ({ productCode: line.productCode, quantity: line.quantity })),
      },
      {
        afterInsert: async (tx, created) => {
          await this.audit.record(
            {
              action: AUDIT_ACTIONS.orderRepeatedFromLast,
              actorAccountId: user.accountId,
              detail: {
                sourceOrderId: source.id,
                orderId: created.id,
                customerCode: customer.code,
                usedCount: created.itemCount,
                skippedCount: skipped.length,
              },
            },
            tx,
          );
        },
      },
    );
    return { result: { order, skippedLines: presentSkips(user.role, skipped) }, replayed };
  }

  /**
   * "Duplicar como pedido" (D-B): a NEW, independent draft with the installation's default order TOP from an order that
   * carries the quotation TOP. A quotation is only an order with another TOP, so there is no new state machine: the
   * source is read, never locked or changed; the new draft goes through the ordinary `create` path (current seller,
   * current prices, revalidated lines, its own idempotency by `clientRequestId`). Lines, discounts, negotiation type
   * and notes are copied; lines that cannot be ordered now are reported in `skippedLines`, never priced by guess.
   */
  async duplicateAsOrder(user: CurrentUser, sourceId: string, body: DuplicateAsOrderRequest): Promise<RepeatLastOrderResult> {
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);

    // Idempotency first (see `repeatLast`): a retry must not depend on mutable state.
    const priorOrder = await this.orders.findByClientRequestId(body.clientRequestId);
    if (priorOrder !== null) {
      const sameRequest =
        priorOrder.createdByAccountId === user.accountId &&
        priorOrder.sourceOrderId === sourceId &&
        isCustomerInScope({ sellerCode: priorOrder.sellerCode }, context.scope);
      if (!sameRequest) throw new AppError('idempotency_conflict');
      return { result: { order: await this.detailOf(priorOrder), skippedLines: [] }, replayed: true };
    }

    const source = await this.loadVisible(context.scope, sourceId);
    if (!isQuotationTopCode(source.topCode, context.configuration.sales)) {
      throw new AppError('conflict', { message: 'Só é possível duplicar como pedido um orçamento.', details: { reason: 'not_a_quotation' } });
    }
    const targetTop = context.configuration.sales.orderTopCode;
    if (targetTop === null) {
      throw new AppError('conflict', { message: 'A instalação não tem um tipo de operação de pedido configurado.', details: { reason: 'order_top_not_configured' } });
    }
    const customer = await this.customers.requireForOrder(context.scope, source.customerCode);
    assertCustomerEligible(customer);

    const sourceItems = await this.orders.itemsOf(source.id);
    const { usable, skipped } = await this.builder.classifyTemplateLines(
      { code: customer.code, sellerCode: customer.sellerCode, priceTableCode: customer.priceTableCode },
      sourceItems.map((item) => ({ lineNo: item.lineNo, productCode: item.productCode, quantity: normalizeDecimalString(item.quantity) })),
      context.configuration,
    );
    if (usable.length === 0) {
      throw new AppError('conflict', {
        message: 'Nenhum item do orçamento pode ser pedido agora (produtos removidos, inativos, indisponíveis ou sem preço). Nenhum pedido foi criado.',
        details: { reason: 'no_usable_lines', skippedLines: presentSkips(user.role, skipped) },
      });
    }
    const discountByLine = new Map(sourceItems.map((item) => [item.lineNo, normalizeDecimalString(item.discountPercent)]));
    const negotiationTypeCode =
      source.negotiationTypeCode !== null && sellableNegotiationTypes(context.configuration.sales).some((t) => t.code === source.negotiationTypeCode)
        ? source.negotiationTypeCode
        : null;

    const { order, replayed } = await this.create(
      user,
      {
        clientRequestId: body.clientRequestId,
        expectedDataset: body.expectedDataset,
        belowMinimumAccepted: body.belowMinimumAccepted,
        customerCode: customer.code,
        topCode: targetTop,
        carrierCode: source.carrierCode !== null && (await this.mirror.carrierIsActive(source.carrierCode)) ? source.carrierCode : null,
        negotiationTypeCode,
        notes: source.notes,
        items: usable.map((line) => {
          const discount = discountByLine.get(line.lineNo ?? -1);
          return {
            productCode: line.productCode,
            quantity: line.quantity,
            ...(discount === undefined || discount === '0' ? {} : { discountPercent: discount }),
          };
        }),
      },
      {
        sourceOrderId: source.id,
        afterInsert: async (tx, created) => {
          await this.audit.record(
            {
              action: AUDIT_ACTIONS.orderDuplicatedAsOrder,
              actorAccountId: user.accountId,
              detail: { sourceOrderId: source.id, orderId: created.id, customerCode: customer.code, usedCount: created.itemCount, skippedCount: skipped.length },
            },
            tx,
          );
        },
      },
    );
    return { result: { order, skippedLines: presentSkips(user.role, skipped) }, replayed };
  }

  /**
   * The optional carrier (D-C): `undefined` = not named (keep/none), `null` = none, a code must be an active mirrored carrier.
   */
  private async resolveCarrier(requested: number | null | undefined): Promise<number | null | undefined> {
    if (requested === undefined || requested === null) return requested;
    if (!(await this.mirror.carrierIsActive(requested))) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'carrierCode', code: 'carrier_unknown' }] } });
    }
    return requested;
  }

  /** The TOP an order is stored with: server-side eligibility (D-A), never the client's word. */
  private resolveTop(configuration: InstallationConfiguration, requested: number | null | undefined): number | null {
    const resolved = resolveOrderTopCode(requested, configuration.sales);
    if (!resolved.ok) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'topCode', code: resolved.code }] } });
    }
    return resolved.value;
  }

  private async replayOf(existing: OrderRow, user: CurrentUser, fingerprint: string, scope: CustomerScope): Promise<OrderDetail> {
    // Another account, another content, or an order the caller may no longer see: the id is simply
    // unusable. The response never says which, nor shows anything about the existing order.
    const sameRequest =
      existing.createdByAccountId === user.accountId &&
      existing.clientRequestHash === fingerprint &&
      isCustomerInScope({ sellerCode: existing.sellerCode }, scope);
    if (!sameRequest) throw new AppError('idempotency_conflict');
    return this.detailOf(existing);
  }

  /* ---------- replace / delete ---------- */

  async replace(user: CurrentUser, id: string, body: ReplaceOrderRequest): Promise<OrderDetail> {
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);
    const current = await this.loadMutable(context.scope, id);
    this.assertEditable(current, body.expectedVersion);
    await this.assertMayResend(user, current);
    assertOriginMatchesConfiguration(current.datasetOrigin, context.configuration.source.kind);
    // The stored customer too: an order of one who left the portfolio is not moved to another by its old seller.
    await this.assertStillHeld(context.scope, current.customerCode);

    const customer = await this.customers.requireForOrder(context.scope, body.customerCode);
    assertCustomerEligible(customer);
    // No TOP in the request keeps the order's current one; a named TOP must be eligible.
    const requestedTop = body.topCode === undefined ? undefined : this.resolveTop(context.configuration, body.topCode);
    const requestedCarrier = await this.resolveCarrier(body.carrierCode);
    const draft = await this.buildValid(context, customer, body);
    await this.assertWithinSellerDiscountLimit(user, customer.sellerCode, body.items);
    await this.assertMeetsMinimumOrder(user, context.configuration, { customerCode: customer.code, sellerCode: customer.sellerCode, negotiationTypeCode: body.negotiationTypeCode, topCode: requestedTop === undefined ? current.topCode : requestedTop }, draft.draft.items);
    const at = this.clock();

    const updated = await this.orders.transaction(async (tx) => {
      // The read above was unlocked: decide again on the locked row so two writers cannot both win.
      const locked = await this.orders.findById(id, tx, true);
      // Scope first, on the locked row: a concurrent change may have moved the order out of the caller's
      // scope, and then it must look exactly like a missing one (never a version_conflict that shows it exists).
      this.assertInScope(context.scope, locked);
      this.assertEditable(locked, body.expectedVersion);
      assertOriginMatchesConfiguration(locked.datasetOrigin, context.configuration.source.kind);

      // DISC-5: the status follows the role of the draft's OWNER, never of whoever saves it (a manager editing a
      // seller's draft does not widen it). ORD-1: an edit returns a reprovado or waiting order to draft and closes the
      // pending approval, so no stale approval can ever release the edited lines.
      const ownerRole = await this.ownerRoleOf(locked, tx);
      const invalidated = await this.orders.invalidatePendingApproval(id, at, tx);
      const row = await this.orders.updateOrder(
        id,
        {
          customerCode: customer.code,
          sellerCode: customer.sellerCode,
          negotiationTypeCode: body.negotiationTypeCode,
          topCode: requestedTop === undefined ? locked.topCode : requestedTop,
          carrierCode: requestedCarrier === undefined ? locked.carrierCode : requestedCarrier,
          freightType: body.freightType === undefined ? locked.freightType : body.freightType,
          discountAboveLimitAccepted: body.discountAboveLimitAccepted === undefined ? locked.discountAboveLimitAccepted : body.discountAboveLimitAccepted,
          notes: body.notes,
          estimatedTotal: draft.totals.estimatedTotal,
          status: statusAfterEdit(locked.status as Parameters<typeof statusAfterEdit>[0]),
          discountAuthority: this.discountAuthorityOf(ownerRole, draft.draft.items, context.configuration),
          version: locked.version + 1,
          configVersionId: context.configVersionId,
          updatedAt: at,
        },
        tx,
      );
      await this.orders.deleteItems(id, tx);
      await this.orders.insertItems(id, draft.draft.items, () => uuidv7(at.getTime()), tx);
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderReplaced, actorAccountId: user.accountId, detail: this.auditDetail(row, draft.draft.items.length, discountedLines(draft.draft.items)) },
        tx,
      );
      if (invalidated) {
        await this.audit.record(
          { action: AUDIT_ACTIONS.orderApprovalInvalidated, actorAccountId: user.accountId, detail: { orderId: id, reason: 'edited', previousStatus: locked.status } },
          tx,
        );
      }
      return row;
    });
    return this.detailOf(updated);
  }

  /**
   * "Editar pedido" (owner ruling 2026-11-27): an order already in Sankhya is edited by deleting its UNCONFIRMED note and
   * recreating it. Everything a creation checks is checked again here (scope, customer, TOP/carrier, prices, discount authority,
   * header); the API only records the command and the priced snapshot in the outbox (`edit_order`). The worker revalidates the
   * eligibility live, deletes the old note and applies the snapshot (a refused edit leaves the order untouched).
   * Idempotent per `clientRequestId`: a repeated tap answers the current state and queues nothing new.
   */
  async edit(user: CurrentUser, id: string, body: EditOrderRequest): Promise<OrderDetail> {
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);
    const current = await this.loadMutable(context.scope, id);
    const recorded = await findEditCommandOrder(this.handle.db, body.clientRequestId);
    if (recorded !== null) {
      // The same tap again (or the app repeating a request whose answer was lost). Another order's key is simply unusable.
      if (recorded !== id) throw new AppError('idempotency_conflict');
      return this.detailOf(current, false, context.configuration);
    }
    if (current.status === 'queued' || current.status === 'unknown') {
      throw new AppError('conflict', { message: 'O pedido está em envio ao Sankhya. Aguarde para editar.', details: { reason: 'delivery_in_progress' } });
    }
    if (current.status !== 'sent' && current.status !== 'rejected') throw new AppError('order_not_editable');
    await this.assertMayResend(user, current);
    await this.assertStillHeld(context.scope, current.customerCode);
    if (current.version !== body.expectedVersion) throw new AppError('version_conflict', { details: { currentVersion: current.version } });
    assertOriginMatchesConfiguration(current.datasetOrigin, context.configuration.source.kind);
    if (!this.enqueueEnabled) throw new AppError('erp_submission_disabled');

    // Mirror hint only (the worker decides live, fail-closed): an order the Force already knows is confirmed or further is refused now.
    const stage = current.erpNumber === null ? null : await this.orders.erpStageOf(current.id);
    if (!canEditFromStage(stage === null ? null : { code: stage.stage }, current.erpNumber !== null, current.status, stage?.invoiceNumber ?? null)) {
      throw new AppError('conflict', {
        message: 'Este pedido já foi confirmado ou avançou no Sankhya e não pode mais ser editado. Use Duplicar.',
        details: { reason: 'not_editable_in_erp' },
      });
    }
    if (current.status === 'rejected' && current.erpNumber === null) {
      const last = await this.orders.lastDeliveryErrorOf(current.id);
      if (erpDeliveryOf(current.status, last?.errorClass ?? null, last?.message ?? null)?.errorCode === 'ambiguous_origin') {
        throw new AppError('conflict', { message: 'Há mais de uma nota com este pedido no Sankhya. Peça à TI para conferir.', details: { reason: 'ambiguous_origin' } });
      }
    }

    const customer = await this.customers.requireForOrder(context.scope, body.customerCode);
    assertCustomerEligible(customer);
    const requestedTop = body.topCode === undefined ? undefined : this.resolveTop(context.configuration, body.topCode);
    const requestedCarrier = await this.resolveCarrier(body.carrierCode);
    const draft = await this.buildValid(context, customer, body);
    await this.assertWithinSellerDiscountLimit(user, customer.sellerCode, body.items);
    await this.assertMeetsMinimumOrder(user, context.configuration, { customerCode: customer.code, sellerCode: customer.sellerCode, negotiationTypeCode: body.negotiationTypeCode, topCode: requestedTop === undefined ? current.topCode : requestedTop }, draft.draft.items);
    const topCode = requestedTop === undefined ? current.topCode : requestedTop;
    const carrierCode = requestedCarrier === undefined ? current.carrierCode : requestedCarrier;
    const freightType = body.freightType === undefined ? current.freightType : body.freightType;

    const headerIssues = headerEligibilityIssues({ topCode, negotiationTypeCode: body.negotiationTypeCode }, context.configuration);
    if (headerIssues.length > 0) throw headerNotEligibleError(headerIssues);
    const issues = [
      ...orderHeaderIssues({ topCode, negotiationTypeCode: body.negotiationTypeCode, freightType: freightTypeOf(freightType), carrierCode }).map((code) => ({ path: HEADER_ISSUE_PATH[code], code })),
      ...orderErpIssues(
        draft.draft.items.map((item) => ({ lineNo: item.lineNo, discountPercent: normalizeDecimalString(item.discountPercent), priceState: item.priceState, unit: item.unit })),
      ).map((issue) => ({ path: issue.lineNo === 0 ? 'items' : `items.${issue.lineNo}`, code: issue.code })),
    ];
    if (issues.length > 0) throw new AppError('validation_failed', { details: { issues } });

    // Discount authority of the owner's role, as in a first send (force mode only; in erp mode the ERP decides).
    const ownerRole = await this.ownerRoleOf(current);
    const authority = recomputeOrderAuthority(draft.draft.items, ownerRole, context.configuration.sales.discountAuthority);
    if (discountAuthorityModeOf(context.configuration.sales.discountAuthority) === 'force') {
      if (authority.status === 'blocked') throw new AppError('discount_blocked', { details: { reason: authority.reason } });
      if (authority.level !== null) {
        throw new AppError('conflict', {
          message: 'O desconto deste pedido agora exige aprovação. Exclua o pedido e confirme um novo.',
          details: { reason: 'approval_required_before_resend' },
        });
      }
    }

    const at = this.clock();
    const snapshot: OrderEditSnapshot = {
      header: {
        customerCode: customer.code,
        sellerCode: customer.sellerCode,
        negotiationTypeCode: body.negotiationTypeCode,
        topCode,
        carrierCode,
        freightType,
        discountAboveLimitAccepted: body.discountAboveLimitAccepted === undefined ? current.discountAboveLimitAccepted : body.discountAboveLimitAccepted,
        notes: body.notes,
        estimatedTotal: draft.totals.estimatedTotal,
        discountAuthority: authority.status,
        configVersionId: context.configVersionId,
      },
      items: draft.draft.items.map((item) => ({
        lineNo: item.lineNo,
        productCode: item.productCode,
        productDescription: item.productDescription,
        unit: item.unit,
        quantity: item.quantity,
        unitListPrice: item.unitListPrice,
        priceState: item.priceState,
        priceTableCode: item.priceTableCode,
        priceVersionId: item.priceVersionId,
        discountPercent: item.discountPercent,
        estimatedLineTotal: item.estimatedLineTotal,
      })),
    };

    const result = await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(id, tx, true);
      this.assertInScope(context.scope, locked);
      if (locked.status !== current.status || locked.version !== current.version || locked.erpNumber !== current.erpNumber) {
        throw new AppError('version_conflict', { details: { currentVersion: locked.version } });
      }
      const queued = await enqueueOrderEdit(tx, locked, { clientRequestId: body.clientRequestId, actorAccountId: user.accountId, snapshot }, at);
      if (queued.kind === 'replay') return locked;
      await this.audit.record(
        {
          action: AUDIT_ACTIONS.orderEditRequested,
          actorAccountId: user.accountId,
          detail: { ...this.auditDetail(queued.order, snapshot.items.length), ...(locked.erpNumber === null ? {} : { oldErpNumber: locked.erpNumber }), previousStatus: locked.status },
        },
        tx,
      );
      return queued.order;
    });
    return this.detailOf(result, false, context.configuration);
  }

  /**
   * D-Y: there is no discarded state. The seller deletes a quote/order that never reached Sankhya (no ERP number,
   * nothing queued or in flight); a manager or admin deletes any visible one. Physical deletion with the items, the
   * approval requests and the delivery records, and one audit event (who, number, customer, total) in the same transaction.
   */
  async remove(user: CurrentUser, id: string): Promise<void> {
    const { scope } = await this.policy.accessContext(user);
    const current = await this.loadMutable(scope, id);
    this.assertDeletable(current);

    await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(id, tx, true);
      this.assertInScope(scope, locked);
      this.assertDeletable(locked);
      if ((await deleteOrderDeliveries(tx, id)) === 'busy') {
        throw new AppError('conflict', {
          message: 'O envio ao Sankhya está em andamento. Aguarde a conclusão do envio.',
          details: { reason: 'delivery_in_progress' },
        });
      }
      const itemCount = (await this.orders.itemsOf(id, tx)).length;
      await this.orders.deleteOrder(id, tx);
      await this.audit.record(
        {
          action: AUDIT_ACTIONS.orderDeleted,
          actorAccountId: user.accountId,
          detail: { ...this.auditDetail(locked, itemCount), status: locked.status, estimatedTotal: locked.estimatedTotal },
        },
        tx,
      );
    });
  }

  /**
   * "Transformar em pedido" (owner 2026-11-30; replaces the D-U (a) fixed-TOP conversion). The target is chosen by the caller
   * among the eligible TOPs that are not quotes. Lines and negotiation are the stored ones; the client sends none.
   *  - quote with no Sankhya number (never sent, or refused/rejected before getting one) and editable locally: same record, TOP = the target; a pending approval is closed
   *    like after any edit (ORD-1);
   *  - quote that has a Sankhya number: the Editar path (EDIT-1): `edit_order` is queued with the stored lines and the
   *    new TOP; the worker revalidates live (fail-closed), deletes the quote note and recreates it as the order with the same origin
   *    (SNK-4) and the history of the old NUNOTA. Nothing here talks to Sankhya.
   * Idempotent per `clientRequestId` on the sent path (outbox origin id); on the local path a repeat after success answers the order.
   */
  async convertQuote(user: CurrentUser, id: string, body: ConvertQuoteRequest): Promise<OrderDetail> {
    assertDatasetMatches(this.dataset, body.expectedDataset);
    const context = await this.policy.accessContext(user);
    const current = await this.loadMutable(context.scope, id);
    const sales = context.configuration.sales;
    const targetTop = body.topCode;
    // The same tap again after the edit was queued: the answer is the current state (the edit path replays by its key).
    const recorded = await findEditCommandOrder(this.handle.db, body.clientRequestId);
    if (recorded !== null) {
      if (recorded !== id) throw new AppError('idempotency_conflict');
      return this.detailOf(current, false, context.configuration);
    }
    if (!convertTargetTopCodes(sales).includes(targetTop)) {
      throw new AppError('validation_failed', {
        message: 'Escolha um tipo de operação de pedido para transformar o orçamento.',
        details: { issues: [{ path: 'topCode', code: 'convert_target_not_allowed' }] },
      });
    }
    if (!isQuoteTopCode(current.topCode, sales)) {
      // A local conversion that already happened (same target, version moved by it) is a success, not a conflict.
      if (current.erpNumber === null && current.topCode === targetTop && current.version === body.expectedVersion + 1) {
        return this.detailOf(current, false, context.configuration);
      }
      throw new AppError('conflict', { message: 'Só é possível transformar um orçamento em pedido.', details: { reason: 'not_a_quotation' } });
    }
    const local = (order: OrderRow): boolean => order.erpNumber === null && isOrderEditable(order.status as Parameters<typeof isOrderEditable>[0]);
    if (!local(current)) {
      // Already in Sankhya (or refused after a send): same rules, same command and same worker as Editar, with the new TOP.
      const items = await this.orders.itemsOf(id);
      await this.assertMeetsMinimumOrder(user, context.configuration, { customerCode: current.customerCode, sellerCode: current.sellerCode, negotiationTypeCode: current.negotiationTypeCode, topCode: targetTop, belowMinimumAccepted: body.belowMinimumAccepted }, items);
      return this.edit(user, id, {
        clientRequestId: body.clientRequestId,
        expectedVersion: body.expectedVersion,
        expectedDataset: body.expectedDataset,
        customerCode: current.customerCode,
        topCode: targetTop,
        carrierCode: current.carrierCode,
        freightType: freightTypeOf(current.freightType),
        discountAboveLimitAccepted: current.discountAboveLimitAccepted,
        negotiationTypeCode: current.negotiationTypeCode,
        notes: current.notes,
        items: items.map((item) => ({ productCode: item.productCode, quantity: normalizeDecimalString(item.quantity), discountPercent: normalizeDecimalString(item.discountPercent) })),
      });
    }
    if (current.version !== body.expectedVersion) throw new AppError('version_conflict', { details: { currentVersion: current.version } });
    await this.assertStillHeld(context.scope, current.customerCode);
    const check = (order: OrderRow): void => {
      if (!isQuoteTopCode(order.topCode, sales)) {
        throw new AppError('conflict', { message: 'Só é possível transformar um orçamento em pedido.', details: { reason: 'not_a_quotation' } });
      }
      if (!local(order)) throw new AppError('order_not_editable');
    };
    check(current);
    // The same header check as sending (TOP x negotiation type) against the target TOP, so the answer is the send error.
    const headerIssues = headerEligibilityIssues({ topCode: targetTop, negotiationTypeCode: current.negotiationTypeCode }, context.configuration);
    if (headerIssues.length > 0) throw headerNotEligibleError(headerIssues);
    // Converting saves a new document: the minimum order applies against the target operation (its IPI).
    await this.assertMeetsMinimumOrder(user, context.configuration, { customerCode: current.customerCode, sellerCode: current.sellerCode, negotiationTypeCode: current.negotiationTypeCode, topCode: targetTop, belowMinimumAccepted: body.belowMinimumAccepted }, await this.orders.itemsOf(id));
    const at = this.clock();
    const updated = await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(id, tx, true);
      this.assertInScope(context.scope, locked);
      check(locked);
      if (locked.version !== body.expectedVersion) throw new AppError('version_conflict', { details: { currentVersion: locked.version } });
      const invalidated = await this.orders.invalidatePendingApproval(id, at, tx);
      const row = await this.orders.updateOrder(
        id,
        {
          topCode: targetTop,
          convertedFromQuote: true,
          status: statusAfterEdit(locked.status as Parameters<typeof statusAfterEdit>[0]),
          version: locked.version + 1,
          updatedAt: at,
        },
        tx,
      );
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderConverted, actorAccountId: user.accountId, detail: { orderId: id, fromTopCode: locked.topCode, toTopCode: targetTop, approvalInvalidated: invalidated } },
        tx,
      );
      return row;
    });
    return this.detailOf(updated);
  }

  /* ---------- submit ---------- */

  /**
   * Submission of an order. The discount authority is RECOMPUTED here from the stored lines, under the current
   * limits and with the role of the draft's owner (DISC-5, Q12); the stored `discount_authority` is never trusted.
   *  - above the director ceiling: refused, 409 `discount_blocked` (the draft stays saved, Q12);
   *  - above the owner's authority: the order goes to `awaiting_approval` and one approval request is created, in the
   *    same transaction (ORD-2, DISC-4); submitting an order already waiting changes nothing (idempotent);
   *  - within authority: ERP submission is disabled until its write-safety gates close (SNK-4, SNK-6): the attempt is
   *    audited and refused. No outbox row, no job, no gateway call.
   * Nothing here approves anything: only an explicit approval action does.
   */
  async submit(user: CurrentUser, id: string): Promise<OrderDetail> {
    const context = await this.policy.accessContext(user);
    const { scope } = context;
    const order = await this.loadMutable(scope, id);
    if (order.status === 'awaiting_approval') return this.detailOf(order, false, context.configuration);
    if (order.status === 'approval_rejected') {
      throw new AppError('conflict', {
        message: 'Este pedido foi reprovado na aprovação de desconto. Edite o pedido antes de enviá-lo novamente.',
        details: { reason: 'edit_before_resubmitting' },
      });
    }
    // Replay of the same send (a double click, or the app repeating a request whose answer was lost): an order the delivery already
    // took is answered with its CURRENT state and never queues a second delivery (one integration_outbox row per order id, SNK-4).
    if (order.status === 'queued' || order.status === 'sent' || order.status === 'unknown') return this.detailOf(order, false, context.configuration);
    // D-AA "Reenviar": a rejected delivery passes through every check of a first send (customer, authority, ERP binding).
    if (order.status !== 'draft' && order.status !== 'approved' && order.status !== 'rejected') throw new AppError('order_not_editable');
    // The order keeps its seller code, the customer may not: only who holds the customer NOW may send (P-08, P-21).
    await this.assertStillHeld(scope, order.customerCode);
    await this.assertMayResend(user, order);
    if (order.status === 'rejected') {
      // K2: several ERP notes carry this order's origin id; resending could make it worse. IT checks the ERP first.
      const last = await this.orders.lastDeliveryErrorOf(order.id);
      const lastCode = erpDeliveryOf(order.status, last?.errorClass ?? null, last?.message ?? null)?.errorCode;
      // D-AK: the note already exists in the ERP with other values than the order; resending only links to it and rejects again.
      if (order.erpNumber !== null && lastCode !== undefined && lastCode !== null && ERP_DIVERGENCE_CODES.has(lastCode)) {
        throw new AppError('conflict', {
          message: `A nota nº ${order.erpNumber} já existe no Sankhya com valores diferentes do pedido. Peça à TI para conferir; o Force não reenvia.`,
          details: { reason: 'delivery_diverged' },
        });
      }
      if (lastCode === 'ambiguous_origin') {
        throw new AppError('conflict', {
          message: 'Há mais de uma nota com este pedido no Sankhya. Peça à TI para conferir.',
          details: { reason: 'ambiguous_origin' },
        });
      }
    }
    // The server revalidates the customer NOW, not at draft time: a draft whose customer became ineligible
    // is refused and flagged (needs_review), never sent and never silently altered.
    const [state] = [...(await this.mirror.customerStates([order.customerCode])).values()];
    const block = customerOrderBlock(state === undefined || !state.live ? null : this.eligibilityOf(state));
    if (block !== null) {
      await this.audit.record({
        action: AUDIT_ACTIONS.orderSubmitCustomerIneligible,
        actorAccountId: user.accountId,
        detail: { ...this.auditDetail(order, 0), reason: block },
      });
      throw new AppError('customer_ineligible', { details: { reason: block } });
    }
    // Owner ruling 2026-11-13: the products and their prices are revalidated NOW. A product that left the mobile catalog, or
    // that has no price above zero in the customer's table, blocks sending; the draft is never changed.
    const blocks = await this.sendBlocksOf(order, context.configuration);
    if (blocks.length > 0) {
      await this.audit.record({
        action: AUDIT_ACTIONS.orderSubmitAttempted,
        actorAccountId: user.accountId,
        detail: { ...this.auditDetail(order, 0), outcome: 'product_blocked', blockedLines: blocks.length },
      });
      throw new AppError('validation_failed', {
        message: [...new Set(blocks.map((block) => block.message))].join('; '),
        details: { issues: blocks.map((block) => ({ path: block.code === 'product_without_price' ? `items[${block.lineNo - 1}].priceState` : `items[${block.lineNo - 1}].productCode`, code: block.code })) },
      });
    }
    // Owner ruling 2026-12-09 (P-08, P-10): the per-seller limit (product > nearest group > general > default > DESCMAX) is a GATE for a seller:
    // a line above it is refused here with the same message as on save, whatever the device had (an old draft is corrected first).
    // A manager or admin is not limited by the per-seller rules. No approval flow for this limit.
    await this.assertWithinSellerDiscountLimit(
      user,
      order.sellerCode,
      (await this.orders.itemsOf(order.id)).map((line) => ({ productCode: line.productCode, discountPercent: line.discountPercent })),
      async (lineNos) =>
        this.audit.record({
          action: AUDIT_ACTIONS.orderSubmitDiscountAboveLimit,
          actorAccountId: user.accountId,
          detail: { ...this.auditDetail(order, 0), exceededLines: lineNos.length, acknowledged: false },
        }),
    );
    // Owner 2026-12-10: the minimum order is checked again with the rules in force NOW (an old draft opens, but does not leave).
    await this.assertMeetsMinimumOrder(user, context.configuration, order, await this.orders.itemsOf(order.id));
    // Security review MEDIUM-2 (P-08): the TOP and the negotiation type stored on the draft are revalidated against the
    // CURRENT configuration; one that left the eligible set blocks sending and the draft is never changed.
    const headerIssues = headerEligibilityIssues(order, context.configuration);
    if (headerIssues.length > 0) {
      await this.audit.record({
        action: AUDIT_ACTIONS.orderSubmitAttempted,
        actorAccountId: user.accountId,
        detail: { ...this.auditDetail(order, 0), outcome: 'header_not_eligible', issues: headerIssues.length },
      });
      throw headerNotEligibleError(headerIssues);
    }
    // Owner 2026-12-17 (P-09): a price that changed since the order was built stops the send; the seller updates it, never the server.
    await this.assertPricesStillCurrent(user, context, order);
    // An approved order was released by an explicit approval of these very lines (an edit would have reset it).
    // Discount authority is a Force rule only in `force` mode (D-M). In `erp` mode (default) the ERP decides
    // and only structural validity is checked here (below).
    const forceMode = discountAuthorityModeOf(context.configuration.sales.discountAuthority) === 'force';
    const authority = order.status === 'approved' || !forceMode ? null : await this.recomputeAuthority(order, context.configuration);
    if (authority !== null && authority.status === 'blocked') {
      await this.audit.record({
        action: AUDIT_ACTIONS.orderSubmitDiscountBlocked,
        actorAccountId: user.accountId,
        detail: { ...this.auditDetail(order, 0), reason: authority.reason },
      });
      throw new AppError('discount_blocked', { details: { reason: authority.reason } });
    }
    if (authority !== null && authority.level !== null) {
      if (order.status === 'rejected') {
        throw new AppError('conflict', {
          message: 'O desconto deste pedido agora exige aprovação. Exclua o pedido e confirme um novo.',
          details: { reason: 'approval_required_before_resend' },
        });
      }
      return this.requestApproval(user, order, authority.level, context);
    }
    if (!this.enqueueEnabled) {
      await this.audit.record({
        action: AUDIT_ACTIONS.orderSubmitAttempted,
        actorAccountId: user.accountId,
        detail: { ...this.auditDetail(order, 0), outcome: 'erp_submission_disabled' },
      });
      throw new AppError('erp_submission_disabled');
    }
    return this.enqueueForErp(user, order, scope);
  }

  /**
   * "Verificar agora": an order whose delivery is ambiguous (`unknown`) is verified by the worker right away, on the SAME
   * outbox row (no second row, no second note: the ERP is asked by origin before any write, SNK-4). Visible to whoever
   * can see the order (owner, their manager chain, admin); at most one request per order every 60 s (429). The actor is audited.
   */
  async verifyDelivery(user: CurrentUser, id: string): Promise<OrderDetail> {
    const context = await this.policy.accessContext(user);
    const seen = await this.loadMutable(context.scope, id);
    if (seen.status !== 'unknown') return this.detailOf(seen); // already resolved: nothing to verify, show the current state
    const at = this.clock();
    const result = await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(seen.id, tx, true);
      this.assertInScope(context.scope, locked);
      if (locked.status !== 'unknown') return { kind: 'nothing_to_verify' as const, order: locked };
      const outcome = await requestDeliveryVerification(tx, locked, at);
      if (outcome.kind === 'requested') {
        await this.audit.record(
          {
            action: AUDIT_ACTIONS.orderDeliveryVerifyRequested,
            actorAccountId: user.accountId,
            detail: { ...this.auditDetail(locked, 0), outboxId: outcome.outboxId },
          },
          tx,
        );
      }
      return { ...outcome, order: locked };
    });
    if (result.kind === 'too_soon') throw new AppError('rate_limited', { retryAfterSeconds: result.retryAfterSeconds });
    return this.detailOf(result.order);
  }

  /**
   * draft/approved -> queued with its outbox row, atomically (SNK-7). Structural validity ("Sem preço", discount
   * 0-99.99 %, unit) and the ERP eligibility of the stored binding are checked on the locked row; nothing is sent
   * from here: the worker delivers.
   */
  private async enqueueForErp(user: CurrentUser, seen: OrderRow, scope: CustomerScope): Promise<OrderDetail> {
    const at = this.clock();
    const updated = await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(seen.id, tx, true);
      this.assertInScope(scope, locked);
      if (locked.status === 'queued') return locked; // idempotent replay of the same click
      if (locked.status !== 'draft' && locked.status !== 'approved' && locked.status !== 'rejected') throw new AppError('order_not_editable');
      if (locked.version !== seen.version) throw new AppError('version_conflict', { details: { currentVersion: locked.version } });
      assertEligibleForErpSubmission(locked, { environment: this.dataset?.environment ?? '' });
      // Security review LOW (P-08): the configuration may have changed since the request snapshot; the header binding of the
      // LOCKED row is checked again against the configuration as it is now (read right here, never the stale snapshot).
      const headerIssues = headerEligibilityIssues(locked, (await this.installation.current()).configuration);
      if (headerIssues.length > 0) throw headerNotEligibleError(headerIssues);
      const items = await this.orders.itemsOf(locked.id, tx);
      const issues = [
        // Mandatory header (owner ruling 2026-11-12): TOP, negotiation, freight and carrier; the same rule the site and the app apply.
        ...orderHeaderIssues({ topCode: locked.topCode, negotiationTypeCode: locked.negotiationTypeCode, freightType: freightTypeOf(locked.freightType), carrierCode: locked.carrierCode }).map((code) => ({ path: HEADER_ISSUE_PATH[code], code })),
        ...orderErpIssues(
          items.map((item) => ({
            lineNo: item.lineNo,
            discountPercent: normalizeDecimalString(item.discountPercent),
            priceState: item.priceState as 'priced' | 'zero' | 'none',
            unit: item.unit,
          })),
        ).map((issue) => ({ path: issue.lineNo === 0 ? 'items' : `items.${issue.lineNo}`, code: issue.code })),
      ];
      if (issues.length > 0) {
        throw new AppError('validation_failed', { details: { issues } });
      }
      // A rejected delivery keeps its outbox row and origin id (SNK-4); anything else gets its first row.
      const row = locked.status === 'rejected' ? await requeueRejectedDelivery(tx, locked, at) : await enqueueOrderDelivery(tx, locked, at);
      if (row === null) throw new AppError('order_not_editable');
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderErpEnqueued, actorAccountId: user.accountId, detail: this.auditDetail(row, items.length) },
        tx,
      );
      return row;
    });
    return this.detailOf(updated);
  }

  /** draft -> awaiting_approval with its request, atomically; decided again on the locked row. */
  private async requestApproval(user: CurrentUser, seen: OrderRow, level: 'manager' | 'director', context: AccessContext): Promise<OrderDetail> {
    const at = this.clock();
    const updated = await this.orders.transaction(async (tx) => {
      const locked = await this.orders.findById(seen.id, tx, true);
      this.assertInScope(context.scope, locked);
      if (locked.status === 'awaiting_approval') return locked;
      if (locked.status !== 'draft' || locked.version !== seen.version) throw new AppError('version_conflict', { details: { currentVersion: locked.version } });
      const row = await this.orders.updateOrder(
        locked.id,
        {
          status: 'awaiting_approval',
          discountAuthority: level === 'manager' ? 'needs_manager' : 'needs_director',
          // The order records the snapshot whose limits routed it.
          configVersionId: context.configVersionId,
          version: locked.version + 1,
          updatedAt: at,
        },
        tx,
      );
      await this.orders.insertApproval(
        { id: uuidv7(at.getTime()), orderId: row.id, orderVersion: row.version, requestedLevel: level, requestedByAccountId: user.accountId, requestedAt: at },
        tx,
      );
      await this.audit.record(
        { action: AUDIT_ACTIONS.orderApprovalRequested, actorAccountId: user.accountId, detail: { ...this.auditDetail(row, 0), requestedLevel: level } },
        tx,
      );
      return row;
    });
    return this.detailOf(updated);
  }

  /* ---------- helpers ---------- */

  /** Read-only rule (owner 2026-12-03): an order born in Sankhya is never edited, converted, confirmed, deleted or resent by the Force. */
  private async loadMutable(scope: CustomerScope, id: string): Promise<OrderRow> {
    const row = await this.loadVisible(scope, id);
    if (row.origin === 'erp') throw new AppError('order_not_editable');
    return row;
  }

  private async loadVisible(scope: CustomerScope, id: string): Promise<OrderRow> {
    const row = await this.orders.findById(id);
    this.assertInScope(scope, row);
    return row;
  }

  /** Not for a converted quotation (it keeps the quoted prices) nor for an order already numbered in Sankhya. */
  private async assertPricesStillCurrent(user: CurrentUser, context: Awaited<ReturnType<PolicyService['accessContext']>>, order: OrderRow): Promise<void> {
    if (order.erpNumber !== null || order.convertedFromQuote) return;
    const customer = await this.customers.requireForOrder(context.scope, order.customerCode);
    const items = (await this.orders.itemsOf(order.id)).map((item) => ({
      lineNo: item.lineNo,
      productCode: item.productCode,
      productDescription: item.productDescription,
      unit: item.unit ?? '',
      quantity: normalizeDecimalString(item.quantity),
      discountPercent: normalizeDecimalString(item.discountPercent),
      unitListPrice: item.unitListPrice === null ? null : normalizeDecimalString(item.unitListPrice),
    }));
    const changed = await changedPriceLines(this.builder, context.configuration, customer, order, items);
    if (changed.length === 0) return;
    await this.audit.record({
      action: AUDIT_ACTIONS.orderSubmitAttempted,
      actorAccountId: user.accountId,
      detail: { ...this.auditDetail(order, items.length), outcome: 'price_changed', changedLines: changed.length },
    });
    throw new AppError('conflict', {
      message: 'O preço da tabela mudou desde que o pedido foi montado. Atualize os preços antes de enviar.',
      details: { reason: 'price_changed' },
    });
  }

  /**
   * The order keeps its seller code, the customer may not: a customer that now belongs to someone else reads as not found
   * (P-08, P-21). One removed from the mirror is judged by its last known seller, so the eligibility checks can say why.
   */
  private async assertStillHeld(scope: CustomerScope, customerCode: number): Promise<void> {
    if ((await this.mirror.findCustomer(scope, customerCode, { includeHidden: true })) !== null) return;
    const [state] = [...(await this.mirror.customerStates([customerCode])).values()];
    if (state === undefined || !isCustomerInScope({ sellerCode: state.sellerCode }, scope)) throw new AppError('not_found');
  }

  /** Out of scope (or gone) looks exactly like missing (P-21); used on the row locked for update. */
  private assertInScope(scope: CustomerScope, row: OrderRow | null): asserts row is OrderRow {
    if (row === null || row.erpRemovedAt !== null || !isCustomerInScope({ sellerCode: row.sellerCode }, scope)) throw new AppError('not_found');
  }

  /**
   * Owner 2026-12-10: the include got no answer and the note never showed up, so it may still be created late. Only a manager
   * (or admin) may send it again, after looking in Sankhya; a seller can neither resend it nor change it on the way to a resend.
   */
  private async assertMayResend(user: CurrentUser, order: OrderRow): Promise<void> {
    if (user.role !== 'seller' || order.status !== 'rejected') return;
    const last = await this.orders.lastDeliveryErrorOf(order.id);
    if (erpDeliveryOf(order.status, last?.errorClass ?? null, last?.message ?? null)?.errorCode !== UNCONFIRMED_DELIVERY_CODE) return;
    throw new AppError('conflict', { message: RESEND_NEEDS_MANAGER_MESSAGE, details: { reason: 'resend_requires_manager' } });
  }

  /**
   * Owner 2026-12-10: below a minimum set to BLOCK, a seller can neither save nor send (negotiation type, seller rule and the city or state of the customer).
   * WARN refuses only to ask for a confirmation (`belowMinimumAccepted: false`). Total = net items plus IPI, as Sankhya compares it.
   */
  private async assertMeetsMinimumOrder(
    user: Pick<CurrentUser, 'role'>,
    configuration: InstallationConfiguration,
    order: {
      readonly customerCode: number | null;
      readonly sellerCode: number | null;
      readonly negotiationTypeCode: number | null;
      readonly topCode: number | null;
      readonly erpIpiAmount?: string | null;
      readonly belowMinimumAccepted?: boolean | undefined;
    },
    items: readonly { readonly productCode: number; readonly estimatedLineTotal: string | null }[],
  ): Promise<void> {
    if (user.role !== 'seller') return;
    const negotiationMinimum = configuration.sales.negotiationTypes.find((type) => type.code === order.negotiationTypeCode)?.minimumOrderValue ?? null;
    const sellerRule = await this.minimumOrders.ruleOf(order.sellerCode);
    const placeRule = order.customerCode === null ? null : await this.minimumOrders.placeRuleOfCustomer(order.customerCode);
    if (negotiationMinimum === null && sellerRule === null && placeRule === null) return;
    const ipiLookup = await this.mirror.ipiLookup(items.map((item) => item.productCode));
    const total = listGrandTotal(items, ipiLookup, ipiOverrideOf(order.erpIpiAmount ?? null, isIpiFreeTop(configuration.sales, order.topCode)));
    const issues = checkMinimumOrder({ total, negotiationMinimum, negotiationAction: await this.minimumOrders.negotiationAction(), sellerRule, placeRule });
    const outcome = minimumOrderOutcome(issues);
    if (outcome === null) return;
    if (outcome.action === 'warn') {
      // Only a client that asks to be asked (`false`) gets the question; saving and sending confirm on the device.
      if (order.belowMinimumAccepted !== false) return;
      throw new AppError('conflict', { message: outcome.message, details: { reason: 'minimum_order_warning' } });
    }
    throw new AppError('validation_failed', {
      message: outcome.message,
      details: { issues: issues.filter((issue) => issue.action === 'block').map((issue) => ({ path: 'items', code: 'minimum_order', message: issue.message })) },
    });
  }

  private assertEditable(order: OrderRow, expectedVersion: number): void {
    if (!isOrderEditable(order.status as Parameters<typeof isOrderEditable>[0])) throw new AppError('order_not_editable');
    // A refused delivery is only editable while no Sankhya document exists (SNK-4): once an ERP number is bound, the Force does not rewrite it.
    if (order.status === 'rejected' && order.erpNumber !== null) throw new AppError('order_not_editable');
    if (order.version !== expectedVersion) {
      throw new AppError('version_conflict', { details: { currentVersion: order.version } });
    }
  }

  private assertDeletable(order: OrderRow): void {
    if (order.erpNumber !== null) {
      throw new AppError('conflict', { message: 'Este documento já foi criado no Sankhya e não pode ser excluído aqui.', details: { reason: 'has_erp_number' } });
    }
    if (!isOrderDeletable(order.status as Parameters<typeof isOrderDeletable>[0], order.erpNumber)) {
      throw new AppError('conflict', { message: 'O envio deste documento ao Sankhya está em andamento e ele não pode ser excluído agora.', details: { reason: 'delivery_in_progress' } });
    }
  }

  /**
   * Owner 2026-12-09: a SELLER cannot go above the discount limit they have today (product > group > general > default > product DESCMAX).
   * Same message everywhere; the lines are named in the issues. Managers and admins are not limited by the per-seller rules.
   */
  private async assertWithinSellerDiscountLimit(
    user: CurrentUser,
    sellerCode: number | null,
    items: readonly { readonly productCode: number; readonly discountPercent?: string | undefined }[],
    onExceeded?: (lineNos: readonly number[]) => Promise<void>,
  ): Promise<void> {
    if (user.role !== 'seller') return;
    const exceeded = await this.sellerLimits.exceededLines(
      sellerCode,
      items.map((item, index) => ({ lineNo: index + 1, productCode: item.productCode, discountPercent: normalizeDecimalString(item.discountPercent ?? '0') })),
    );
    if (exceeded.length === 0) return;
    await onExceeded?.(exceeded);
    throw new AppError('validation_failed', {
      message: DISCOUNT_ABOVE_LIMIT_MESSAGE,
      details: { issues: exceeded.map((lineNo) => ({ path: `items[${lineNo - 1}].discountPercent`, code: 'discount_above_limit' })) },
    });
  }

  private async buildValid(
    context: AccessContext,
    customer: CustomerRow,
    request: Pick<CreateOrderRequest, 'negotiationTypeCode' | 'notes' | 'items'>,
  ): Promise<ValidDraft> {
    const outcome = await this.builder.build(
      {
        customer: { code: customer.code, sellerCode: customer.sellerCode, priceTableCode: customer.priceTableCode },
        negotiationTypeCode: request.negotiationTypeCode,
        notes: request.notes,
        items: request.items,
      },
      context.configuration,
    );
    if (!outcome.ok) {
      const reason = outcome.issues.some((issue) => issue.code === 'product_without_mobility')
        ? PRODUCT_WITHOUT_MOBILITY_MESSAGE
        : outcome.issues.some((issue) => issue.code === 'product_without_price')
          ? PRODUCT_WITHOUT_PRICE_MESSAGE
          : null;
      throw new AppError('validation_failed', {
        ...(reason === null ? {} : { message: reason }),
        details: { issues: outcome.issues.map((issue) => ({ path: issue.path, code: issue.code })) },
      });
    }
    return outcome;
  }

  /**
   * Discount authority routing (DISC-2, P-10), decided by the domain from the lines the server priced and the
   * saving account's role; never from client input. A refused discount is recorded as `blocked` and a discount
   * above the actor's authority as the level that must approve. Nothing is ever auto-approved: the approval
   * workflow and the absolute ceiling / substitute approver (R36) are not decided, so no state here means "approved".
   */
  private discountAuthorityOf(
    ownerRole: AccountRole,
    items: readonly { readonly lineNo: number; readonly discountPercent: string; readonly priceState: 'priced' | 'zero' | 'none' }[],
    configuration: InstallationConfiguration,
  ): DiscountAuthorityStatus {
    return recomputeOrderAuthority(items, ownerRole, configuration.sales.discountAuthority).status;
  }

  /**
   * Role of the draft's OWNER (the account that created it), the only role the discount status is computed with
   * (DISC-5). An owner that no longer exists is outside the chain: its drafts are blocked, never widened.
   */
  private async ownerRoleOf(order: OrderRow, executor?: Executor): Promise<AccountRole> {
    return (await this.orders.roleOfAccount(order.createdByAccountId, executor)) ?? 'technical';
  }

  /**
   * Authority of a STORED order, recomputed from its stored lines under the CURRENT limits and the owner's role
   * (Q12). Never reads the stored `discount_authority`. Reused at submission and by the ERP submission slice.
   */
  async recomputeAuthority(order: OrderRow, configuration: InstallationConfiguration, executor?: Executor): Promise<RecomputedOrderAuthority> {
    const [items, ownerRole] = await Promise.all([this.orders.itemsOf(order.id, executor), this.ownerRoleOf(order, executor)]);
    return recomputeOrderAuthority(
      items.map((item) => ({
        lineNo: item.lineNo,
        discountPercent: normalizeDecimalString(item.discountPercent),
        priceState: item.priceState as 'priced' | 'zero' | 'none',
      })),
      ownerRole,
      configuration.sales.discountAuthority,
    );
  }

  private eligibilityOf(state: CustomerStateRow): { active: boolean; blocked: boolean; sellerCode: number | null } {
    return { active: state.active, blocked: isBlockedRaw(state.blockedRaw), sellerCode: state.sellerCode };
  }

  /** Lines blocking the send right now (see `DraftBuilder.sendBlocks`); only for an order that can still be sent. */
  private async sendBlocksOf(order: OrderRow, config: InstallationConfiguration): Promise<SendBlock[]> {
    if (order.status !== 'draft' && order.status !== 'approved' && order.status !== 'rejected') return [];
    const [items, states] = await Promise.all([this.orders.itemsOf(order.id), this.mirror.customerStates([order.customerCode])]);
    const state = states.get(order.customerCode);
    return this.builder.sendBlocks(
      { code: order.customerCode, sellerCode: state?.sellerCode ?? null, priceTableCode: state?.priceTableCode ?? null },
      items.map((item) => ({ lineNo: item.lineNo, productCode: item.productCode })),
      config,
    );
  }

  private async detailOf(order: OrderRow, showExpedicao = false, loaded?: InstallationConfiguration): Promise<OrderDetail> {
    // One configuration read per detail (LOW-3): the caller's, when it already has it.
    const configuration = loaded ?? (await this.installation.current()).configuration;
    const [items, states, approval, lastDelivery, dryRun, convertedInto, erpStage] = await Promise.all([
      this.orders.itemsOf(order.id),
      this.mirror.customerStates([order.customerCode]),
      this.orders.latestApprovalOf(order.id),
      order.status === 'rejected' ? this.orders.lastDeliveryErrorOf(order.id) : Promise.resolve(null),
      order.status === 'draft' ? this.orders.latestDryRunOf(order.id) : Promise.resolve(null),
      this.orders.convertedIntoOf(order.id),
      order.erpNumber == null ? Promise.resolve(null) : this.orders.erpStageOf(order.id),
    ]);
    const ipiLookup = await this.mirror.ipiLookup(items.map((item) => item.productCode));
    const barcodes = await this.mirror.productBarcodes(items.map((item) => item.productCode));
    // Same media source as the catalog; best effort (a failure degrades to no photos, the order still works).
    const images = await this.images.metadataFor([...new Set(items.map((item) => item.productCode))]);
    const state = states.get(order.customerCode);
    // D6b: names for the release events; read only when the order has any.
    const liberationEventLabels =
      order.erpStatusDetail == null ? {} : (configuration.erp?.liberationEventLabels ?? {});
    const detail = toOrderDetail(order, items, {
      customerName: state?.name ?? null,
      customerActive: state?.active ?? null,
      customerBlockedRaw: state?.blockedRaw ?? null,
      customerSellerCode: state?.sellerCode ?? null,
      customerLive: state?.live ?? null,
    }, images, toOrderApproval(approval), liberationEventLabels, ipiLookup, showExpedicao, lastDelivery, dryRun, convertedInto, erpStage, barcodes, ipiOverrideFor(order, configuration.sales));
    // Owner ruling 2026-11-13: lines that would block sending right now (derived, never stored).
    const sendBlocks = await this.sendBlocksOf(order, configuration);
    const replacing = order.erpNumber != null && (await this.orders.isReplacingDocument(order.id));
    const withTop = withTopInfo(replacing ? withoutReplacedDocument(detail, order) : detail, order, configuration.sales, true);
    return sendBlocks.length === 0 ? withTop : { ...withTop, sendBlocks };
  }

  /** Identifiers and counts only: no notes, no free text. */
  private auditDetail(order: OrderRow, itemCount: number, discountedLineCount = 0): AuditDetail {
    return {
      orderId: order.id,
      draftNumber: order.draftNumber,
      customerCode: order.customerCode,
      version: order.version,
      itemCount,
      // Discounts are sensitive actions (CLAUDE.md §6): the trail shows that lines carry one, never the amounts.
      ...(discountedLineCount > 0 ? { discountedLineCount, discountAuthority: order.discountAuthority } : {}),
      ...(order.discountAboveLimitAccepted ? { discountAboveLimitAccepted: true } : {}),
    };
  }
}
