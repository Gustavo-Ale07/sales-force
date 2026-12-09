import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import type { DraftRecord } from "@salesforce/mobile-db";
import { draftRecord, fakeLocalOrders, fakeOrders } from "../test-doubles";
import { SaleDetailScreen } from "./sale-detail-screen";
import { renderWithModal } from "./test-modal-wrapper";

const line = { key: "k", productCode: 1, description: "Cabo", unit: "RL", quantityText: "2", discountText: "", price: { state: "priced" as const, unitPrice: "10", tableCode: 1, versionId: 1 } };

function show(draft: DraftRecord, options: { connectivity?: "online" | "offline"; remove?: jest.Mock } = {}) {
  const localOrders = fakeLocalOrders([draft], { open: async () => ({ draft, lines: [line] }) });
  const purge = jest.spyOn(localOrders, "purgeAfterServerDelete");
  const discard = jest.spyOn(localOrders, "discard");
  const onBack = jest.fn();
  const remove = options.remove ?? jest.fn(async () => undefined);
  const orders = { ...fakeOrders(), remove };
  return renderWithModal(
    <SaleDetailScreen
      localId={draft.localId}
      localOrders={localOrders}
      connectivity={options.connectivity ?? "online"}
      orders={orders}
      onBack={onBack}
      onChanged={() => undefined}
      onContinue={() => undefined}
      onDuplicate={() => undefined}
      onSyncNow={() => undefined}
    />,
  ).then(() => ({ purge, discard, onBack, remove }));
}

describe("a draft saved on the device can always be deleted", () => {
  it("never sent to the server: deleted locally, online or offline, no server call", async () => {
    for (const connectivity of ["online", "offline"] as const) {
      const { discard, remove } = await show(draftRecord({ localId: "l1", status: "local_only", remoteId: null }), { connectivity });
      await fireEvent.press(await screen.findByRole("button", { name: "Excluir pedido" }));
      await fireEvent.press(within(await screen.findByTestId("app-modal")).getByRole("button", { name: "Excluir" }));
      await waitFor(() => expect(discard).toHaveBeenCalledWith("l1"));
      expect(remove).not.toHaveBeenCalled();
    }
  });

  it("already sent to the server as a plain draft (Salvar e sair while online): the server deletes it, then the local copy goes", async () => {
    const { purge, discard, remove, onBack } = await show(draftRecord({ localId: "h1", status: "synced", remoteId: "srv-1", sendState: null, erpNumber: null }));
    await fireEvent.press(await screen.findByRole("button", { name: "Excluir pedido" }));
    await fireEvent.press(within(await screen.findByTestId("app-modal")).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(purge).toHaveBeenCalledWith("h1"));
    expect(remove).toHaveBeenCalledWith("srv-1");
    expect(discard).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalled();
  });

  it("already on the server and offline: asks for a connection and deletes nothing", async () => {
    const { purge, remove } = await show(draftRecord({ localId: "h2", status: "synced", remoteId: "srv-2", sendState: null, erpNumber: null }), { connectivity: "offline" });
    await fireEvent.press(await screen.findByRole("button", { name: "Excluir pedido" }));
    expect(await screen.findByText("Sem conexão")).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });

  it("the server refuses (order already in Sankhya): the local copy stays", async () => {
    const remove = jest.fn(async () => {
      throw Object.assign(new Error("conflict"), { status: 409 });
    });
    const { purge } = await show(draftRecord({ localId: "h3", status: "synced", remoteId: "srv-3", sendState: null, erpNumber: null }), { remove });
    await fireEvent.press(await screen.findByRole("button", { name: "Excluir pedido" }));
    await fireEvent.press(within(await screen.findByTestId("app-modal")).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(purge).not.toHaveBeenCalled();
  });
});
