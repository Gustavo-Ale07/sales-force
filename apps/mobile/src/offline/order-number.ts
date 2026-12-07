import { documentKindOfOrder, type DocumentTopRules } from "@salesforce/domain";
import { draftErpNumber, type DraftRecord } from "@salesforce/mobile-db";

/**
 * The only order number the seller ever sees is the unique Sankhya number (NUNOTA), and only once it exists. The internal Force
 * number (`remoteDraftNumber`) is never printed anywhere: before the confirmation the order is just "Pedido" / "Orçamento".
 */

type NumberSource = Pick<DraftRecord, "erpNumber" | "erpStage"> & Partial<Pick<DraftRecord, "serverSnapshot" | "sendState">>;

function snapshotNumber(snapshot: unknown): number | null {
  if (typeof snapshot !== "object" || snapshot === null || !("erpNumber" in snapshot)) return null;
  const value = (snapshot as { erpNumber: unknown }).erpNumber;
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** Sankhya number of the order, `null` while it is not known (not confirmed, or not delivered yet). */
export function erpNumberOfDraft(draft: NumberSource): number | null {
  // A send is pending (new confirmation or resend of an edit): the note is being created/replaced, so any number held here is the
  // OLD note (edit recreates it in Sankhya). Never shown; the card says only "Pedido" until the server answers the current number.
  if (draft.sendState === "requested") return null;
  return draftErpNumber(draft) ?? snapshotNumber(draft.serverSnapshot);
}

/** "Pedido nº 2511" / "Orçamento nº 2511"; without a number only the word ("Pedido" / "Orçamento"). */
export function orderIdentity(number: number | null, quotation: boolean): string {
  const word = quotation ? "Orçamento" : "Pedido";
  return number === null ? word : `${word} nº ${number}`;
}

/** Post-confirmation follow-up: the screen keeps asking for the Sankhya number while it is open, with growing intervals, for a bounded time. */
export const FOLLOW_BUDGET_MS = 60_000;
export const FOLLOW_FIRST_MS = 1_500;
export const FOLLOW_MAX_MS = 5_000;

/** Wait before read number `attempt` (0-based): 1.5 s growing by 40% each time, never above 5 s. */
export function followDelay(attempt: number): number {
  return Math.min(FOLLOW_MAX_MS, Math.round(FOLLOW_FIRST_MS * 1.4 ** attempt));
}

/** "Orçamento" or "Pedido" of a sale, by its current operation (`topCode` = a fresher one just read from the server). */
export function isQuotationDraft(draft: Pick<DraftRecord, "erpStage"> & Partial<Pick<DraftRecord, "topCode">>, tops?: DocumentTopRules | null, topCode: number | null | undefined = draft.topCode): boolean {
  return documentKindOfOrder(topCode, tops, draft.erpStage?.stage) === "quote";
}
