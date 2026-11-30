import { ApiRequestError } from "./api";
import { describeConvertFailure, describeDuplicateFailure, describeSkippedLines, isQuotationTop, newDocumentTop, sellableNegotiationTypes, topLabel, topOptions } from "./order-header";

const tops = { defaultTopCode: 1001, quotationTopCode: 1000, eligibleTopCodes: [1000, 1001, 1002] };

describe("sellableNegotiationTypes", () => {
  it("hides the types flagged sellable: false and keeps unflagged ones", () => {
    const result = sellableNegotiationTypes([
      { code: 1, label: "À vista", sellable: true },
      { code: 2, label: "Antigo", sellable: false },
      { code: 3, label: "30 dias" },
    ]);
    expect(result.map((t) => t.code)).toEqual([1, 3]);
  });
});

describe("operation options", () => {
  const named = {
    ...tops,
    newDocumentTopCode: 1000,
    options: [
      { code: 1001, name: "PEDIDO DE VENDA", isQuote: false },
      { code: 1000, name: "ORÇAMENTO DE VENDA", isQuote: true },
    ],
  };

  it("names the operation from the stored options, never the code", () => {
    expect(topLabel(1001, named)).toBe("PEDIDO DE VENDA");
    expect(topLabel(1000, named)).toBe("ORÇAMENTO DE VENDA");
    expect(topLabel(1002, named)).toBe("Tipo de operação");
    expect(topLabel(1001, tops)).toBe("Tipo de operação");
    expect(topLabel(1001, null)).toBe("Tipo de operação");
  });

  it("prefers the name the server sent with the order", () => {
    expect(topLabel(1001, named, "PEDIDO DE VENDA - ZFM")).toBe("PEDIDO DE VENDA - ZFM");
  });

  it("lists every enabled operation by name, and nothing for a configuration saved before names existed", () => {
    expect(topOptions(named)).toEqual([{ code: 1001, label: "PEDIDO DE VENDA" }, { code: 1000, label: "ORÇAMENTO DE VENDA" }]);
    expect(topOptions(tops)).toEqual([]);
  });

  it("starts a new sale on the quotation the server pre-selects, else the default operation", () => {
    expect(newDocumentTop(named)).toBe(1000);
    expect(newDocumentTop(tops)).toBe(1001);
  });

  it("recognizes the quotation TOP, never when it is not configured", () => {
    expect(isQuotationTop(1000, tops)).toBe(true);
    expect(isQuotationTop(1001, tops)).toBe(false);
    expect(isQuotationTop(null, tops)).toBe(false);
    expect(isQuotationTop(1000, { ...tops, quotationTopCode: null })).toBe(false);
  });
});

describe("describeDuplicateFailure", () => {
  const conflict = (reason: string, skippedLines: { lineNo: number; productCode: number; reason: string }[] = []) =>
    new ApiRequestError({ status: 409, code: "conflict", message: "x", reason, skippedLines });

  it.each([
    ["not_a_quotation", /não é um orçamento/],
    ["source_cancelled", /cancelado/],
    ["order_top_not_configured", /não foi configurada/],
    ["no_usable_lines", /Nenhum item/],
  ])("explains the 409 reason %s", (reason, pattern) => {
    expect(describeDuplicateFailure(conflict(reason)).message).toMatch(pattern);
  });

  it("lists the skipped lines of no_usable_lines", () => {
    const failure = describeDuplicateFailure(conflict("no_usable_lines", [{ lineNo: 1, productCode: 12, reason: "no_price" }]));
    expect(failure.skipped).toEqual(["Produto 12 (sem preço)"]);
  });

  it("explains network and unknown failures without technical text", () => {
    expect(describeDuplicateFailure(new ApiRequestError({ status: 0, message: "x" })).message).toMatch(/Sem conexão/);
    expect(describeDuplicateFailure(new Error("boom")).message).toBe("Tente novamente em instantes.");
  });

  it("never says ERP", () => {
    for (const reason of ["not_a_quotation", "source_cancelled", "order_top_not_configured", "no_usable_lines", "dataset_mismatch"]) {
      expect(JSON.stringify(describeDuplicateFailure(conflict(reason)))).not.toMatch(/ERP/);
    }
  });
});

describe("describeConvertFailure", () => {
  const api = (status: number, reason?: string) => new ApiRequestError({ status, code: "x", message: "x", ...(reason === undefined ? {} : { reason }) });

  it.each([
    [409, "not_a_quotation", /já é um pedido/],
    [409, "version_conflict", /alterado em outro lugar/],
    [409, "dataset_mismatch", /Atualize o aplicativo/],
    [409, "delivery_in_progress", /em andamento/],
    [409, "not_editable_in_erp", /não pode mais ser alterado/],
    [409, "erp_submission_disabled", /desativado/],
    [400, "validation_failed", /não pode ser usada/],
    [404, undefined, /não está mais disponível/],
  ])("explains %s %s", (status, reason, pattern) => {
    expect(describeConvertFailure(api(status, reason)).message).toMatch(pattern);
  });

  it("explains network failures and never says TOP or ERP", () => {
    expect(describeConvertFailure(new ApiRequestError({ status: 0, message: "x" })).message).toMatch(/Sem conexão/);
    for (const reason of ["not_a_quotation", "erp_submission_disabled", "not_editable_in_erp"]) expect(JSON.stringify(describeConvertFailure(api(409, reason)))).not.toMatch(/TOP|ERP/);
  });
});

describe("describeSkippedLines", () => {
  it("names the reason in Portuguese and falls back for an unknown one", () => {
    expect(describeSkippedLines([{ productCode: 3, reason: "product_not_sellable" }, { productCode: 4, reason: "novo" }])).toEqual([
      "Produto 3 (produto indisponível para venda)",
      "Produto 4 (não pôde ser copiado)",
    ]);
  });
});
