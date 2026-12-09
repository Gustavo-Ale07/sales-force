import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { CustomerRepository } from "../data/ports";
import { lineFromProduct } from "../data/order-draft";
import { customer, draftRecord, fakeLocalOrders, fakeOrders, fakeProducts, pageOf, product } from "../test-doubles";
import { NewOrderScreen } from "./new-order-screen";
import { withModal } from "../test-render";

const priced = { state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 } as const;

async function open(draft: ReturnType<typeof draftRecord>, options: { connectivity?: "online" | "offline"; remove?: jest.Mock } = {}) {
  const line = lineFromProduct(product(4158, { description: "Produto 4158", listPrice: priced }), "k1");
  const localOrders = fakeLocalOrders([draft], { open: async () => ({ draft, lines: [line] }) });
  const discard = jest.spyOn(localOrders, "discard");
  const purge = jest.spyOn(localOrders, "purgeAfterServerDelete");
  const onExit = jest.fn();
  const remove = options.remove ?? jest.fn(async () => undefined);
  const customers: CustomerRepository = { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) };
  await render(
    withModal(
      <NewOrderScreen
        repositories={{ customers, products: fakeProducts(), orders: { ...fakeOrders(), remove } }}
        localOrders={localOrders}
        resumeLocalId={draft.localId}
        connectivity={options.connectivity ?? "online"}
        onExit={onExit}
        onUnauthenticated={jest.fn()}
      />,
    ),
  );
  await waitFor(() => expect(screen.getByLabelText("Etapa 4 de 4: Resumo")).toBeTruthy());
  return { discard, purge, onExit, remove };
}

async function confirmExclusion() {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: "Excluir pedido" }));
  });
  await act(async () => {
    fireEvent.press(await screen.findByRole("button", { name: "Excluir" }));
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  });
}

describe("Excluir inside an open saved draft", () => {
  it.each([["online"], ["offline"]] as const)("a draft that never reached the server is deleted locally and the screen closes (%s)", async (connectivity) => {
    {
      const { discard, onExit, remove } = await open(draftRecord({ localId: "d1", customerCode: 10, customerName: "Padaria Central", itemCount: 1, status: "local_only", remoteId: null }), { connectivity });
      await confirmExclusion();
      await waitFor(() => expect(discard).toHaveBeenCalledWith("d1"));
      expect(onExit).toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    }
  });

  it("a draft already saved on the server is deleted there first, then here", async () => {
    const { purge, onExit, remove } = await open(draftRecord({ localId: "d2", customerCode: 10, customerName: "Padaria Central", itemCount: 1, status: "synced", remoteId: "srv-9", sendState: null, erpNumber: null }));
    await confirmExclusion();
    await waitFor(() => expect(purge).toHaveBeenCalledWith("d2"));
    expect(remove).toHaveBeenCalledWith("srv-9");
    expect(onExit).toHaveBeenCalled();
  });

  it("an order already in Sankhya has no Excluir", async () => {
    await open(draftRecord({ localId: "d3", customerCode: 10, customerName: "Padaria Central", itemCount: 1, status: "synced", remoteId: "srv-3", sendState: "submitted", erpNumber: 123 }));
    expect(screen.queryByRole("button", { name: "Excluir pedido" })).toBeNull();
  });
});
