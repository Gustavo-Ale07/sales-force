import type { OrderDetail } from "@salesforce/contracts";
import { orderDetail, orderItem } from "../test-doubles";
import { detailDocumentOf, sendOrderPdf, sentSealOf } from "./order-send-pdf";

const order = (overrides: Partial<OrderDetail> = {}): OrderDetail => ({ ...orderDetail({ items: [orderItem({})] }), ...overrides });

describe("Enviar para o cliente on an order already made", () => {
  it("seals with the number and the current situation", () => {
    expect(sentSealOf(123, false, "Faturado")).toBe("Pedido nº 123 · Faturado");
    expect(sentSealOf(7, true, "Enviado ao Sankhya")).toBe("Orçamento nº 7 · Enviado ao Sankhya");
    expect(sentSealOf(null, false, "Aguardando envio")).toBe("Aguardando envio");
  });

  it("is 'Não confirmado' only while the order is being assembled", () => {
    expect(detailDocumentOf(order({ status: "draft", erpNumber: null })).statusLabel).toBe("Não confirmado");
    expect(detailDocumentOf(order({ status: "awaiting_approval", erpNumber: null })).statusLabel).toBe("Não confirmado");
    expect(detailDocumentOf(order({ status: "sent", erpNumber: 555 })).statusLabel).toBe("Pedido nº 555 · Enviado ao Sankhya");
  });

  it("reads the server each time and shares the PDF with that seal", async () => {
    const sharePdf = jest.fn(async (_html: string, _fileName: string) => undefined);
    const read = jest.fn(async () => order({ status: "sent", erpNumber: 555 }));
    const input = { port: { sharePdf }, read, remoteId: "r-1" };
    await expect(sendOrderPdf(input)).resolves.toEqual({ ok: true });
    await sendOrderPdf(input);
    expect(read).toHaveBeenCalledTimes(2);
    expect(sharePdf.mock.calls[0]![0]).toContain("Pedido nº 555 · Enviado ao Sankhya");
    expect(sharePdf.mock.calls[0]![1]).toBe("pedido-555");
  });

  it("without the server and without a local copy says it needs internet", async () => {
    const sharePdf = jest.fn();
    await expect(sendOrderPdf({ port: { sharePdf }, remoteId: "r-1" })).resolves.toEqual({ ok: false, reason: "offline" });
    expect(sharePdf).not.toHaveBeenCalled();
  });
});
