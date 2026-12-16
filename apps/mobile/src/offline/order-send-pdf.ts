import type { DraftRecord } from "@salesforce/mobile-db";
import type { OrderDetail } from "@salesforce/contracts";
import {
  customerSituationLabel,
  documentFreightLabels,
  documentIpiPercent,
  documentKindOfOrder,
  documentStatusLabels,
  orderDocumentConditions,
  renderOrderHtml,
  resolveDocumentCarrier,
  toOrderDocument,
  type DocumentTopRules,
  type OrderDocumentModel,
} from "@salesforce/domain";
import type { EditorLine } from "../data/order-draft";
import { erpNumberOfDraft } from "./order-number";
import { pdfStatusLabelOf, shareOrderPdf, UNCONFIRMED_PDF_LABEL, type OrderPdfExtras, type OrderPdfPort, type ShareOrderPdfResult } from "./order-pdf";
import { activeStageView } from "./sales-status";

/**
 * "Enviar para o cliente" on an order already made, at any stage (owner 2026-12-16). While the order is still being assembled the
 * document is sealed "Não confirmado"; once it went on, the seal is its number and current situation. Nothing is saved or written.
 */

const ASSEMBLING: ReadonlySet<string> = new Set(["draft", "awaiting_approval", "approved", "approval_rejected"]);
const ASSEMBLING_LABELS: ReadonlySet<string> = new Set(
  [...ASSEMBLING].map((status) => documentStatusLabels[status as "draft" | "awaiting_approval" | "approved" | "approval_rejected"]),
);

/** "Pedido nº 123 · situação"; without a number yet, the situation alone. */
export function sentSealOf(number: number | null, quotation: boolean, situation: string): string {
  return number === null ? situation : `${quotation ? "Orçamento" : "Pedido"} nº ${number} · ${situation}`;
}

function draftIsAssembling(draft: DraftRecord): boolean {
  return erpNumberOfDraft(draft) === null && ASSEMBLING_LABELS.has(pdfStatusLabelOf(draft));
}

/** Seal of the device's copy of an order. */
export function draftSealOf(draft: DraftRecord, quotation: boolean): string {
  if (draftIsAssembling(draft)) return UNCONFIRMED_PDF_LABEL;
  const stage = activeStageView(draft) === null ? null : draft.erpStage?.stage;
  const refused = pdfStatusLabelOf(draft) === documentStatusLabels.rejected;
  return sentSealOf(erpNumberOfDraft(draft), quotation, customerSituationLabel(stage, refused ? "rejected" : "sent"));
}

export interface DetailPdfExtras extends Pick<OrderPdfExtras, "negotiationTypes" | "carriers" | "customerRegistry" | "customerDefaultCarrierName" | "issuedAt"> {
  readonly tops?: DocumentTopRules | null;
}

const quotationOfDetail = (order: OrderDetail, tops: DocumentTopRules | null | undefined): boolean =>
  documentKindOfOrder(order.topCode, tops ?? null, order.erpStage?.stage) === "quote";

/** The document of the order exactly as the server answers it (lines, prices, discounts, totals: Sankhya's once it is there). */
export function detailDocumentOf(order: OrderDetail, extras: DetailPdfExtras = {}): OrderDocumentModel {
  const quotation = quotationOfDetail(order, extras.tops);
  const number = order.erpNumber ?? order.erpStage?.nunota ?? null;
  const assembling = number === null && ASSEMBLING.has(order.status) && order.external !== true;
  const carrier = order.carrierCode == null ? undefined : extras.carriers?.find((entry) => entry.code === order.carrierCode)?.name;
  // Born in the ERP: the ERP's own total and IPI, never a local estimate.
  const erp = order.external === true ? order.erpDocument : undefined;
  return toOrderDocument({
    kind: quotation ? "quote" : "order",
    erpNumber: number,
    customerCode: order.customerCode,
    customerName: order.customerName,
    ...(extras.customerRegistry === undefined ? {} : { customerRegistry: extras.customerRegistry }),
    carrierName: resolveDocumentCarrier(erp?.carrierName ?? carrier, extras.customerDefaultCarrierName),
    conditions: orderDocumentConditions({
      negotiationTypeCode: order.negotiationTypeCode,
      ...(extras.negotiationTypes === undefined ? {} : { negotiationTypes: extras.negotiationTypes }),
      freightLabel: order.freightType == null ? null : documentFreightLabels[order.freightType],
    }),
    statusLabel: assembling ? UNCONFIRMED_PDF_LABEL : sentSealOf(number, quotation, customerSituationLabel(order.erpStage?.stage, order.status)),
    createdAt: order.createdAt,
    // The ERP note of an order born in Sankhya may be internal to the back office: never to the customer (PAR-1).
    notes: order.external === true ? null : order.notes,
    items: order.items.map((item) => ({
      ...item,
      ipiPercent: documentIpiPercent((item as { ipi?: Parameters<typeof documentIpiPercent>[0] }).ipi),
      barcode: (item as { barcode?: string | null }).barcode ?? null,
    })),
    totals: erp === undefined || erp === null ? order.totals : { ...order.totals, estimatedTotal: erp.total },
    ...(erp !== undefined && erp !== null ? {} : order.ipi === undefined ? {} : { ipi: order.ipi }),
  });
}

export type SendOrderResult = ShareOrderPdfResult | { readonly ok: false; readonly reason: "offline" };

export interface SendOrderInput {
  readonly port: OrderPdfPort;
  /** Server read of the order; absent or `remoteId` null = only the device's copy. */
  readonly read?: (remoteId: string) => Promise<OrderDetail>;
  readonly remoteId: string | null;
  /** The device's copy, when this device holds the order. */
  readonly local?: { readonly draft: DraftRecord; readonly lines: readonly EditorLine[] };
  readonly extras?: DetailPdfExtras & Pick<OrderPdfExtras, "ipiFree">;
}

async function shareDetail(port: OrderPdfPort, order: OrderDetail, extras: DetailPdfExtras): Promise<SendOrderResult> {
  if (order.items.length === 0) return { ok: false, reason: "empty" };
  try {
    const logoSrc = port.logoDataUri === undefined ? null : await port.logoDataUri().catch(() => null);
    const issuedAt = extras.issuedAt ?? new Date().toISOString();
    const model = detailDocumentOf(order, extras);
    const html = renderOrderHtml(model, { ...(logoSrc === null ? {} : { logoSrc }), brandName: "PLAC", issuedAt });
    await port.sharePdf(html, model.erpNumber === null ? "pedido" : `pedido-${model.erpNumber}`);
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * Opens the share list with the order's PDF. An order already sent is read from the server (the Sankhya data as it is now); offline
 * the device's copy stands in, except for an order born in the ERP, whose values only the server has.
 */
export async function sendOrderPdf({ port, read, remoteId, local, extras = {} }: SendOrderInput): Promise<SendOrderResult> {
  // Still being assembled: the device holds the newest version (edits may not have reached the server yet).
  const useServer = local === undefined || (local.draft.status === "synced" && !draftIsAssembling(local.draft));
  if (useServer && read !== undefined && remoteId !== null) {
    try {
      return await shareDetail(port, await read(remoteId), extras);
    } catch {
      /* falls back to the device's copy below */
    }
  }
  if (local === undefined || local.draft.external === true) return { ok: false, reason: "offline" };
  const quotation = extras.tops === undefined ? false : documentKindOfOrder(local.draft.topCode, extras.tops, local.draft.erpStage?.stage) === "quote";
  return shareOrderPdf(port, local.draft, local.lines, { ...extras, kind: quotation ? "quote" : "order", seal: draftSealOf(local.draft, quotation) });
}
