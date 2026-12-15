import type { EditorLine } from "../data/order-draft";
import { shareUnconfirmedOrderPdf, unconfirmedOrderDocumentOf, UNCONFIRMED_PDF_LABEL, type OrderPdfPort, type UnconfirmedOrderInput } from "./order-pdf";

const line = (): EditorLine => ({
  key: "k1",
  productCode: 2001,
  description: "Copo 200 ml",
  unit: "UN",
  quantityText: "2",
  discountText: "",
  price: { state: "priced", unitPrice: "10", tableCode: 5, versionId: 9 },
});

const input: UnconfirmedOrderInput = { customerCode: 10, customerName: "Padaria Central", negotiationTypeCode: null, carrierCode: null, freightType: null, notes: null };

describe("PDF of the order being assembled (Enviar para o cliente)", () => {
  it("carries the seal 'Não confirmado' and no Sankhya number", () => {
    const model = unconfirmedOrderDocumentOf(input, [line()]);
    expect(model.statusLabel).toBe(UNCONFIRMED_PDF_LABEL);
    expect(model.statusLabel).toBe("Não confirmado");
    expect(model.erpNumber).toBeNull();
    expect(model.items).toHaveLength(1);
  });

  it("renders on the device and hands the HTML with the seal to the share sheet", async () => {
    const sharePdf = jest.fn(async (_html: string, _name: string) => undefined);
    const port: OrderPdfPort = { sharePdf };
    const result = await shareUnconfirmedOrderPdf(port, input, [line()]);
    expect(result).toEqual({ ok: true });
    expect(sharePdf).toHaveBeenCalledTimes(1);
    expect(sharePdf.mock.calls[0]?.[0]).toContain("Não confirmado");
  });

  it("does nothing for an empty cart and reports a failed share", async () => {
    const sharePdf = jest.fn(async () => undefined);
    expect(await shareUnconfirmedOrderPdf({ sharePdf }, input, [])).toEqual({ ok: false, reason: "empty" });
    expect(sharePdf).not.toHaveBeenCalled();
    const failing: OrderPdfPort = { sharePdf: async () => Promise.reject(new Error("x")) };
    expect(await shareUnconfirmedOrderPdf(failing, input, [line()])).toEqual({ ok: false, reason: "failed" });
  });
});
