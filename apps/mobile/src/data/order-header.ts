import { ApiRequestError } from "./api";
import type { OrderEntryConfiguration } from "./ports";

/**
 * Header choices of an order (TOP, negotiation type, carrier) and the "Duplicar como pedido" outcome texts. Pure,
 * pt-BR, no ERP wording. The server stays authoritative for what is eligible (D-A, D-B, D-C).
 */
type SalesConfiguration = OrderEntryConfiguration["sales"];

/** Negotiation types the seller may choose: the ones flagged `sellable: false` are hidden; an unflagged one is sellable. */
export function sellableNegotiationTypes(types: SalesConfiguration["negotiationTypes"]): SalesConfiguration["negotiationTypes"] {
  return types.filter((type) => type.sellable !== false);
}

export interface TopOption {
  readonly code: number;
  readonly label: string;
}

/** Shown when the operation name is unknown (a configuration saved before names existed); never the code. */
export const TOP_FALLBACK_LABEL = "Tipo de operação";

/** The operation's name from the stored options (or the server's own name when given); never the code. */
export function topLabel(code: number, tops: SalesConfiguration["orderTops"] | null, serverName?: string | null): string {
  if (serverName !== undefined && serverName !== null && serverName !== "") return serverName;
  return tops?.options?.find((option) => option.code === code)?.name ?? TOP_FALLBACK_LABEL;
}

/** Every enabled operation, by name. Empty when the configuration carries no names yet. */
export function topOptions(tops: SalesConfiguration["orderTops"]): TopOption[] {
  return (tops.options ?? []).map((option) => ({ code: option.code, label: option.name }));
}

/** The operation a new sale starts with: the one the server pre-selects (the sales order), else the default order operation. */
export function newDocumentTop(tops: SalesConfiguration["orderTops"]): number | null {
  return tops.newDocumentTopCode ?? tops.defaultTopCode;
}

/** True when `topCode` is the installation's quotation TOP. */
export function isQuotationTop(topCode: number | null, tops: SalesConfiguration["orderTops"]): boolean {
  return topCode !== null && tops.quotationTopCode !== null && topCode === tops.quotationTopCode;
}

const skipReasonLabels: Record<string, string> = {
  product_removed: "produto removido",
  product_inactive: "produto inativo",
  no_price: "sem preço",
  zero_price: "preço zerado",
  product_hidden: "produto oculto",
  product_not_sellable: "produto indisponível para venda",
};

/** "Produto 12 (sem preço)" for each line the server left out of the new order. */
export function describeSkippedLines(lines: readonly { productCode: number; reason: string }[]): string[] {
  return lines.map((line) => `Produto ${line.productCode} (${skipReasonLabels[line.reason] ?? "não pôde ser copiado"})`);
}

export interface DuplicateFailure {
  readonly title: string;
  readonly message: string;
  readonly skipped: readonly string[];
}

/** User-facing text for a failed "Transformar em pedido" (400/409 reasons of the convert endpoint, network, session). */
export function describeConvertFailure(error: unknown): DuplicateFailure {
  const title = "Não foi possível transformar em pedido";
  if (error instanceof ApiRequestError) {
    if (error.isNetwork) return { title, message: "Sem conexão com o servidor. Conecte-se e tente novamente.", skipped: [] };
    const reason = error.reason ?? error.code;
    if (error.status === 400) return { title, message: "Esta operação não pode ser usada para transformar o orçamento em pedido.", skipped: [] };
    if (error.status === 409) {
      switch (reason) {
        case "not_a_quotation":
          return { title, message: "Este documento já é um pedido.", skipped: [] };
        case "version_conflict":
          return { title, message: "Este orçamento foi alterado em outro lugar. Atualize e tente novamente.", skipped: [] };
        case "dataset_mismatch":
          return { title, message: "Os dados do servidor mudaram. Atualize o aplicativo e tente novamente.", skipped: [] };
        case "delivery_in_progress":
          return { title, message: "O envio ao Sankhya está em andamento. Tente novamente em instantes.", skipped: [] };
        case "not_editable_in_erp":
          return { title, message: "Este orçamento não pode mais ser alterado no Sankhya.", skipped: [] };
        case "erp_submission_disabled":
          return { title, message: "O envio ao Sankhya está desativado no momento.", skipped: [] };
      }
    }
    if (error.status === 404) return { title, message: "Este orçamento não está mais disponível.", skipped: [] };
    if (error.status === 403) return { title, message: "Seu perfil não tem permissão para esta operação.", skipped: [] };
  }
  return { title, message: "Tente novamente em instantes.", skipped: [] };
}

/** User-facing text for a failed "Duplicar como pedido" (409 reasons of D-B, dataset change, network, session). */
export function describeDuplicateFailure(error: unknown): DuplicateFailure {
  const title = "Não foi possível duplicar como pedido";
  if (error instanceof ApiRequestError) {
    if (error.isNetwork) return { title, message: "Sem conexão com o servidor. Conecte-se e tente novamente.", skipped: [] };
    if (error.status === 409) {
      switch (error.reason ?? error.code) {
        case "not_a_quotation":
          return { title, message: "Este pedido não é um orçamento.", skipped: [] };
        case "source_cancelled":
          return { title, message: "O orçamento foi cancelado e não pode ser duplicado.", skipped: [] };
        case "order_top_not_configured":
          return { title, message: "A operação de pedido ainda não foi configurada nesta instalação. Fale com o administrador.", skipped: [] };
        case "no_usable_lines":
          return { title, message: "Nenhum item do orçamento pode ser pedido agora.", skipped: describeSkippedLines(error.skippedLines) };
        case "dataset_mismatch":
          return { title, message: "Os dados do servidor mudaram. Atualize o aplicativo e tente novamente.", skipped: [] };
      }
    }
    if (error.status === 404) return { title, message: "Este orçamento não está mais disponível.", skipped: [] };
    if (error.status === 403) return { title, message: "Seu perfil não tem permissão para esta operação.", skipped: [] };
  }
  return { title, message: "Tente novamente em instantes.", skipped: [] };
}
