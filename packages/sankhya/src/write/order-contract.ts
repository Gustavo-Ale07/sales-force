import type { DecimalString } from '@salesforce/domain';
import type { ConfirmOrderResult } from './confirmar-nota.js';
import type { DeleteOrderResult } from './excluir-notas.js';

/**
 * Order delivery contract (SNK-7). Everything the worker hands to the gateway is already resolved from
 * configuration and the ERP mirror (D-8): the gateway adapter holds NO commercial literal.
 *
 * SNK-4: `originId` is the Sales Force order UUID (U-07); the adapter writes it to the dedicated origin
 * field `originField` (SNK-5), and `findOrderByOrigin` is how the worker proves, before ANY send or
 * resend, that the order does not already exist. There is no heuristic matching.
 */
export interface OrderWriteItem {
  readonly productCode: number;
  /** Decimal quantity (QTDNEG), canonical decimal string. */
  readonly quantity: DecimalString;
  /** Unit of measure of the product in the mirror (CODVOL). */
  readonly unit: string;
  /** Negotiated discount in percent (PERCDESC, D-7); `null`/zero = none. */
  readonly discountPercent: DecimalString | null;
  /**
   * The Force table price of the line (the price D-7 compares). Sent as VLRUNIT only when the note has a discount
   * (INFORMARPRECO "True", D-AK); a note with no discount lets the ERP resolve the price itself.
   */
  readonly listUnitPrice: DecimalString;
}

export interface OrderWriteRequest {
  /** Sales Force order UUID: origin id AND idempotency key, identical on every resend. */
  readonly originId: string;
  /** Dedicated origin field (SNK-5), validated by `isValidOriginField`. */
  readonly originField: string;
  readonly customerCode: number;
  readonly sellerCode: number | null;
  /** CODEMP, from `general.defaultCompanyCode`. */
  readonly companyCode: number;
  /** CODTIPOPER, the order header TOP. */
  readonly topCode: number;
  /** CODTIPVENDA, the chosen negotiation type. */
  readonly negotiationTypeCode: number;
  /** CODPARCTRANSP, only when the header carries one. */
  readonly carrierCode: number | null;
  /** Freight type chosen on the order: CIF_FOB 'C' | 'F' | 'S' and TIPFRETE 'N' (CIF/FOB) or 'S' (no freight). */
  readonly freightType: 'CIF' | 'FOB' | 'SEM_FRETE';
  /** AD_EXPEDICAO: 'S' when true, 'N' when false (D-O). */
  readonly expedicao: boolean;
  /** CODLOCALORIG, from `sales.orderStockLocationCode`. */
  readonly stockLocationCode: number;
  /** Order date, `yyyy-MM-dd` (DTNEG is sent as dd/MM/yyyy). */
  readonly orderDate: string;
  readonly notes: string | null;
  readonly items: readonly OrderWriteItem[];
  /**
   * PRICEVER-1 (owner rule 2026-12-01): send the explicit unit price (INFORMARPRECO "True", VLRUNIT on every line) even without a
   * discount, because the customer has a chosen price table version. Absent/false = the D-AK rule (only with a discount).
   */
  readonly informedPrice?: boolean;
}

export interface IncludeOrderResult {
  /** NUNOTA assigned by the ERP (`responseBody.pk.NUNOTA`, F-44). */
  readonly erpOrderNumber: number;
}

/** An order found in the ERP by its origin id. */
export interface ErpOrderRef {
  readonly erpOrderNumber: number;
  /** `STATUSNOTA = 'L'`; a freshly written order is pending ('A'), F-46. */
  readonly confirmed: boolean;
}

/** What the worker rereads after writing (D-7). */
export interface WrittenOrderItem {
  readonly productCode: number;
  readonly quantity: DecimalString;
  /** VLRUNIT as stored by the ERP. */
  readonly unitPrice: DecimalString;
  readonly discountPercent: DecimalString | null;
  /** VLRDESC as stored by the ERP (derived by the ERP, never computed by the Force, F-14); null when absent. */
  readonly discountAmount: DecimalString | null;
  /** VLRIPI of the line as stored by the ERP (the ERP calculates it, on the NET line); null when absent. */
  readonly ipiAmount: DecimalString | null;
}

export interface WrittenOrder extends ErpOrderRef {
  /** Header VLRNOTA (sum of the net lines + IPIs); null when absent. */
  readonly totalAmount: DecimalString | null;
  /** Header VLRIPI; null when absent. */
  readonly ipiAmount: DecimalString | null;
  readonly items: readonly WrittenOrderItem[];
}

export interface OrderCallOptions {
  readonly signal?: AbortSignal;
}

export interface SankhyaWritePort {
  /**
   * First step of delivery (CACSP.incluirNota): the order is born pending. NEVER called before
   * `findOrderByOrigin` returned null for the same `originId` (SNK-4).
   */
  includeOrder(request: OrderWriteRequest, options?: OrderCallOptions): Promise<IncludeOrderResult>;
  /**
   * Second step (CACSP.confirmarNota, NEEDS VALIDATION in the Sandbox). Idempotent: an already confirmed note is
   * `already_confirmed`; a confirmation held by a pending release is `release_pending` (not an error); any other ERP
   * refusal throws a `validation` error with the readable reason. Never re-includes.
   */
  confirmOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<ConfirmOrderResult>;
  /**
   * Edit = delete and recreate (owner ruling 2026-11-27): CACSP.excluirNotas on an UNCONFIRMED order (F-51). NEVER called
   * before the worker re-read `readOrderEditFacts` live and `canEditOrder` allowed it. Refused by the ERP = `validation`.
   */
  deleteOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<DeleteOrderResult>;
}

/**
 * Facts the edit predicate (`canEditOrder`, domain) is evaluated from. Read live by the worker right before a delete (SELECT only):
 * header (TGFCAB), release lines (TSILIB), the invoicing link (TGFVAR) and the financial records (TGFFIN). `hasDefinitiveFinancial`
 * is true for a title that is not the PROVISIONAL one an unconfirmed order already carries (PROVISAO <> 'S', or settled: DHBAIXA
 * filled); that reading of "financeiro gerado" awaits the owner's confirmation (spike §9.69).
 */
export interface ErpOrderEditReading {
  readonly erpOrderNumber: number;
  /** The note exists in TGFCAB. */
  readonly found: boolean;
  /** TGFCAB.CODTIPOPER read live; the worker compares it with the configured quote TOPs (EDIT-1 exception 2026-11-30). */
  readonly codtipoper: number | null;
  readonly statusNota: string | null;
  readonly orderCargo: number | null;
  readonly hasReleaseLines: boolean;
  readonly hasInvoiceLink: boolean;
  readonly hasDefinitiveFinancial: boolean;
}

/**
 * Facts about one ERP order that the domain maps to a status (SNK-7 P2). Same shape as the domain's
 * `ErpOrderStatusFacts`; how each fact is read from the ERP is NEEDS VALIDATION (spike 9.48 item 9).
 */
export interface ErpOrderStatusFactsReading {
  readonly found: boolean;
  readonly cancelled: boolean;
  readonly confirmed: boolean;
  readonly awaitingRelease: boolean;
  readonly awaitingBilling: boolean;
  readonly invoiced: boolean;
  readonly invoiceStatus: string | null;
}

export interface ErpOrderStatusReading {
  readonly erpOrderNumber: number;
  readonly facts: ErpOrderStatusFactsReading;
  /** Invoice number when one exists. */
  readonly invoiceNumber: number | null;
  /**
   * Codes of the release (TSILIB) events seen for the order (D6b). Absent when the source did not provide them.
   * Reading them from the ERP is NEEDS VALIDATION together with the rest of the status source (spike 9.48 item 9).
   */
  readonly releaseEventCodes?: readonly number[];
}

/**
 * One release line of an ERP note (TSILIB, TABELA = 'TGFCAB'). Who released it is deliberately NOT read.
 * `description` is VGFLIBEVE.DESCRICAO (null when the event has none or the description could not be read).
 */
export interface ErpReleaseLineReading {
  readonly event: number;
  readonly description: string | null;
  /** DHLIB is filled. */
  readonly released: boolean;
  /** REPROVADO = 'S', or dated with VLRLIBERADO = 0 (`isReleaseLineDenied`, domain). */
  readonly denied: boolean;
}

/**
 * Release facts of one note already included in the ERP (NUNOTA known). Header columns are carried as read and not
 * interpreted yet (billing is a later block); only `lines` feed the release state.
 */
export interface ErpOrderReleaseReading {
  readonly erpOrderNumber: number;
  /** The note exists in TGFCAB. */
  readonly found: boolean;
  readonly statusNota: string | null;
  readonly adStatus: string | null;
  readonly pending: string | null;
  readonly lines: readonly ErpReleaseLineReading[];
  /** Billing facts (read-only, same cycle). Absent when the source did not provide them. */
  readonly billing?: ErpBillingReading;
  /** Error code of the billing read that failed for this order (no order data): the stored billing state must be kept. */
  readonly billingErrorCode?: string;
}

/** One item of the order note as billed: QTDNEG, QTDENTREGUE and PENDENTE as read (decimal strings). */
export interface ErpBillingItemReading {
  readonly sequence: number;
  readonly productCode: number;
  readonly ordered: string;
  readonly delivered: string;
  readonly pending: string | null;
}

/**
 * Billing facts of one order note. `cancelled` is true only when the note is absent from TGFCAB AND present in the
 * cancellation tables (TGFCAB_EXC / TGFCAN); a note that simply cannot be found is never deduced as cancelled.
 * `invoiced` needs a TGFVAR link (NUNOTAORIG) to a sale note (TIPMOV 'V') with STATUSNOTA 'L'.
 */
export interface ErpBillingReading {
  readonly cancelled: boolean;
  readonly invoiced: boolean;
  /** Earliest DTFATUR of the sale notes, `YYYY-MM-DD`; null when absent or unreadable. */
  readonly invoicedAt: string | null;
  /** STATUSNFE = 'A' or DHPROTOC filled on a sale note. */
  readonly nfeAuthorized: boolean;
  /** VLRNOTA of the invoiced sale notes (exact sum, decimal string), read in the same query as the date; absent/null = unknown. */
  readonly invoiceTotal?: string | null;
  readonly items: readonly ErpBillingItemReading[];
}

/**
 * Facts the order stage is classified from (owner production survey 2026-11-23): header (TGFCAB), pending releases (TSILIB with
 * DHLIB null) and the invoicing link (TGFVAR). Interpreted only by the domain (`classifyOrderStage`). Column access of the
 * integration user is NEEDS VALIDATION in the Sandbox (docs/sankhya-spike.md, order stage block).
 */
export interface ErpOrderStageReading {
  readonly erpOrderNumber: number;
  /** The note exists in TGFCAB. When false the other facts are empty and the caller keeps what it stored. */
  readonly found: boolean;
  readonly codtipoper: number | null;
  /**
   * The rest of the note header as Sankhya holds it now (soft read: absent = not read, the stored header is kept).
   * `changedAt` is TGFCAB.DTALTER as an ISO instant (Brasília time in the ERP).
   */
  readonly header?: {
    readonly negotiationTypeCode: number | null;
    readonly totalAmount: DecimalString | null;
    readonly ipiAmount: DecimalString | null;
    readonly changedAt: string | null;
    /** TGFCAB.CODEMP; null when empty. Absent on older readings. */
    readonly companyCode?: number | null;
  };
  readonly statusNota: string | null;
  readonly pending: string | null;
  /** TGFCAB.ORDEMCARGA; null when empty. */
  readonly orderCargo: number | null;
  /**
   * TSILIB lines of the note with DHLIB null. `assignedUserCode` (TSILIB.CODUSULIB, the releaser the line is assigned to) is
   * optional: absent = not read or not assigned (release queue, docs/implementation/release-queue.md).
   */
  readonly pendingReleases: readonly { readonly event: number; readonly cascadeSequence: number | null; readonly assignedUserCode?: number | null }[];
  /**
   * Set when the separate, soft read of the assigned releaser (CODUSULIB) failed: the stage itself is still valid and
   * `pendingReleases` carry no `assignedUserCode`. A stable error code, never a message with data.
   */
  readonly assigneeReadErrorCode?: string;
  /** Some TSILIB line of the note (TABELA = 'TGFCAB', released or not) has REPROVADO = 'S' ("Barrado", owner rule 2026-11-24). Absent = false. */
  readonly hasReprovedRelease?: boolean;
  /**
   * EVERY TSILIB line of the note (TABELA = 'TGFCAB'), released or not (owner decision 2026-11-25): `released` = DHLIB filled,
   * `reproved` = REPROVADO = 'S'. Source of the awaited release level (`awaitedReleaseLevel`, domain); an empty list = the ERP has
   * no release line yet ("not confirmed in Sankhya"). Absent = not read: the stored level is kept.
   */
  readonly releaseLines?: readonly { readonly event: number; readonly cascadeSequence: number | null; readonly released: boolean; readonly reproved: boolean }[];
  /** A TGFVAR link with NUNOTAORIG = this note exists. */
  readonly hasInvoiceLink: boolean;
  /** NUMNOTA of the (earliest) linked note; null when none or unreadable. */
  readonly invoiceNumber: number | null;
}

export interface SankhyaOrderReadPort {
  /** Stage facts (read-only, batched by note number): one entry per requested number. */
  readOrderStageFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStageReading[]>;
  /** Edit eligibility facts (read-only, live, batched): one entry per requested number, `found` false when TGFCAB has none. */
  readOrderEditFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderEditReading[]>;
  /** Release state source (read-only): one entry per requested number, `found` false when TGFCAB has none. */
  readOrderReleaseFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderReleaseReading[]>;
  /** Status facts of already sent orders (P2); one entry per requested number, `found` false when the ERP has none. */
  readOrderStatusFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStatusReading[]>;
  /** SNK-4 origin check: exact match on the dedicated origin field, `null` when absent. */
  findOrderByOrigin(originField: string, originId: string, options?: OrderCallOptions): Promise<ErpOrderRef | null>;
  /** D-7 post-write reread of header state and item prices/discounts; `null` when the order is gone. */
  readWrittenOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<WrittenOrder | null>;
}
