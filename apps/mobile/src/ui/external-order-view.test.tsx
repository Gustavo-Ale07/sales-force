import { screen, waitFor } from "@testing-library/react-native";
import type { OrderDetail } from "@salesforce/contracts";
import { draftRecord, fakeLocalOrders, fakeOrders, orderDetail, orderItem } from "../test-doubles";
import { OrderReadonlyScreen } from "./order-readonly-screen";
import { SaleDetailScreen } from "./sale-detail-screen";
import { renderWithModal } from "./test-modal-wrapper";

const noop = () => undefined;

/** An order born in the ERP, as the server returns it (production order 27081 shape). */
function externalOrder(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return orderDetail({
    id: "r-ext",
    status: "sent",
    external: true,
    erpNumber: 27081,
    topCode: 1001,
    topName: "PEDIDO DE VENDA",
    freightType: "CIF",
    notes: "Entregar pela manhã",
    negotiationTypeCode: 5,
    estimatedTotal: "50.00",
    totals: { estimatedTotal: "50.00", lineCount: 1, unpricedLineCount: 0, isPartial: false },
    items: [{ ...orderItem({ productDescription: "Cabo flexível", quantity: "1", unit: "RL", unitListPrice: "40.0000", discountPercent: "0", estimatedLineTotal: "40.00" }), erpIpiAmount: "4.00" }],
    erpDocument: { total: "47.30", ipiAmount: "4.00", freightAmount: "3.30", carrierName: "Transportadora Alfa" },
    ...overrides,
  });
}

function renderReadonly(order: OrderDetail) {
  return renderWithModal(<OrderReadonlyScreen orderId="r-ext" orders={fakeOrders({ get: async () => order })} sellerName="Ana" backLabel="Gestão" onBack={noop} onUnauthenticated={noop} />);
}

describe("External order (born in the ERP) read-only screen", () => {
  it("shows the ERP's data and the ERP's total, not the sum of the lines", async () => {
    await renderReadonly(externalOrder());
    expect(await screen.findByTestId("external-order")).toBeTruthy();
    expect(screen.getByText(/Quantidade: 1 RL/)).toBeTruthy();
    expect(screen.getByText(/Preço unitário: R\$\s40,00/)).toBeTruthy();
    expect(screen.getByText(/IPI: R\$\s4,00/)).toBeTruthy();
    expect(screen.getByText("Frete: CIF")).toBeTruthy();
    expect(screen.getByText(/Valor do frete: R\$\s3,30/)).toBeTruthy();
    expect(screen.getByText("Transportadora: Transportadora Alfa")).toBeTruthy();
    expect(screen.getByText("Observações: Entregar pela manhã")).toBeTruthy();
    // ERP total (47,30) differs from the line sum (40,00): the ERP's wins.
    expect(screen.getByText(/^R\$\s47,30$/)).toBeTruthy();
    expect(screen.queryByText(/Sem preço/)).toBeNull();
  });

  it("shows a dash for every datum that did not come, never an estimate", async () => {
    await renderReadonly(
      externalOrder({
        freightType: null,
        notes: null,
        negotiationTypeCode: null,
        items: [{ ...orderItem({ unitListPrice: null, estimatedLineTotal: null, priceState: "none" }), erpIpiAmount: null }],
        erpDocument: { total: "47.30", ipiAmount: null, freightAmount: null, carrierName: null },
      }),
    );
    await screen.findByTestId("external-order");
    expect(screen.getByText("Frete: —")).toBeTruthy();
    expect(screen.getByText("Valor do frete: —")).toBeTruthy();
    expect(screen.getByText("Transportadora: —")).toBeTruthy();
    expect(screen.getByText("Pagamento: —")).toBeTruthy();
    expect(screen.getByText("Observações: —")).toBeTruthy();
    expect(screen.getByText("Preço unitário: —")).toBeTruthy();
    expect(screen.getByText("IPI: —")).toBeTruthy();
    expect(screen.getByText("Total: —")).toBeTruthy();
    expect(screen.queryByText(/Sem preço/)).toBeNull();
  });

  it("without the ERP document shows the stored total", async () => {
    await renderReadonly(externalOrder({ erpDocument: undefined }));
    await screen.findByTestId("external-order");
    expect(screen.getByText(/^R\$\s50,00$/)).toBeTruthy();
  });

  it("has no input and no action", async () => {
    await renderReadonly(externalOrder());
    await screen.findByTestId("external-order");
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryByPlaceholderText(/./)).toBeNull();
    expect(screen.queryByText(/Selecione/)).toBeNull();
    expect(screen.queryByLabelText("Editar")).toBeNull();
  });

  it("the sale detail of an external order shows this screen and never offers the editor", async () => {
    const draft = draftRecord({ localId: "x", status: "synced", remoteId: "r-ext", remoteVersion: 1, sendState: "submitted", sendCode: "sent", erpNumber: 27081 });
    const edits: string[] = [];
    const continues: string[] = [];
    await renderWithModal(
      <SaleDetailScreen
        localId="x"
        localOrders={fakeLocalOrders([draft], { open: async () => ({ draft, lines: [] }) })}
        connectivity="online"
        orders={fakeOrders({ get: async () => externalOrder({ canEdit: true }) })}
        onBack={noop}
        onChanged={noop}
        onContinue={(id) => continues.push(id)}
        onDuplicate={noop}
        onEdit={(id) => edits.push(id)}
        onSyncNow={noop}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("external-order")).toBeTruthy());
    expect(screen.getByText(/^R\$\s47,30$/)).toBeTruthy();
    expect(screen.queryByText("Editar")).toBeNull();
    expect(screen.queryByLabelText("Editar")).toBeNull();
    expect(screen.queryByText(/Continuar/)).toBeNull();
    expect(screen.queryByText(/Excluir/)).toBeNull();
    expect(edits).toEqual([]);
    expect(continues).toEqual([]);
  });

  describe("with the flag the device holds (owner 2026-12-09)", () => {
    const heldLine = { key: "k", productCode: 1, description: "Cabo flexível", unit: "RL", quantityText: "2", discountText: "", price: { state: "priced" as const, unitPrice: "40.0000", tableCode: 1, versionId: 1 } };
    const heldDraft = () => draftRecord({ localId: "x", status: "synced", remoteId: "r-ext", remoteVersion: 1, sendState: "submitted", sendCode: "sent", erpNumber: 27081, external: true, estimatedTotal: "47.30", freightType: "CIF", notes: null });
    function renderHeld(connectivity: "online" | "offline", get: () => Promise<OrderDetail>) {
      const draft = heldDraft();
      return renderWithModal(
        <SaleDetailScreen localId="x" localOrders={fakeLocalOrders([draft], { open: async () => ({ draft, lines: [heldLine] }) })} connectivity={connectivity} orders={fakeOrders({ get })} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onEdit={noop} onSyncNow={noop} />,
      );
    }

    it("offline, before any server read: opens the read-only view with what the device holds, dashes for the rest, the stored total, no actions", async () => {
      const get = jest.fn(async () => externalOrder());
      await renderHeld("offline", get);
      expect(await screen.findByTestId("external-order")).toBeTruthy();
      expect(get).not.toHaveBeenCalled();
      expect(screen.getByText("Frete: CIF")).toBeTruthy();
      expect(screen.getByText("Valor do frete: —")).toBeTruthy();
      expect(screen.getByText("Transportadora: —")).toBeTruthy();
      expect(screen.getByText("Observações: —")).toBeTruthy();
      expect(screen.getByText("IPI: —")).toBeTruthy();
      expect(screen.getByText("Total: —")).toBeTruthy();
      expect(screen.getByText(/Preço unitário: R\$\s40,00/)).toBeTruthy();
      expect(screen.getByText(/^R\$\s47,30$/)).toBeTruthy();
      expect(screen.queryByText("Editar")).toBeNull();
      expect(screen.queryByText(/Continuar/)).toBeNull();
      expect(screen.queryByText(/Excluir/)).toBeNull();
    });

    it("online, while the first server read is in flight: never flashes the normal view", async () => {
      let release: (order: OrderDetail) => void = () => undefined;
      const get = () => new Promise<OrderDetail>((resolve) => (release = resolve));
      await renderHeld("online", get);
      expect(await screen.findByTestId("external-order")).toBeTruthy();
      expect(screen.queryByText("Editar")).toBeNull();
      release(externalOrder());
      await waitFor(() => expect(screen.getByText(/^R\$\s47,30$/)).toBeTruthy());
    });

    it("a server read that says the order is not external wins over the stored flag", async () => {
      await renderHeld("online", async () => orderDetail({ id: "r-ext", status: "sent", external: false }));
      await waitFor(() => expect(screen.queryByTestId("external-order")).toBeNull());
    });
  });
});
