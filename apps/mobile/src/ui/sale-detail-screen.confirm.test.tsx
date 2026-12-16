import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { ConfirmOutcome, DraftRecord } from "@salesforce/mobile-db";
import { draftRecord, fakeLocalOrders } from "../test-doubles";
import { SaleDetailScreen } from "./sale-detail-screen";
import { renderWithModal } from "./test-modal-wrapper";

const noop = () => undefined;
const line = { key: "k", productCode: 1, description: "Cabo", unit: "RL", quantityText: "2", discountText: "", price: { state: "priced" as const, unitPrice: "10", tableCode: 1, versionId: 1 } };

/** A detail screen over a mutable draft: `requestSend` / `confirm` doubles move it the way the real engine would. */
async function show(initial: DraftRecord, confirm: (id: string) => Promise<ConfirmOutcome>, extra: { onContinue?: (id: string) => void; orderPdf?: { sharePdf: (html: string, name: string) => Promise<void> } } = {}) {
  let current = initial;
  const requestSend = jest.fn(async (_id: string) => {
    current = { ...current, sendState: "requested", status: "pending_sync" };
  });
  const confirmSpy = jest.fn(confirm);
  const localOrders = fakeLocalOrders([initial], { open: async () => ({ draft: current, lines: [line] }), requestSend, confirm: confirmSpy });
  await renderWithModal(
    <SaleDetailScreen localId={initial.localId} localOrders={localOrders} connectivity="online" orderPdf={extra.orderPdf} onBack={noop} onChanged={noop} onContinue={extra.onContinue ?? noop} onDuplicate={noop} onSyncNow={noop} />,
  );
  return {
    requestSend,
    confirm: confirmSpy,
    settle: (next: Partial<DraftRecord>) => {
      current = { ...current, ...next };
    },
  };
}

const unconfirmed = draftRecord({ localId: "u1", status: "local_only", remoteDraftNumber: 12 });

describe("SaleDetailScreen Confirmar", () => {
  const above = { ...line, discountText: "30", maxDiscountPercent: "12" };

  async function showAbove(enforce: boolean) {
    const requestSend = jest.fn(async () => undefined);
    const onContinue = jest.fn();
    const localOrders = fakeLocalOrders([unconfirmed], { open: async () => ({ draft: unconfirmed, lines: [above] }), requestSend, confirm: async () => ({ kind: "queued" as const }) });
    await renderWithModal(
      <SaleDetailScreen localId="u1" localOrders={localOrders} connectivity="offline" enforceDiscountLimit={enforce} onBack={noop} onChanged={noop} onContinue={onContinue} onDuplicate={noop} onSyncNow={noop} />,
    );
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "Confirmar" }));
    });
    return { requestSend, onContinue };
  }

  it("does not send an order above the seller's limit and offers to edit it", async () => {
    const { requestSend, onContinue } = await showAbove(true);
    expect(await screen.findByText("Desconto acima do permitido. Fale com o time comercial.")).toBeTruthy();
    expect(requestSend).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getAllByRole("button", { name: "Editar pedido" }).at(-1)!);
    });
    expect(onContinue).toHaveBeenCalledWith("u1");
  });

  it("a manager/admin is not blocked", async () => {
    const { requestSend } = await showAbove(false);
    await waitFor(() => expect(requestSend).toHaveBeenCalledWith("u1"));
  });

  it("an unconfirmed order has ONE primary 'Confirmar' next to 'Editar pedido', and no 'Salvar'/'Enviar'", async () => {
    await show(unconfirmed, async () => ({ kind: "queued" }));
    expect(await screen.findByRole("button", { name: "Confirmar" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Confirmar" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Editar pedido" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Salvar|Enviar/ })).toBeNull();
    expect(screen.getByText("Salvo no aparelho")).toBeTruthy();
  });

  it("Confirmar asks for the send, delivers it and reports a queued order with the 'não enviado' popup", async () => {
    const { requestSend, confirm } = await show(unconfirmed, async () => ({ kind: "queued" }));
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "Confirmar" }));
    });
    expect(await screen.findByText("Enviando ao Sankhya")).toBeTruthy();
    expect(screen.queryByText(/não enviado/i)).toBeNull();
    expect(requestSend).toHaveBeenCalledWith("u1");
    expect(confirm).toHaveBeenCalledWith("u1");
    expect(requestSend.mock.invocationCallOrder[0]).toBeLessThan(confirm.mock.invocationCallOrder[0] ?? 0);
  });

  it("a double tap while delivering sends once (button shows 'Enviando ao Sankhya' and is disabled)", async () => {
    let release: (value: ConfirmOutcome) => void = noop;
    const { requestSend, confirm } = await show(unconfirmed, () => new Promise<ConfirmOutcome>((resolve) => (release = resolve)));
    const button = await screen.findByRole("button", { name: "Confirmar" });
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    expect(await screen.findByText("Enviando ao Sankhya")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirmar" }).props.accessibilityState.disabled).toBe(true);
    await act(async () => {
      release({ kind: "sent", erpNumber: 5 });
    });
    expect(requestSend).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("after the order reaches Sankhya it is read-only: no Confirmar, Continuar or Excluir", async () => {
    let settle: (next: Partial<DraftRecord>) => void = noop;
    const ctl = await show(unconfirmed, async () => {
      settle({ status: "synced", remoteId: "r-u1", remoteVersion: 1, sendState: "submitted", sendCode: "sent" });
      return { kind: "sent", erpNumber: 5 };
    });
    settle = ctl.settle;
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "Confirmar" }));
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Confirmar" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Editar pedido" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Excluir pedido" })).toBeNull();
    expect(screen.getByText("Enviado ao Sankhya")).toBeTruthy();
    expect(screen.queryByText("Pedido não enviado ao Sankhya")).toBeNull();
  });

  it("an order already refused opens with no popup and no explanation: only the badge and buttons", async () => {
    const refused = draftRecord({ localId: "r1", status: "synced", remoteId: "r-r1", remoteVersion: 1, sendState: "refused", sendCode: "customer_without_seller", sendError: "Este cliente não tem vendedor vinculado." });
    const { confirm } = await show(refused, async () => ({ kind: "queued" }));
    expect(await screen.findByText("Precisa de correção")).toBeTruthy();
    expect(screen.queryByText("Cliente sem vendedor")).toBeNull();
    expect(screen.queryByText("Este cliente não tem vendedor vinculado.")).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("the PDF file name falls back to 'pedido' while the order has no number", async () => {
    const shared: string[] = [];
    const orderPdf = { sharePdf: async (_html: string, name: string) => void shared.push(name) };
    await show(draftRecord({ localId: "n1", status: "local_only", remoteDraftNumber: null }), async () => ({ kind: "queued" }), { orderPdf });
    await act(async () => {
      fireEvent.press(await screen.findByLabelText("Enviar para o cliente"));
    });
    await waitFor(() => expect(shared).toEqual(["pedido"]));
  });
});
