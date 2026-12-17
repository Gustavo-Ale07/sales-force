import {
  acknowledgePriceReview,
  adoptRemoteDraft,
  countQuarantinedDrafts,
  discardLocalDraft,
  purgeLocalDraftAfterServerDelete,
  discardQuarantinedDraft,
  discardRecovery,
  getRecovery,
  getDraft,
  getDraftItems,
  getQuarantinedDraft,
  listOperationalDrafts,
  noteErpReplacement,
  listQuarantinedDrafts,
  readExpectedDataset,
  requestOrderSend,
  resolveConflict,
  saveOrderDraft,
  type ConfirmOutcome,
  type ConflictResolution,
  type DraftItemInput,
  type DraftItemRecord,
  type DraftRecord,
  type DatasetIdentity,
  type DraftStatus,
  type OfflineEnv,
  type OrderTransport,
  type QuarantinedDraftDetail,
  type QuarantinedDraftRecord,
  type SqlDatabase, readMinimumOrderRules, type MinimumOrderRules
} from "@salesforce/mobile-db";
import { getCachedProduct } from "@salesforce/mobile-db";
import type { IpiRef } from "@salesforce/domain";
import { discountTextOf, parseDiscountInput, parseQuantityInput, type EditorLine } from "../data/order-draft";
import { describeDuplicateFailure, type DuplicateFailure } from "../data/order-header";
import { sellerLimitApplier } from "./seller-discount-limit";
import type { DuplicateAsOrderRequest, DuplicateAsOrderResult, ListPriceContext, Page, ProductListItem } from "../data/ports";
import { toRemoteOrder } from "./transport";
import { cachedTopOptions, listSales, summarizeSales, type SalesFilters, type SalesRow, type SalesSummary } from "./sales";

export interface SaveLocalDraftInput {
  /** `null` = a new draft. */
  readonly localId: string | null;
  readonly customer: { readonly code: number; readonly name: string };
  readonly negotiationTypeCode: number | null;
  /** Order TOP (D-A): `null`/absent = none chosen, the server applies the default. */
  readonly topCode?: number | null;
  /** Optional carrier (D-C). */
  readonly carrierCode?: number | null;
  /** Freight (CIF | FOB | SEM_FRETE): required to send, not to save. */
  readonly freightType?: "CIF" | "FOB" | "SEM_FRETE" | null;
  readonly notes: string | null;
  readonly lines: readonly EditorLine[];
  /** "Confirmar" (true) on the summary step; absent (autosave) keeps the request as it is. */
  readonly sendRequested?: boolean;
  /** The dataset the editor was loaded under (from the entry configuration it showed); `null` = unknown, the save is refused. */
  readonly loadedDataset: DatasetIdentity | null;
  /** Legacy mark of the removed "Tem certeza" question: readable so old data loads, never written by the app any more. */
  readonly discountOverLimitAccepted?: boolean;
  /** Protection against a forced close only: a recovery record, invisible in the list, never sent, never counted. Absent = a saved order. */
  readonly recovery?: boolean;
}

export type DuplicateOutcome =
  | { readonly ok: true; readonly localId: string; readonly skippedLines: DuplicateAsOrderResult["skippedLines"] }
  | { readonly ok: false; readonly failure: DuplicateFailure };

export interface OpenedLocalDraft {
  readonly draft: DraftRecord;
  readonly lines: EditorLine[];
}

/** What the screens use to work with drafts that live on this device. */
export interface LocalOrdersPort {
  save(input: SaveLocalDraftInput): Promise<DraftRecord>;
  list(): Promise<DraftRecord[]>;
  /** One page of the sales list (Central de Vendas): filtered, counted and paged in SQLite. */
  listSales(filters: SalesFilters, request: { search: string; page: number; pageSize: number }): Promise<Page<SalesRow>>;
  /** Operations (by name) the device knows from the downloaded configuration: the options of the Tipo de operação filter. */
  topOptions?(): Promise<readonly { readonly code: number; readonly name: string }[]>;
  /** Counters and value of the same filters, for the summary above the list. */
  summarizeSales(filters: SalesFilters, search: string): Promise<SalesSummary>;
  /** One draft with its stored state, or `null` (used by the sale detail). */
  get(localId: string): Promise<DraftRecord | null>;
  open(localId: string): Promise<OpenedLocalDraft | null>;
  /** The minimum order rules kept on this device (offline); null before the first sync that brought them. */
  minimumOrderRules?(): Promise<MinimumOrderRules | null>;
  discard(localId: string): Promise<void>;
  /** After the SERVER deleted the draft this device had sent: drops the local copy (never used without the server's OK). */
  purgeAfterServerDelete(localId: string): Promise<void>;
  /** The order that was being built when the app closed (recovery record), or `null`. */
  getRecovery(): Promise<OpenedLocalDraft | null>;
  /** Deletes the recovery record only; saved orders are never touched. */
  discardRecovery(): Promise<void>;
  /** Retained (quarantined) drafts: never sent, never listed as operational work. Read-only plus an explicit local discard. */
  listQuarantined(): Promise<QuarantinedDraftRecord[]>;
  countQuarantined(): Promise<number>;
  openQuarantined(localId: string): Promise<QuarantinedDraftDetail | null>;
  /** Local-only delete of a never-sent retained draft; throws `DraftDiscardError` otherwise. There is no resend/convert counterpart. */
  discardQuarantined(localId: string): Promise<void>;
  acknowledgePriceReview(localId: string, refusedProductCodes?: readonly number[]): Promise<void>;
  resolveConflict(localId: string, resolution: ConflictResolution): Promise<void>;
  /** After a send refused for a changed price: queues the order to be priced again. Nothing is sent; differences come back as a price review. */
  updatePrices?(localId: string): Promise<void>;
  /** "Confirmar" / "Tentar de novo" for an order already saved: records the request; the sync delivers it (offline it waits). */
  requestSend(localId: string): Promise<void>;
  /** "Confirmar" / "Tentar de novo": delivers the order now and waits briefly for the Sankhya number; whatever is not concluded stays queued. Absent = nothing is attempted (queued). */
  confirm?(localId: string): Promise<ConfirmOutcome>;
  /** Reads the order's status once and returns its Sankhya number (`null` = not there yet; offline or failed read = what is stored). Absent = nothing to read. */
  readOrderNumber?(localId: string): Promise<number | null>;
  /** The server accepted an edit or a quote conversion made online: the replaced Sankhya number leaves the device at once. */
  noteReplacement?(order: { readonly id: string; readonly status: string; readonly version: number; readonly erpNumber: number | null }): Promise<void>;
  /** The local row of an order known by its server id (push tap: the notification carries the server id), or `null` when it is not on this device. */
  findByRemoteId?(remoteId: string): Promise<string | null>;
  /**
   * "Duplicar como pedido" (D-B): asks the server for a new order draft from a sent quotation, under the dataset the
   * quotation itself was created under, and brings it onto this device. Online only; a retry reuses the same
   * `clientRequestId` until the server answers definitively, so a lost reply never creates a second order.
   */
  duplicateAsOrder(localId: string): Promise<DuplicateOutcome>;
}

/** The editor keeps its own line model; only validated quantity/discount and the price snapshot are stored. */
export function toDraftItems(lines: readonly EditorLine[]): DraftItemInput[] {
  return lines.map((line) => {
    const quantity = parseQuantityInput(line.quantityText);
    if (!quantity.ok) throw new Error("Quantidade inválida em uma das linhas.");
    const discount = parseDiscountInput(line.discountText);
    if (!discount.ok) throw new Error("Desconto inválido em uma das linhas.");
    return {
      productCode: line.productCode,
      description: line.description,
      unit: line.unit,
      quantity: quantity.value,
      // A missing price has nothing to discount (P-09).
      discountPercent: line.price.state === "none" ? "0" : discount.value,
      priceJson: JSON.stringify(line.price),
      groupCode: line.group?.code ?? null,
      groupName: line.group?.name ?? null,
      ipiJson: JSON.stringify(line.ipi ?? { status: "unavailable" }),
      maxDiscountPercent: line.maxDiscountPercent ?? null,
    };
  });
}

function parseIpi(json: string | null | undefined): IpiRef {
  try {
    const parsed = JSON.parse(json ?? "null") as IpiRef | null;
    if (parsed?.status === "tariff") return { status: "tariff" };
    if (parsed?.status === "exempt") return { status: "exempt" };
    if (parsed?.status === "rate" && typeof parsed.percentual === "string") return parsed;
  } catch {
    // fall through: unreadable IPI data is "IPI não disponível", never a fabricated rate
  }
  return { status: "unavailable" };
}

function parsePrice(json: string): ListPriceContext {
  try {
    const parsed = JSON.parse(json) as ListPriceContext;
    if (parsed.state === "none" || ((parsed.state === "priced" || parsed.state === "zero") && typeof parsed.unitPrice === "string")) return parsed;
  } catch {
    // fall through: unreadable price data is "no price", never a fabricated value
  }
  return { state: "none", tableCode: null, versionId: null, noPriceReason: "no_price_row" };
}

export function linesFromDraftItems(items: readonly DraftItemRecord[]): EditorLine[] {
  return items.map((item) => ({
    key: `local-${item.position}`,
    productCode: item.productCode,
    description: item.description,
    unit: item.unit,
    quantityText: item.quantity.replace(".", ","),
    discountText: discountTextOf(item.discountPercent),
    price: parsePrice(item.priceJson),
    group: { code: item.groupCode, name: item.groupName },
    ipi: parseIpi(item.ipiJson),
    maxDiscountPercent: item.maxDiscountPercent ?? null,
  }));
}

/**
 * Barcodes (EAN) of the lines' products from the catalog cache, for the order PDF. Best effort: a product that is not cached
 * or has no barcode keeps its cell empty, and an unreadable cache never blocks opening the order.
 */
async function withBarcodes(db: SqlDatabase, lines: EditorLine[]): Promise<EditorLine[]> {
  if (lines.length === 0) return lines;
  try {
    const codes = [...new Set(lines.map((line) => line.productCode))];
    const rows = await db.query<{ code: number; barcode: string | null }>(
      `SELECT code, json_extract(data, '$.barcode') AS barcode FROM cache_product WHERE code IN (${codes.map(() => "?").join(", ")})`,
      codes,
    );
    const byCode = new Map<number, string>();
    for (const row of rows) if (typeof row.barcode === "string" && row.barcode.trim() !== "") byCode.set(Number(row.code), row.barcode.trim());
    return lines.map((line) => {
      const barcode = byCode.get(line.productCode);
      return barcode === undefined ? line : { ...line, barcode };
    });
  } catch {
    return lines;
  }
}

/**
 * The limit a reopened line must respect is today's one (rules cached on the device, read offline), not the snapshot taken when
 * the draft was saved: a rule created or lowered since then blocks sending too. A product no longer cached keeps its snapshot.
 */
async function withCurrentLimits(db: SqlDatabase, lines: EditorLine[]): Promise<EditorLine[]> {
  try {
    const apply = await sellerLimitApplier(db);
    return await Promise.all(
      lines.map(async (line) => {
        const cached = await getCachedProduct<ProductListItem>(db, line.productCode);
        return cached === null ? line : { ...line, maxDiscountPercent: apply(cached).maxDiscountPercent ?? null };
      }),
    );
  } catch {
    return lines;
  }
}

export function createLocalOrdersPort(deps: {
  readonly db: SqlDatabase;
  readonly env: OfflineEnv;
  readonly transport: OrderTransport;
  readonly ownerAccountId: string;
  /** The online call of D-B; absent = the action is unavailable. */
  readonly duplicateAsOrder?: (orderId: string, request: DuplicateAsOrderRequest) => Promise<DuplicateAsOrderResult>;
  /** Sync manager's confirm (deliver now, wait for the number). */
  readonly confirmOrder?: (localId: string) => Promise<ConfirmOutcome>;
  /** Sync manager's single status read of one order. */
  readonly readOrderNumber?: (localId: string) => Promise<number | null>;
  /** Called after any change so counters and the indicator update, and a sync can start when online. */
  readonly onChanged: () => void;
}): LocalOrdersPort {
  const { db, env, transport, ownerAccountId, onChanged } = deps;
  const duplicateRequestIds = new Map<string, string>();
  const refuse = (message: string): DuplicateOutcome => ({ ok: false, failure: { title: "Não foi possível duplicar como pedido", message, skipped: [] } });
  return {
    async save(input) {
      const id = await saveOrderDraft(db, env, {
        ownerAccountId,
        ...(input.localId === null ? {} : { localId: input.localId }),
        customerCode: input.customer.code,
        customerName: input.customer.name,
        negotiationTypeCode: input.negotiationTypeCode,
        ...(input.topCode === undefined ? {} : { topCode: input.topCode }),
        ...(input.carrierCode === undefined ? {} : { carrierCode: input.carrierCode }),
        ...(input.freightType === undefined ? {} : { freightType: input.freightType }),
        notes: input.notes,
        items: toDraftItems(input.lines),
        ...(input.sendRequested === undefined ? {} : { sendRequested: input.sendRequested }),
        loadedDataset: input.loadedDataset,
        ...(input.recovery === true ? { recovery: true } : {}),
      });
      const draft = await getDraft(db, id);
      onChanged();
      if (draft === null) throw new Error("Pedido não encontrado após salvar.");
      return draft;
    },
    // Only normal work for the confirmed dataset: legacy / other-dataset orders are not resumable orders (they are not listed on any screen; they are only counted in the sync indicator's attention counter).
    list: async () => listOperationalDrafts(db, ownerAccountId, await readExpectedDataset(db)),
    listSales: async (filters, request) => listSales(db, ownerAccountId, filters, request, env.now(), await readExpectedDataset(db)),
    topOptions: () => cachedTopOptions(db),
    summarizeSales: async (filters, search) => summarizeSales(db, ownerAccountId, filters, search, env.now(), await readExpectedDataset(db)),
    async get(localId) {
      const draft = await getDraft(db, localId);
      return draft !== null && draft.ownerAccountId === ownerAccountId ? draft : null;
    },
    minimumOrderRules: () => readMinimumOrderRules(db),
    async open(localId) {
      const draft = await getDraft(db, localId);
      if (draft === null || draft.ownerAccountId !== ownerAccountId) return null;
      return { draft, lines: await withCurrentLimits(db, await withBarcodes(db, linesFromDraftItems(await getDraftItems(db, localId)))) };
    },
    async discard(localId) {
      await discardLocalDraft(db, ownerAccountId, localId);
      onChanged();
    },
    async getRecovery() {
      const draft = await getRecovery(db, ownerAccountId);
      if (draft === null) return null;
      return { draft, lines: await withCurrentLimits(db, linesFromDraftItems(await getDraftItems(db, draft.localId))) };
    },
    async purgeAfterServerDelete(localId) {
      await purgeLocalDraftAfterServerDelete(db, ownerAccountId, localId);
      onChanged();
    },
    async discardRecovery() {
      await discardRecovery(db, ownerAccountId);
      onChanged();
    },
    listQuarantined: () => listQuarantinedDrafts(db, ownerAccountId),
    countQuarantined: () => countQuarantinedDrafts(db, ownerAccountId),
    openQuarantined: (localId) => getQuarantinedDraft(db, ownerAccountId, localId),
    async discardQuarantined(localId) {
      await discardQuarantinedDraft(db, ownerAccountId, localId);
      onChanged();
    },
    async acknowledgePriceReview(localId, refusedProductCodes) {
      await acknowledgePriceReview(db, env, localId, refusedProductCodes);
      onChanged();
    },
    async updatePrices(localId) {
      const draft = await getDraft(db, localId);
      if (draft === null || draft.ownerAccountId !== ownerAccountId) return;
      await saveOrderDraft(db, env, {
        ownerAccountId,
        localId,
        customerCode: draft.customerCode,
        customerName: draft.customerName,
        negotiationTypeCode: draft.negotiationTypeCode,
        topCode: draft.topCode,
        carrierCode: draft.carrierCode,
        freightType: draft.freightType,
        notes: draft.notes,
        items: await getDraftItems(db, localId),
        sendRequested: false,
        loadedDataset: draft.dataset,
      });
      onChanged();
    },
    async resolveConflict(localId, resolution) {
      await resolveConflict(db, env, transport, localId, resolution);
      onChanged();
    },
    async requestSend(localId) {
      await requestOrderSend(db, env, ownerAccountId, localId);
      onChanged();
    },
    async confirm(localId) {
      if (deps.confirmOrder === undefined) return { kind: "queued" };
      const outcome = await deps.confirmOrder(localId);
      onChanged();
      return outcome;
    },
    async noteReplacement(order) {
      await noteErpReplacement(db, env, ownerAccountId, order);
      onChanged();
    },
    async findByRemoteId(remoteId) {
      const rows = await db.query<{ local_id: string }>("SELECT local_id FROM local_order_draft WHERE remote_id = ? AND owner_account_id = ? AND kind = 'saved' LIMIT 1", [remoteId, ownerAccountId]);
      return rows[0] === undefined ? null : String(rows[0].local_id);
    },
    async readOrderNumber(localId) {
      if (deps.readOrderNumber === undefined) return null;
      const number = await deps.readOrderNumber(localId);
      onChanged();
      return number;
    },
    async duplicateAsOrder(localId) {
      const source = await getDraft(db, localId);
      if (source === null || source.ownerAccountId !== ownerAccountId) return refuse("Este orçamento não foi encontrado neste aparelho.");
      if (source.remoteId === null || source.status !== "synced") return refuse("Só é possível duplicar um orçamento já enviado.");
      if (source.dataset === null) return refuse("Este orçamento foi criado antes da verificação de dados e não pode ser duplicado.");
      if (deps.duplicateAsOrder === undefined) return refuse("Conecte-se para duplicar como pedido.");
      const clientRequestId = duplicateRequestIds.get(localId) ?? env.newId();
      duplicateRequestIds.set(localId, clientRequestId);
      try {
        // The quotation's own dataset, never "the current one": the server refuses a mismatch instead of repricing.
        const result = await deps.duplicateAsOrder(source.remoteId, {
          clientRequestId,
          expectedDataset: { environment: source.dataset.environment, datasetId: source.dataset.datasetId },
        });
        const adoptedId = await adoptRemoteDraft(db, env, { ownerAccountId, clientRequestId, order: toRemoteOrder(result.order) });
        duplicateRequestIds.delete(localId);
        onChanged();
        return { ok: true, localId: adoptedId, skippedLines: result.skippedLines };
      } catch (error) {
        const failure = describeDuplicateFailure(error);
        // A definitive answer ends the attempt; a network or server failure keeps the id so the retry is idempotent.
        const status = (error as { status?: number }).status;
        if (typeof status === "number" && status >= 400 && status < 500 && status !== 0 && status !== 429) duplicateRequestIds.delete(localId);
        return { ok: false, failure };
      }
    },
  };
}

/** Seller-facing text for a draft's sync state (never a technical error). */
export function describeDraftStatus(status: DraftStatus): string {
  switch (status) {
    case "local_only":
      return "Somente neste aparelho";
    case "pending_sync":
      return "Aguardando envio";
    case "syncing":
      return "Enviando...";
    case "synced":
      return "Enviado ao Force";
    case "sync_error":
      return "Erro ao sincronizar";
    case "conflict":
      return "Conflito: escolha a versão";
    case "needs_review":
      return "Revisar preços";
  }
}
