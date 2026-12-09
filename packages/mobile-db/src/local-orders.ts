import type { SqlDatabase, SqlExecutor, SqlRow } from "./connection";
import {
  DatasetChangedError,
  DatasetUnavailableError,
  isOperationalEligibility,
  operationalDraftSql,
  readExpectedDataset,
  sameDataset,
  type DatasetIdentity,
  type Eligibility,
  type IneligibleReason,
} from "./dataset-identity";
import { isoNow, type OfflineEnv } from "./offline-env";
import { PENDING_CUSTOMER_MESSAGE, PendingCustomerOrderError, pendingCustomerBlockOf, pendingCustomerOrderGate } from "./pending-customer-guard";

/**
 * Local order drafts and the outbox commands that carry them to the server.
 *
 * - The seller's work is durable the moment `saveOrderDraft` resolves: draft, items and outbox command are written
 *   in ONE transaction, so an app kill can never leave a draft without its command or the reverse.
 * - Prices held here are a SNAPSHOT of the cache at edit time (potentially stale). They are never sent as truth: the
 *   server resolves prices again and a difference goes to review, never silently replaced (P-09).
 * - `client_request_id` of the draft is the idempotency key of its create command (same `clientRequestId` the online
 *   `POST /orders` uses). It is minted once and reused on every retry (SNK-4 / P-08).
 * - No cost or margin field exists in these shapes (P-20).
 */

/**
 * Seller-facing wording of a draft held back because its customer is no longer available. It doubles as the marker the
 * screens use to label the state (`isCustomerUnavailableMessage`): no schema column is needed and the draft keeps its status machinery.
 */
export const CUSTOMER_UNAVAILABLE_MESSAGE = "Cliente indisponível — revise o pedido";

/** The text earlier app versions stored for the same state; rows on devices may still carry it, so it keeps being recognized. */
export const LEGACY_CUSTOMER_UNAVAILABLE_MESSAGE = "Cliente indisponível — revise o rascunho";

/** Why a customer cannot receive the order (same vocabulary as the domain `customerOrderBlock` and the server `details.reason`). */
export type CustomerBlockReason = "customer_unavailable" | "customer_inactive" | "customer_blocked" | "customer_without_seller" | "customer_pending";

/** One seller-facing text per cause (owner-approved 2026-11-12). They are the stored `lastError`, so each one is also a marker. */
export const CUSTOMER_BLOCK_MESSAGES: Readonly<Record<CustomerBlockReason, string>> = {
  customer_unavailable: "Este cliente não está disponível para pedidos.",
  customer_inactive: "Este cliente está inativo no ERP.",
  customer_blocked: "Este cliente está bloqueado no ERP.",
  customer_without_seller: "Este cliente não tem vendedor vinculado. Peça ao backoffice para vincular um vendedor.",
  customer_pending: PENDING_CUSTOMER_MESSAGE,
};

/** The text for a cause; an unknown or missing cause gets the neutral "unavailable" text, never a wrong specific one. */
export function customerBlockMessage(reason?: string | null): string {
  return reason !== undefined && reason !== null && Object.hasOwn(CUSTOMER_BLOCK_MESSAGES, reason)
    ? CUSTOMER_BLOCK_MESSAGES[reason as CustomerBlockReason]
    : CUSTOMER_BLOCK_MESSAGES.customer_unavailable;
}

/** Why a line of the draft can no longer be sold (owner 2026-11-13); same codes as the server issue codes. Stored as the marker. */
export type ProductBlockReason = "product_without_mobility" | "product_without_price" | "product_unavailable" | "product_inactive";

export const PRODUCT_BLOCK_MESSAGES: Readonly<Record<ProductBlockReason, string>> = {
  product_without_mobility: "Produto sem mobilidade",
  product_without_price: "Produto sem preço",
  product_unavailable: "Produto indisponível",
  product_inactive: "Produto inativo",
};

/** Every stored text that marks a held draft: the per-cause ones plus the generic text written by earlier app versions. */
export const CUSTOMER_HELD_MESSAGES: readonly string[] = [CUSTOMER_UNAVAILABLE_MESSAGE, LEGACY_CUSTOMER_UNAVAILABLE_MESSAGE, ...Object.values(CUSTOMER_BLOCK_MESSAGES), ...Object.values(PRODUCT_BLOCK_MESSAGES)];

export function isCustomerUnavailableMessage(lastError: string | null): boolean {
  return lastError !== null && CUSTOMER_HELD_MESSAGES.includes(lastError);
}

export type DraftStatus = "local_only" | "pending_sync" | "syncing" | "synced" | "sync_error" | "conflict" | "needs_review";
export type OutboxState = "pending" | "sending" | "accepted" | "rejected" | "needs_review" | "conflict";
export type OutboxType = "order.create" | "order.replace";

export interface DraftItemInput {
  readonly productCode: number;
  readonly description: string;
  readonly unit: string;
  /** Decimal string, already validated by `packages/domain` in the editor. */
  readonly quantity: string;
  /** Decimal string; "0" when there is no discount. */
  readonly discountPercent: string;
  /** JSON of the list-price context the seller saw (the cache snapshot). */
  readonly priceJson: string;
  readonly groupCode: number | null;
  readonly groupName: string | null;
  /** JSON of the product's IPI reference (display estimate, D-D); absent/`null` = "IPI não disponível". */
  readonly ipiJson?: string | null;
  /** Discount ceiling of the product (percent, decimal text) as the catalog delivered it; absent/`null` = no limit registered. */
  readonly maxDiscountPercent?: string | null;
}

export interface SaveDraftInput {
  readonly ownerAccountId: string;
  /** Present when editing an existing local draft. */
  readonly localId?: string;
  readonly customerCode: number;
  readonly customerName: string;
  readonly negotiationTypeCode: number | null;
  /** Order TOP (D-A). `null`/absent = not chosen: the server applies the installation default. */
  readonly topCode?: number | null;
  /** Optional carrier (D-C). `null`/absent = none. */
  readonly carrierCode?: number | null;
  /** Freight (required to send, not to save). `null`/absent = not chosen. */
  readonly freightType?: FreightType | null;
  readonly notes: string | null;
  readonly items: readonly DraftItemInput[];
  /**
   * "Enviar pedido" (true) or "Salvar pedido" (false) from the summary step: records or cancels the request to send the order to
   * the ERP in the same transaction as the save. Absent (autosave, other edits) = keep the request as it is.
   */
  readonly sendRequested?: boolean;
  /**
   * The dataset the editor's prices/customer came from (read when the editor opened). The save is rejected when it is
   * missing or differs from the dataset confirmed now: an order is never stamped with a dataset it was not priced under.
   */
  readonly loadedDataset: DatasetIdentity | null;
  /** The seller accepted a discount above a product limit in this order: `true` sets the mark (never cleared); absent = keep it as it is. */
  readonly discountOverLimitAccepted?: boolean;
  /**
   * Autosave of an order still being built (protection against a forced close): written as a RECOVERY record, never queued, never sent,
   * never listed or counted. Any save without this flag (Salvar e sair, Confirmar) makes the record a saved order and queues its command.
   */
  readonly recovery?: boolean;
}

/** `saved` = an order the seller saved or confirmed on purpose; `recovery` = the autosave of an order still being built. */
export type DraftKind = "saved" | "recovery";
export type OrderOrigin = "seller" | "customer_link";

/** Freight chosen on the order; the same three values as the server contract. */
export type FreightType = "CIF" | "FOB" | "SEM_FRETE";

function freightTypeOf(value: unknown): FreightType | null {
  return value === "CIF" || value === "FOB" || value === "SEM_FRETE" ? value : null;
}

/**
 * The seller's request to send the order to the ERP, persisted with the draft (a command of the device queue that is not an
 * outbox row, so the create/replace ordering stays untouched). `requested` = waiting for the network or for its turn; `refused` =
 * the server definitively refused (needs the seller); `submitted` = the server took it (`sendCode` = the server order status).
 */
export type SendState = "requested" | "refused" | "submitted";

/** Server order statuses of a submitted order that can still be edited (same set as the web editor and `isOrderEditable`); every other submitted status is read-only. */
export const SUBMITTED_EDITABLE_STATUSES: readonly string[] = ["draft", "awaiting_approval", "approval_rejected", "rejected"];

/**
 * True when the order was handed to the server and may no longer be edited or re-sent from the app. A refused delivery
 * ("Precisa de correção", `rejected`) stays editable only while no Sankhya number is bound (same rule as the server, SNK-4).
 */
export function isSubmittedReadOnly(
  draft: Pick<DraftRecord, "sendState" | "sendCode"> & Partial<Pick<DraftRecord, "erpNumber" | "erpStage">>,
): boolean {
  if (draft.sendState !== "submitted") return false;
  if (!SUBMITTED_EDITABLE_STATUSES.includes(draft.sendCode ?? "")) return true;
  return draft.sendCode === "rejected" && draftErpNumber({ erpNumber: draft.erpNumber ?? null, erpStage: draft.erpStage ?? null }) !== null;
}

/** True while a confirmed order waits for its delivery to Sankhya ("Aguardando envio"): blocked for editing, resent by itself. */
export function isConfirmedLocked(draft: Pick<DraftRecord, "sendState" | "status">): boolean {
  return draft.sendState === "requested" && (draft.status === "pending_sync" || draft.status === "syncing" || draft.status === "synced" || draft.status === "local_only");
}

function sendStateOf(value: unknown): SendState | null {
  return value === "requested" || value === "refused" || value === "submitted" ? value : null;
}

/**
 * Last known stage of the order following Sankhya, exactly as the server classified it (the device never derives it).
 * `updatedAt` = when the stage last changed; `checkedAt` = last successful read; `readError` = the last read failed and the
 * values above are the last known ones.
 */
export interface DraftErpStage {
  readonly stage: string;
  readonly label: string;
  readonly pendingSector: string | null;
  readonly nunota: number | null;
  readonly invoiceNumber: number | null;
  readonly updatedAt: string;
  readonly checkedAt: string | null;
  readonly readError: { readonly errorClass: string; readonly errorCode: string; readonly at: string } | null;
  /** Release queue level as the server wrote it (`text` is shown as is). Kept inside `erp_stage_json`: no column, no migration. */
  readonly releaseLevel?: { readonly state: string; readonly level: number | null; readonly text: string | null } | null;
}

export function erpStageOf(stage: unknown, json: unknown): DraftErpStage | null {
  if (typeof stage !== "string" || typeof json !== "string") return null;
  try {
    const rest = JSON.parse(json) as Omit<DraftErpStage, "stage">;
    return { ...rest, stage };
  } catch {
    return null;
  }
}

export interface DraftRecord {
  readonly localId: string;
  readonly ownerAccountId: string;
  readonly clientRequestId: string;
  readonly customerCode: number;
  readonly customerName: string;
  readonly negotiationTypeCode: number | null;
  readonly topCode: number | null;
  readonly carrierCode: number | null;
  readonly freightType: FreightType | null;
  readonly notes: string | null;
  readonly status: DraftStatus;
  readonly remoteId: string | null;
  readonly remoteVersion: number | null;
  readonly remoteDraftNumber: number | null;
  readonly estimatedTotal: string | null;
  readonly lastError: string | null;
  readonly priceReview: PriceReviewEntry[] | null;
  readonly serverSnapshot: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly itemCount: number;
  /** Dataset the draft was priced against; `null` = LEGACY_LOCAL (created before dataset identity existed). */
  readonly dataset: DatasetIdentity | null;
  readonly eligibility: Eligibility;
  /** "Enviar pedido" request (see `SendState`); `null` = the seller only saved. */
  readonly sendState: SendState | null;
  /** `refused`: catalog problem code of the refusal. `submitted`: the server order status (queued, sent, awaiting_approval...). */
  readonly sendCode: string | null;
  /** `refused`: the seller-facing text kept as a fallback when the catalog has no entry. */
  readonly sendError: string | null;
  readonly sendAttempts: number;
  readonly sendNextAttemptAt: string | null;
  readonly sendRequestedAt: string | null;
  /** Last known stage in Sankhya; `null` = never read (or an old server that does not send it). */
  readonly erpStage: DraftErpStage | null;
  /** Unique Sankhya number (NUNOTA) as last read; `null` = not known yet. Use `draftErpNumber` to read it. */
  readonly erpNumber: number | null;
  /** The seller already accepted a discount above a product limit in this order (no further warning); local, never blocks sending. */
  readonly discountOverLimitAccepted: boolean;
  /** Absent reads as `saved`. */
  readonly kind?: DraftKind;
  /** SHARE-1: `customer_link` = the customer built it from the seller's link. Absent reads as `seller`. */
  readonly origin?: OrderOrigin;
  /** The seller of the order as the server holds it (a manager's device lists the whole team); `null` until read back from the server. */
  readonly sellerCode?: number | null;
  /** Born in Sankhya, as the server's list said: `true` = read only; `false` = born in the Force; `null`/absent = unknown (never guessed). */
  readonly external?: boolean | null;
}

/** The order's Sankhya number: the stored one, else the stage's. The internal Force number is never an identity for the seller. */
export function draftErpNumber(draft: Pick<DraftRecord, "erpNumber" | "erpStage">): number | null {
  return draft.erpNumber ?? draft.erpStage?.nunota ?? null;
}

export interface PriceReviewEntry {
  readonly productCode: number;
  readonly description: string;
  /** Unit price the seller saw offline; null = "Sem preço". */
  readonly cachedUnitPrice: string | null;
  /** Unit price the server resolved; null = "Sem preço". */
  readonly serverUnitPrice: string | null;
  /** Full server price context (JSON), adopted when the seller acknowledges the review. */
  readonly serverPriceJson: string;
}

export interface DraftItemRecord extends DraftItemInput {
  readonly position: number;
}

export interface OutboxRecord {
  readonly localId: string;
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly type: OutboxType;
  readonly payload: OrderCommandPayload;
  readonly state: OutboxState;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly baseVersion: number | null;
  readonly draftLocalId: string | null;
  readonly nextAttemptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly dataset: DatasetIdentity | null;
  readonly eligibility: Eligibility;
}

/** What an order command carries: the request body the API accepts, plus the price snapshot used for price review. */
export interface OrderCommandPayload {
  readonly request: {
    readonly customerCode: number;
    readonly negotiationTypeCode: number | null;
    /** Omitted = the server default on create / the current TOP on replace. */
    readonly topCode?: number;
    /** `null` = no carrier (clears it on replace); omitted on commands queued before carriers existed. */
    readonly carrierCode?: number | null;
    /** Omitted on commands queued before the freight existed (the server keeps the current one on replace). */
    readonly freightType?: FreightType;
    readonly notes: string | null;
    /** Informational mark (server field `discountAboveLimitAccepted`); sent only when `true`, absent on older commands (= false). */
    readonly discountAboveLimitAccepted?: true;
    readonly items: readonly { productCode: number; quantity: string; discountPercent?: string }[];
  };
  readonly prices: readonly { productCode: number; description: string; unitPrice: string | null }[];
}

/* ---------- row mapping ---------- */

export const DRAFT_COLUMNS = `d.local_id, d.owner_account_id, d.client_request_id, d.customer_code, d.customer_name,
  d.negotiation_type_code, d.top_code, d.carrier_code, d.freight_type, d.notes, d.status, d.remote_id, d.remote_version, d.remote_draft_number, d.estimated_total,
  d.last_error, d.price_review, d.server_snapshot, d.created_at, d.updated_at, d.dataset_environment, d.dataset_id, d.eligibility,
  d.send_state, d.send_code, d.send_error, d.send_attempts, d.send_next_attempt_at, d.send_requested_at,
  d.erp_stage, d.erp_stage_json, d.erp_number, d.discount_over_limit_accepted, d.kind, d.origin, d.seller_code, d.external,
  (SELECT count(*) FROM local_order_item i WHERE i.draft_local_id = d.local_id) AS item_count`;

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export function datasetOf(row: SqlRow): DatasetIdentity | null {
  return row.dataset_environment === null || row.dataset_environment === undefined || row.dataset_id === null || row.dataset_id === undefined
    ? null
    : { environment: String(row.dataset_environment), datasetId: String(row.dataset_id) };
}

export function toDraft(row: SqlRow): DraftRecord {
  return {
    localId: String(row.local_id),
    ownerAccountId: String(row.owner_account_id),
    clientRequestId: String(row.client_request_id),
    customerCode: Number(row.customer_code),
    customerName: String(row.customer_name),
    negotiationTypeCode: nullableNumber(row.negotiation_type_code),
    topCode: nullableNumber(row.top_code),
    carrierCode: nullableNumber(row.carrier_code),
    freightType: freightTypeOf(row.freight_type),
    notes: nullableString(row.notes),
    status: String(row.status) as DraftStatus,
    remoteId: nullableString(row.remote_id),
    remoteVersion: nullableNumber(row.remote_version),
    remoteDraftNumber: nullableNumber(row.remote_draft_number),
    estimatedTotal: nullableString(row.estimated_total),
    lastError: nullableString(row.last_error),
    priceReview: row.price_review === null ? null : (JSON.parse(String(row.price_review)) as PriceReviewEntry[]),
    serverSnapshot: row.server_snapshot === null ? null : (JSON.parse(String(row.server_snapshot)) as unknown),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    itemCount: Number(row.item_count),
    dataset: datasetOf(row),
    eligibility: String(row.eligibility) as Eligibility,
    sendState: sendStateOf(row.send_state),
    sendCode: nullableString(row.send_code),
    sendError: nullableString(row.send_error),
    sendAttempts: Number(row.send_attempts ?? 0),
    sendNextAttemptAt: nullableString(row.send_next_attempt_at),
    sendRequestedAt: nullableString(row.send_requested_at),
    erpStage: erpStageOf(row.erp_stage, row.erp_stage_json),
    erpNumber: nullableNumber(row.erp_number),
    discountOverLimitAccepted: Number(row.discount_over_limit_accepted ?? 0) === 1,
    kind: row.kind === "recovery" ? "recovery" : "saved",
    origin: row.origin === "customer_link" ? "customer_link" : "seller",
    sellerCode: nullableNumber(row.seller_code),
    external: row.external === null || row.external === undefined ? null : Number(row.external) === 1,
  };
}

export function toOutbox(row: SqlRow): OutboxRecord {
  return {
    localId: String(row.local_id),
    operationId: String(row.operation_id),
    idempotencyKey: String(row.idempotency_key),
    type: String(row.type) as OutboxType,
    payload: JSON.parse(String(row.payload)) as OrderCommandPayload,
    state: String(row.state) as OutboxState,
    attempts: Number(row.attempts),
    lastError: nullableString(row.last_error),
    baseVersion: nullableNumber(row.base_version),
    draftLocalId: nullableString(row.draft_local_id),
    nextAttemptAt: nullableString(row.next_attempt_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    dataset: datasetOf(row),
    eligibility: String(row.eligibility) as Eligibility,
  };
}

/* ---------- reads ---------- */

export async function getDraft(db: SqlExecutor, localId: string): Promise<DraftRecord | null> {
  const rows = await db.query<SqlRow>(`SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE d.local_id = ?`, [localId]);
  const row = rows[0];
  return row === undefined ? null : toDraft(row);
}

export async function listDrafts(db: SqlExecutor, ownerAccountId: string): Promise<DraftRecord[]> {
  const rows = await db.query<SqlRow>(
    `SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE d.owner_account_id = ? AND d.kind = 'saved' ORDER BY d.updated_at DESC, d.local_id`,
    [ownerAccountId],
  );
  return rows.map(toDraft);
}

/** The order the seller was building when the app closed without saving (newest first). Never listed with the saved orders. */
export async function getRecovery(db: SqlExecutor, ownerAccountId: string): Promise<DraftRecord | null> {
  const rows = await db.query<SqlRow>(
    `SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE d.owner_account_id = ? AND d.kind = 'recovery' ORDER BY d.updated_at DESC, d.local_id LIMIT 1`,
    [ownerAccountId],
  );
  const row = rows[0];
  return row === undefined ? null : toDraft(row);
}

/** Deletes the owner's recovery records (the seller chose "Descartar", or saved the order). Saved orders are never touched. */
export async function discardRecovery(db: SqlDatabase, ownerAccountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const ids = await tx.query<SqlRow>("SELECT local_id FROM local_order_draft WHERE owner_account_id = ? AND kind = 'recovery'", [ownerAccountId]);
    for (const row of ids) {
      const id = String(row.local_id);
      await tx.execute("DELETE FROM outbox WHERE draft_local_id = ?", [id]);
      await tx.execute("DELETE FROM local_order_item WHERE draft_local_id = ?", [id]);
      await tx.execute("DELETE FROM local_order_draft WHERE local_id = ?", [id]);
    }
  });
}

/**
 * The drafts that are normal work for the CONFIRMED dataset (resume, home). Drafts of another dataset, legacy drafts
 * and quarantined ones are not listed here; they surface only through the attention counter.
 */
export async function listOperationalDrafts(db: SqlExecutor, ownerAccountId: string, dataset: DatasetIdentity | null): Promise<DraftRecord[]> {
  const operational = operationalDraftSql(dataset);
  const rows = await db.query<SqlRow>(
    `SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE d.owner_account_id = ? AND ${operational.sql} ORDER BY d.updated_at DESC, d.local_id`,
    [ownerAccountId, ...operational.params],
  );
  return rows.map(toDraft);
}

/* ---------- quarantine (retained legacy / ineligible drafts) ---------- */

/**
 * A draft held back for good: created before the dataset check (no identity) or priced under another dataset/owner.
 * It is never sent, never converted to eligible and never re-queued; the seller can only read it and, if it was never
 * sent, discard it locally.
 */
export interface QuarantinedDraftRecord {
  readonly draft: DraftRecord;
  readonly reason: IneligibleReason;
  /** `true` only when the server cannot have seen it (no remote id, no attempted non-rejected command). */
  readonly canDiscard: boolean;
}

export interface QuarantinedDraftDetail {
  readonly record: QuarantinedDraftRecord;
  readonly items: DraftItemRecord[];
}

const UNRESOLVED_STATES = ["pending", "sending", "conflict", "needs_review"] as const;

/** `true` when no command of the draft can have reached the server: no remote id and every command either unattempted or definitively rejected. */
export function isNeverSent(draft: Pick<DraftRecord, "remoteId">, ops: readonly Pick<OutboxRecord, "attempts" | "state">[]): boolean {
  return draft.remoteId === null && ops.every((op) => op.attempts === 0 || op.state === "rejected");
}

/**
 * Pure classification: why (if at all) a draft is in quarantine. A stored non-operational eligibility is its own reason;
 * a draft with no dataset identity that still has unresolved commands is legacy even before the push guard stamped it.
 */
export function quarantineReasonOf(draft: Pick<DraftRecord, "eligibility" | "dataset">, hasUnresolvedOps: boolean): IneligibleReason | null {
  if (!isOperationalEligibility(draft.eligibility)) return draft.eligibility as IneligibleReason;
  return draft.dataset === null && hasUnresolvedOps ? "legacy_local" : null;
}

const QUARANTINE_WHERE = `d.owner_account_id = ? AND d.kind = 'saved' AND (
    d.eligibility NOT IN ('unchecked', 'eligible')
    OR (d.dataset_environment IS NULL AND EXISTS (
      SELECT 1 FROM outbox o WHERE o.draft_local_id = d.local_id AND o.state IN (${UNRESOLVED_STATES.map((s) => `'${s}'`).join(", ")}))))`;

async function toQuarantined(db: SqlExecutor, draft: DraftRecord): Promise<QuarantinedDraftRecord | null> {
  const ops = await listOutbox(db, draft.localId);
  const reason = quarantineReasonOf(draft, ops.some((op) => (UNRESOLVED_STATES as readonly string[]).includes(op.state)));
  return reason === null ? null : { draft, reason, canDiscard: isNeverSent(draft, ops) };
}

/** The owner's quarantined drafts, newest first. Read-only: nothing here touches a draft or its commands. */
export async function listQuarantinedDrafts(db: SqlExecutor, ownerAccountId: string): Promise<QuarantinedDraftRecord[]> {
  const rows = await db.query<SqlRow>(`SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE ${QUARANTINE_WHERE} ORDER BY d.created_at DESC, d.local_id`, [ownerAccountId]);
  const result: QuarantinedDraftRecord[] = [];
  for (const row of rows) {
    const record = await toQuarantined(db, toDraft(row));
    if (record !== null) result.push(record);
  }
  return result;
}

export async function countQuarantinedDrafts(db: SqlExecutor, ownerAccountId: string): Promise<number> {
  const rows = await db.query<SqlRow>(`SELECT count(*) AS n FROM local_order_draft d WHERE ${QUARANTINE_WHERE}`, [ownerAccountId]);
  return Number(rows[0]?.n ?? 0);
}

/** One quarantined draft with its items (read-only detail); `null` when it is not quarantined, not found or not the owner's. */
export async function getQuarantinedDraft(db: SqlExecutor, ownerAccountId: string, localId: string): Promise<QuarantinedDraftDetail | null> {
  const draft = await getDraft(db, localId);
  if (draft === null || draft.ownerAccountId !== ownerAccountId) return null;
  const record = await toQuarantined(db, draft);
  return record === null ? null : { record, items: await getDraftItems(db, localId) };
}

export async function getDraftItems(db: SqlExecutor, localId: string): Promise<DraftItemRecord[]> {
  const rows = await db.query<SqlRow>("SELECT * FROM local_order_item WHERE draft_local_id = ? ORDER BY position", [localId]);
  return rows.map((row) => ({
    position: Number(row.position),
    productCode: Number(row.product_code),
    description: String(row.description),
    unit: String(row.unit),
    quantity: String(row.quantity),
    discountPercent: String(row.discount_percent),
    priceJson: String(row.price_json),
    groupCode: nullableNumber(row.group_code),
    groupName: nullableString(row.group_name),
    ipiJson: nullableString(row.ipi_json),
    maxDiscountPercent: nullableString(row.max_discount_percent),
  }));
}

export async function listOutbox(db: SqlExecutor, draftLocalId?: string): Promise<OutboxRecord[]> {
  const rows =
    draftLocalId === undefined
      ? await db.query<SqlRow>("SELECT * FROM outbox ORDER BY created_at, rowid")
      : await db.query<SqlRow>("SELECT * FROM outbox WHERE draft_local_id = ? ORDER BY created_at, rowid", [draftLocalId]);
  return rows.map(toOutbox);
}

export interface OutboxCounts {
  readonly pending: number;
  readonly sending: number;
  readonly needsAttention: number;
}

/**
 * `all` = every command; `confirmed` = only the commands of orders the seller CONFIRMED (a send request exists), plus real conflicts and
 * price reviews. The server copy of an order that was only saved ("Salvo no aparelho") is background work: it never counts as
 * "aguardando envio" nor as a failure (owner 2026-11-23).
 */
export type CountScope = "all" | "confirmed";

const CONFIRMED_ONLY = (scope: CountScope): string => (scope === "confirmed" ? " AND (d.send_state IS NOT NULL OR o.state IN ('conflict', 'needs_review'))" : "");

/**
 * Counts for the sync indicator. `needsAttention` = rejected, conflict, price review or not-eligible commands the
 * seller must look at. `pending`/`sending` count only work that can actually be sent: with a confirmed `dataset` given, a
 * command of another dataset (or a legacy one) is never "pending", whatever state it is still stored in.
 */
export async function countOutbox(db: SqlExecutor, ownerAccountId: string, dataset?: DatasetIdentity | null, scope: CountScope = "all"): Promise<OutboxCounts> {
  const heldMarks = CUSTOMER_HELD_MESSAGES.map(() => "?").join(", ");
  const rows = await db.query<SqlRow>(
    `SELECT o.state AS state, o.dataset_environment AS dataset_environment, o.dataset_id AS dataset_id, o.eligibility AS eligibility, (COALESCE(o.last_error, '') IN (${heldMarks})) AS held, count(*) AS n
     FROM outbox o JOIN local_order_draft d ON d.local_id = o.draft_local_id
     WHERE d.owner_account_id = ? AND o.state IN ('pending', 'sending', 'rejected', 'conflict', 'needs_review')${CONFIRMED_ONLY(scope)}
     GROUP BY o.state, o.dataset_environment, o.dataset_id, o.eligibility, (COALESCE(o.last_error, '') IN (${heldMarks}))`,
    [...CUSTOMER_HELD_MESSAGES, ownerAccountId, ...CUSTOMER_HELD_MESSAGES],
  );
  const counts = { pending: 0, sending: 0, needsAttention: 0 };
  for (const row of rows) {
    const n = Number(row.n);
    const state = String(row.state);
    if (state === "pending" || state === "sending") {
      const own = datasetOf(row);
      const held = Number(row.held) === 1;
      const sendable = !held && own !== null && isOperationalEligibility(String(row.eligibility)) && (dataset === undefined || dataset === null || sameDataset(own, dataset));
      if (sendable) counts[state] += n;
      else counts.needsAttention += n;
    } else {
      counts.needsAttention += n;
    }
  }
  return counts;
}

/** One order the seller must look at, with the reason in the seller's words. */
export interface AttentionItem {
  readonly localId: string;
  readonly customerName: string;
  readonly reason: string;
}

const ATTENTION_FALLBACK: Readonly<Record<string, string>> = {
  needs_review: "O preço mudou — revise o pedido.",
  conflict: "O pedido mudou no servidor — revise antes de enviar.",
  rejected: "O pedido não foi aceito — revise os dados.",
  pending: "O pedido está retido — revise.",
};

/** Orders that need attention (rejected, conflict, price review, held for the customer), one per draft, newest first. */
export async function listAttentionItems(db: SqlExecutor, ownerAccountId: string, limit = 10, scope: CountScope = "all"): Promise<AttentionItem[]> {
  const heldMarks = CUSTOMER_HELD_MESSAGES.map(() => "?").join(", ");
  const rows = await db.query<SqlRow>(
    `SELECT d.local_id AS local_id, d.customer_name AS customer_name, o.state AS state, o.last_error AS last_error
     FROM outbox o JOIN local_order_draft d ON d.local_id = o.draft_local_id
     WHERE d.owner_account_id = ? AND (o.state IN ('rejected', 'conflict', 'needs_review') OR (o.state = 'pending' AND COALESCE(o.last_error, '') IN (${heldMarks})))${CONFIRMED_ONLY(scope)}
     ORDER BY o.updated_at DESC, o.rowid DESC`,
    [ownerAccountId, ...CUSTOMER_HELD_MESSAGES],
  );
  const seen = new Set<string>();
  const items: AttentionItem[] = [];
  for (const row of rows) {
    const localId = String(row.local_id);
    if (seen.has(localId)) continue;
    seen.add(localId);
    const lastError = row.last_error === null || row.last_error === undefined ? "" : String(row.last_error);
    items.push({ localId, customerName: String(row.customer_name), reason: lastError !== "" ? lastError : (ATTENTION_FALLBACK[String(row.state)] ?? "Revise o pedido.") });
    if (items.length >= limit) break;
  }
  // Orders the server refused to send to the ERP wait for the seller too (the reason is the stored refusal text).
  if (items.length < limit) {
    const refused = await db.query<SqlRow>(
      "SELECT local_id, customer_name, send_error FROM local_order_draft WHERE owner_account_id = ? AND send_state = 'refused' ORDER BY updated_at DESC, local_id",
      [ownerAccountId],
    );
    for (const row of refused) {
      const localId = String(row.local_id);
      if (seen.has(localId) || items.length >= limit) continue;
      seen.add(localId);
      items.push({ localId, customerName: String(row.customer_name), reason: row.send_error === null || row.send_error === undefined ? "O envio do pedido foi recusado — revise." : String(row.send_error) });
    }
  }
  return items;
}

/* ---------- payload ---------- */

export function buildPayload(input: Pick<SaveDraftInput, "customerCode" | "negotiationTypeCode" | "topCode" | "carrierCode" | "freightType" | "notes" | "items" | "discountOverLimitAccepted">): OrderCommandPayload {
  return {
    request: {
      customerCode: input.customerCode,
      negotiationTypeCode: input.negotiationTypeCode,
      ...(input.topCode !== undefined && input.topCode !== null ? { topCode: input.topCode } : {}),
      carrierCode: input.carrierCode ?? null,
      ...(input.freightType !== undefined && input.freightType !== null ? { freightType: input.freightType } : {}),
      notes: input.notes,
      ...(input.discountOverLimitAccepted === true ? { discountAboveLimitAccepted: true as const } : {}),
      items: input.items.map((item) => ({
        productCode: item.productCode,
        quantity: item.quantity,
        ...(item.discountPercent !== "0" ? { discountPercent: item.discountPercent } : {}),
      })),
    },
    prices: input.items.map((item) => ({
      productCode: item.productCode,
      description: item.description,
      unitPrice: unitPriceOf(item.priceJson),
    })),
  };
}

/** The unit price a stored price context carries; `null` for "Sem preço" (a missing price is never 0). */
export function unitPriceOf(priceJson: string): string | null {
  try {
    const parsed = JSON.parse(priceJson) as { state?: string; unitPrice?: string | null };
    return parsed.state === "priced" || parsed.state === "zero" ? (parsed.unitPrice ?? null) : null;
  } catch {
    return null;
  }
}

/* ---------- save ---------- */

const UNRESOLVED: readonly OutboxState[] = ["pending", "sending", "conflict", "needs_review"];

async function insertItems(tx: SqlExecutor, localId: string, items: readonly DraftItemInput[]): Promise<void> {
  await tx.execute("DELETE FROM local_order_item WHERE draft_local_id = ?", [localId]);
  for (const [index, item] of items.entries()) {
    await tx.execute(
      `INSERT INTO local_order_item (draft_local_id, position, product_code, description, unit, quantity, discount_percent, price_json, group_code, group_name, ipi_json, max_discount_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [localId, index + 1, item.productCode, item.description, item.unit, item.quantity, item.discountPercent, item.priceJson, item.groupCode, item.groupName, item.ipiJson ?? null, item.maxDiscountPercent ?? null],
    );
  }
}

async function insertOp(
  tx: SqlExecutor,
  env: OfflineEnv,
  op: {
    type: OutboxType;
    idempotencyKey: string;
    payload: OrderCommandPayload;
    baseVersion: number | null;
    draftLocalId: string;
    /** Identity stamped on the command: the draft's own (never re-stamped from the current dataset). */
    dataset: DatasetIdentity | null;
  },
): Promise<void> {
  const now = isoNow(env);
  await tx.execute(
    `INSERT INTO outbox (local_id, operation_id, idempotency_key, type, payload, state, attempts, base_version, draft_local_id, created_at, updated_at, dataset_environment, dataset_id, eligibility)
     VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?, ?)`,
    [
      env.newId(),
      env.newId(),
      op.idempotencyKey,
      op.type,
      JSON.stringify(op.payload),
      op.baseVersion,
      op.draftLocalId,
      now,
      now,
      op.dataset?.environment ?? null,
      op.dataset?.datasetId ?? null,
      op.dataset === null ? "unchecked" : "eligible",
    ],
  );
}

async function setOpPayload(tx: SqlExecutor, env: OfflineEnv, op: OutboxRecord, payload: OrderCommandPayload): Promise<void> {
  await tx.execute("UPDATE outbox SET payload = ?, updated_at = ? WHERE local_id = ?", [JSON.stringify(payload), isoNow(env), op.localId]);
}

export class DraftNotEditableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftNotEditableError";
  }
}

/**
 * Saves a draft locally and queues (or coalesces) the command that will deliver it. One transaction.
 *
 * Which command an edit produces, and why it never creates a second order:
 * - New draft → `order.create` with a fresh idempotency key.
 * - The create was never attempted (`attempts = 0`) or a replace is still unsent → the pending command is updated in
 *   place (nothing has left the device, so the key still identifies the same payload).
 * - The create was attempted (its outcome may be unknown) or is in flight → its payload is FROZEN; the edit becomes
 *   an `order.replace` queued behind it (resolved to the remote id/version once the create is accepted). A retry of
 *   the create therefore resends byte-identical data under the same key.
 * - The create was definitively rejected → nothing exists on the server; a new `order.create` with a NEW key replaces it.
 * - A synced draft → `order.replace` with `base_version` = the server version the edit started from (`expectedVersion`).
 */
export async function saveOrderDraft(db: SqlDatabase, env: OfflineEnv, input: SaveDraftInput): Promise<string> {
  return db.transaction(async (tx) => {
    // A customer created on this device and not yet confirmed MAY receive an order (owner 2026-11-26): it stays queued behind the
    // customer and goes out with the real code. A local code that points to no usable pending customer saves nothing.
    if (pendingCustomerBlockOf(input.customerCode) !== null) {
      const gate = await pendingCustomerOrderGate(tx, input.ownerAccountId, input.customerCode);
      if (gate.kind === "refused") throw new PendingCustomerOrderError(gate.message);
    }
    const now = isoNow(env);
    let payload = buildPayload(input);

    // The dataset the server last confirmed: a new draft is stamped with it (it was priced against that data). Without a
    // confirmed identity nothing is created: the order could not be tied to a dataset.
    const confirmed = await readExpectedDataset(tx);

    const assertLoadedUnderConfirmed = () => {
      if (confirmed === null || input.loadedDataset === null) throw new DatasetUnavailableError();
      if (!sameDataset(input.loadedDataset, confirmed)) throw new DatasetChangedError();
    };

    if (input.localId === undefined) {
      assertLoadedUnderConfirmed();
      if (confirmed === null) throw new DatasetUnavailableError();
      const localId = env.newId();
      const key = env.newId();
      const recovery = input.recovery === true;
      await tx.execute(
        `INSERT INTO local_order_draft (local_id, owner_account_id, client_request_id, customer_code, customer_name, negotiation_type_code, top_code, carrier_code, freight_type, notes, status, created_at, updated_at, dataset_environment, dataset_id, eligibility, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'eligible', ?)`,
        [localId, input.ownerAccountId, key, input.customerCode, input.customerName, input.negotiationTypeCode, input.topCode ?? null, input.carrierCode ?? null, input.freightType ?? null, input.notes, recovery ? "local_only" : "pending_sync", now, now, confirmed.environment, confirmed.datasetId, recovery ? "recovery" : "saved"],
      );
      await insertItems(tx, localId, input.items);
      if (input.discountOverLimitAccepted === true) await markDiscountOverLimit(tx, localId);
      // A recovery record has no command: nothing is queued, nothing can be sent.
      if (recovery) return localId;
      await insertOp(tx, env, { type: "order.create", idempotencyKey: key, payload, baseVersion: null, draftLocalId: localId, dataset: confirmed });
      if (input.sendRequested === true) await writeSendRequest(tx, localId, now);
      return localId;
    }

    const draft = await getDraft(tx, input.localId);
    if (draft !== null && draft.ownerAccountId === input.ownerAccountId && input.discountOverLimitAccepted === true) await markDiscountOverLimit(tx, draft.localId);
    if (draft === null || draft.ownerAccountId !== input.ownerAccountId) throw new DraftNotEditableError("Pedido não encontrado neste aparelho.");
    // The mark is one-way: a later command of the same order keeps carrying it.
    if (draft.discountOverLimitAccepted && input.discountOverLimitAccepted !== true) payload = buildPayload({ ...input, discountOverLimitAccepted: true });
    // A draft of another dataset (or a legacy one) is never edited: its commands would carry the old identity and be refused.
    if (!isOperationalEligibility(draft.eligibility) || !sameDataset(draft.dataset, confirmed)) {
      throw new DraftNotEditableError("Este pedido é de outro conjunto de dados e não pode ser alterado.");
    }
    assertLoadedUnderConfirmed();
    if (draft.kind === "recovery") {
      if (input.recovery !== true) {
        // "Salvar e sair" / "Confirmar" on an order that only had its recovery record: it becomes a saved order and its command is queued.
        await tx.execute(
          `UPDATE local_order_draft SET kind = 'saved', status = 'pending_sync', last_error = NULL, customer_code = ?, customer_name = ?, negotiation_type_code = ?, top_code = ?, carrier_code = ?, freight_type = ?, notes = ?, updated_at = ? WHERE local_id = ?`,
          [input.customerCode, input.customerName, input.negotiationTypeCode, input.topCode ?? null, input.carrierCode ?? null, input.freightType ?? null, input.notes, now, draft.localId],
        );
        await insertItems(tx, draft.localId, input.items);
        await tx.execute("DELETE FROM outbox WHERE draft_local_id = ?", [draft.localId]);
        await insertOp(tx, env, { type: "order.create", idempotencyKey: draft.clientRequestId, payload, baseVersion: null, draftLocalId: draft.localId, dataset: draft.dataset });
        if (input.sendRequested === true) await writeSendRequest(tx, draft.localId, now);
        return draft.localId;
      }
      await tx.execute(
        `UPDATE local_order_draft SET customer_code = ?, customer_name = ?, negotiation_type_code = ?, top_code = ?, carrier_code = ?, freight_type = ?, notes = ?, updated_at = ? WHERE local_id = ?`,
        [input.customerCode, input.customerName, input.negotiationTypeCode, input.topCode ?? null, input.carrierCode ?? null, input.freightType ?? null, input.notes, now, draft.localId],
      );
      await insertItems(tx, draft.localId, input.items);
      return draft.localId;
    }
    if (input.recovery === true) throw new DraftNotEditableError("Este pedido já está salvo e não usa a proteção contra fechamento.");
    // A sent order is read-only (queued/sent/unknown on the server); an order awaiting the discount approval may be edited, which
    // invalidates the approval request exactly like the server (it goes back to draft and must be sent again).
    if (isSubmittedReadOnly(draft)) {
      throw new DraftNotEditableError("Este pedido já foi enviado ao Sankhya e não pode ser alterado.");
    }
    // A confirmed order waiting for its delivery is blocked for editing (owner 2026-11-23). Only repeating "Confirmar" passes. Held or
    // conflicted orders (sync_error / conflict / needs_review) stay open for the seller to fix.
    if (isConfirmedLocked(draft) && input.sendRequested === undefined) {
      throw new DraftNotEditableError("Este pedido já foi confirmado e aguarda o envio ao Sankhya. Ele não pode mais ser alterado.");
    }
    const allOps = await listOutbox(tx, draft.localId);
    const create = allOps.filter((op) => op.type === "order.create").at(-1);
    const createRejected = create?.state === "rejected";
    // A rejected command is history the new save supersedes (every command carries the full order state).
    await tx.execute("DELETE FROM outbox WHERE draft_local_id = ? AND state = 'rejected'", [draft.localId]);
    const ops = allOps.filter((op) => op.state !== "rejected");
    const last = ops.at(-1);
    // "Confirmar" repeated (double tap, reopened waiting order) with nothing changed: no new command, no new row, the request stands.
    if (input.sendRequested === true && draft.sendState === "requested" && last !== undefined && JSON.stringify(last.payload) === JSON.stringify(payload) && !createRejected) {
      return draft.localId;
    }

    let status: DraftStatus = "pending_sync";
    let clientRequestId = draft.clientRequestId;

    if (draft.remoteId === null) {
      const openCreate = ops.filter((op) => op.type === "order.create").at(-1);
      const laterReplaces = ops.filter((op) => op.type === "order.replace" && op.state === "pending" && op.attempts === 0);
      if (create === undefined) throw new DraftNotEditableError("Pedido sem comando de criação.");
      if (openCreate !== undefined && openCreate.state === "pending" && openCreate.attempts === 0) {
        await setOpPayload(tx, env, openCreate, payload);
      } else if (createRejected) {
        // Definite rejection: the server holds nothing for this key. Start over with a new command and key.
        clientRequestId = env.newId();
        await insertOp(tx, env, { type: "order.create", idempotencyKey: clientRequestId, payload, baseVersion: null, draftLocalId: draft.localId, dataset: draft.dataset });
      } else if (laterReplaces.length > 0) {
        await setOpPayload(tx, env, laterReplaces.at(-1) as OutboxRecord, payload);
      } else {
        await insertOp(tx, env, { type: "order.replace", idempotencyKey: env.newId(), payload, baseVersion: null, draftLocalId: draft.localId, dataset: draft.dataset });
      }
    } else if (last !== undefined && last.type === "order.replace" && last.state === "pending" && last.attempts === 0) {
      await setOpPayload(tx, env, last, payload);
    } else if (last !== undefined && last.type === "order.replace" && last.state === "conflict") {
      // Editing while in conflict keeps the conflict: the seller's version is updated, the resolution is still theirs.
      await setOpPayload(tx, env, last, payload);
      status = "conflict";
    } else {
      await insertOp(tx, env, {
        type: "order.replace",
        idempotencyKey: env.newId(),
        payload,
        baseVersion: draft.remoteVersion,
        draftLocalId: draft.localId,
        dataset: draft.dataset,
      });
      if (last !== undefined && last.state === "needs_review") status = "needs_review";
    }

    await tx.execute(
      `UPDATE local_order_draft SET client_request_id = ?, customer_code = ?, customer_name = ?, negotiation_type_code = ?, top_code = ?, carrier_code = ?, freight_type = ?, notes = ?,
         status = ?, last_error = NULL, updated_at = ? WHERE local_id = ?`,
      [clientRequestId, input.customerCode, input.customerName, input.negotiationTypeCode, input.topCode ?? null, input.carrierCode ?? null, input.freightType ?? null, input.notes, status, now, draft.localId],
    );
    await insertItems(tx, draft.localId, input.items);
    if (input.sendRequested === true) await writeSendRequest(tx, draft.localId, now);
    // Plain save, or an edit: the old refusal/approval no longer describes this data; nothing is requested.
    else if (input.sendRequested === false || draft.sendState === "refused" || draft.sendState === "submitted") await clearSendRequest(tx, draft.localId);
    return draft.localId;
  });
}

/** One-way mark: the seller accepted a discount above a product limit. A later refusal in the same transaction rolls it back. */
async function markDiscountOverLimit(tx: SqlExecutor, localId: string): Promise<void> {
  await tx.execute("UPDATE local_order_draft SET discount_over_limit_accepted = 1 WHERE local_id = ?", [localId]);
}

/** Records the seller's request to send the order to the ERP (fresh attempt counter; the delivery waits for the create/replace queue). */
async function writeSendRequest(tx: SqlExecutor, localId: string, now: string): Promise<void> {
  await tx.execute(
    `UPDATE local_order_draft SET send_state = 'requested', send_code = NULL, send_error = NULL, send_attempts = 0, send_next_attempt_at = NULL, send_requested_at = ? WHERE local_id = ?`,
    [now, localId],
  );
}

async function clearSendRequest(tx: SqlExecutor, localId: string): Promise<void> {
  await tx.execute(
    `UPDATE local_order_draft SET send_state = NULL, send_code = NULL, send_error = NULL, send_attempts = 0, send_next_attempt_at = NULL, send_requested_at = NULL WHERE local_id = ?`,
    [localId],
  );
}

/**
 * "Reenviar": the seller asks again to send an order already held on the device (a refused send, or a delivery the ERP side
 * refused). Nothing is sent here; the queue does it. A read-only sent order (queued/sent/unknown) is never re-requested.
 */
export async function requestOrderSend(db: SqlDatabase, env: OfflineEnv, ownerAccountId: string, localId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const draft = await getDraft(tx, localId);
    if (draft === null || draft.ownerAccountId !== ownerAccountId) throw new DraftNotEditableError("Pedido não encontrado neste aparelho.");
    if (isSubmittedReadOnly(draft)) return;
    await writeSendRequest(tx, localId, isoNow(env));
  });
}

/** True when the draft has commands the server has not yet accepted (used to keep the seller informed, never to block them). */
export async function hasUnresolvedOps(db: SqlExecutor, draftLocalId: string): Promise<boolean> {
  const ops = await listOutbox(db, draftLocalId);
  return ops.some((op) => UNRESOLVED.includes(op.state));
}
