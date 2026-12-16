import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { LocalOrdersPort } from "../offline/local-orders";
import { ApiRequestError } from "../data/api";
import { draftRecord, fakeLocalOrders, fakeOrders, orderDetail, orderEntryConfiguration } from "../test-doubles";
import { SaleDetailScreen } from "./sale-detail-screen";
import { renderWithModal } from "./test-modal-wrapper";

const noop = () => undefined;

function renderDetail(localOrders: LocalOrdersPort) {
  return renderWithModal(<SaleDetailScreen localId="x" localOrders={localOrders} connectivity="online" onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
}

describe("SaleDetailScreen loading", () => {
  it("shows a spinner with a label while the sale is being read, not a blank view", async () => {
    await renderDetail(fakeLocalOrders([], { open: () => new Promise(() => undefined) }));
    expect(screen.getByText("Carregando venda...")).toBeTruthy();
    expect(screen.getByLabelText("Carregando venda")).toBeTruthy();
  });

  it("replaces the loading state with the not-found message when the sale is gone", async () => {
    await renderDetail(fakeLocalOrders([], { open: async () => null }));
    expect(await screen.findByText("Esta venda não está mais neste aparelho.")).toBeTruthy();
    expect(screen.queryByText("Carregando venda...")).toBeNull();
  });
});

describe("SaleDetailScreen discount approval (M-14)", () => {
  const sent = draftRecord({ localId: "x", status: "synced", remoteId: "r-x", remoteVersion: 2, remoteDraftNumber: 9, sendState: "submitted", sendCode: "sent" });
  const rejected = orderDetail({
    id: "r-x",
    status: "approval_rejected",
    approval: { requestedLevel: "manager", requestedAt: "2026-10-01T10:00:00.000Z", decision: "rejected", decidedAt: "2026-10-01T11:00:00.000Z", decidedByName: "Marina Gerente", comment: "Desconto alto demais" },
  });

  it("shows the approver's decision and comment, read-only, for an order the server holds", async () => {
    const orders = fakeOrders({ get: async () => rejected });
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })} connectivity="online" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    expect(await screen.findByText("Desconto reprovado")).toBeTruthy();
    expect(screen.getByText("Decidido por Marina Gerente.")).toBeTruthy();
    expect(screen.getByText("Comentário: Desconto alto demais")).toBeTruthy();
    expect(screen.queryByLabelText("Aprovar")).toBeNull();
    expect(screen.queryByLabelText("Reprovar")).toBeNull();
  });

  it("does not read the server while offline and tolerates a failed read", async () => {
    let calls = 0;
    const orders = fakeOrders({ get: async () => { calls += 1; throw new Error("down"); } });
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })} connectivity="offline" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    expect(await screen.findByText("Enviado ao Sankhya")).toBeTruthy();
    expect(calls).toBe(0);
    expect(screen.queryByText("Desconto reprovado")).toBeNull();
  });
});

describe("SaleDetailScreen Enviar para o cliente", () => {
  const line = { key: "k", productCode: 1, description: "Cabo", unit: "RL", quantityText: "2,5", discountText: "", price: { state: "priced" as const, unitPrice: "10", tableCode: 1, versionId: 1 } };
  const draft = draftRecord({ localId: "x", status: "pending_sync", remoteDraftNumber: 3 });
  const open = () => fakeLocalOrders([draft], { open: async () => ({ draft, lines: [line] }) });

  it("shares the PDF built from local data, works while offline", async () => {
    const shared: string[] = [];
    const orderPdf = { sharePdf: async (html: string, name: string) => void shared.push(`${name}|${!html.includes("Force nº")}`) };
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={open()} connectivity="offline" orderPdf={orderPdf} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    await fireEvent.press(await screen.findByLabelText("Enviar para o cliente"));
    await waitFor(() => expect(shared).toEqual(["pedido|true"]));
  });

  it("explains a failure in plain words", async () => {
    const orderPdf = { sharePdf: async () => { throw new Error("x"); } };
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={open()} connectivity="online" orderPdf={orderPdf} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    await fireEvent.press(await screen.findByLabelText("Enviar para o cliente"));
    expect(await screen.findByText("PDF não gerado")).toBeTruthy();
    expect(screen.getByText(/Tente de novo/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("has no button when the PDF port is absent", async () => {
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={open()} connectivity="online" onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    await screen.findByText("Itens (1)");
    expect(screen.queryByLabelText("Enviar para o cliente")).toBeNull();
  });
});

describe("SaleDetailScreen in erp discount mode (D-L)", () => {
  it("hides the approval card when the installation releases discounts in Sankhya", async () => {
    const sent = draftRecord({ localId: "x", status: "synced", remoteId: "r-x", remoteVersion: 2, remoteDraftNumber: 9, sendState: "submitted", sendCode: "sent" });
    const awaiting = orderDetail({ id: "r-x", status: "awaiting_approval", approval: null });
    const base = orderEntryConfiguration();
    let reads = 0;
    const orders = fakeOrders({
      get: async () => { reads += 1; return awaiting; },
      getEntryConfiguration: async () => orderEntryConfiguration({ sales: { ...base.sales, discountAuthorityMode: "erp" } }),
    });
    await renderWithModal(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })} connectivity="online" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    expect(await screen.findByText("Enviado ao Sankhya")).toBeTruthy();
    await waitFor(() => expect(reads).toBe(1));
    expect(screen.queryByText("Aguardando aprovação do desconto")).toBeNull();
  });
});

describe("SaleDetailScreen Editar (EDIT-1)", () => {
  const sent = draftRecord({ localId: "x", status: "synced", remoteId: "r-x", remoteVersion: 2, remoteDraftNumber: 9, sendState: "submitted", sendCode: "sent" });
  const show = (canEdit: boolean | undefined, onEdit = jest.fn(), connectivity: "online" | "offline" = "online") =>
    renderWithModal(
      <SaleDetailScreen
        localId="x"
        localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })}
        connectivity={connectivity}
        orders={fakeOrders({ get: async () => orderDetail({ id: "r-x", ...(canEdit === undefined ? {} : { canEdit }) }) })}
        onBack={noop}
        onChanged={noop}
        onContinue={noop}
        onDuplicate={noop}
        onEdit={onEdit}
        onSyncNow={noop}
      />,
    );

  it("shows Editar only when the server says canEdit and opens the editor on the server order", async () => {
    const onEdit = jest.fn();
    await show(true, onEdit);
    fireEvent.press(await screen.findByRole("button", { name: "Editar" }));
    expect(onEdit).toHaveBeenCalledWith("r-x");
  });

  it("shows only Duplicar, with no explanation, when canEdit is false or absent", async () => {
    await show(false);
    expect(await screen.findByRole("button", { name: "Duplicar pedido" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
  });

  it("does not offer Editar when canEdit is absent", async () => {
    await show(undefined);
    expect(await screen.findByRole("button", { name: "Duplicar pedido" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
  });

  it("says 'Sem conexão' instead of queueing when offline", async () => {
    const onEdit = jest.fn();
    const orders = fakeOrders({ get: async () => orderDetail({ id: "r-x", canEdit: true }) });
    const { rerender } = await renderWithModal(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })} connectivity="online" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onEdit={onEdit} onSyncNow={noop} />);
    await screen.findByRole("button", { name: "Editar" });
    rerender(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([sent], { open: async () => ({ draft: sent, lines: [] }) })} connectivity="offline" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onEdit={onEdit} onSyncNow={noop} />);
    fireEvent.press(await screen.findByRole("button", { name: "Editar" }));
    expect(await screen.findByText("Sem conexão")).toBeTruthy();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe("SaleDetailScreen Transformar em pedido", () => {
  const base = orderEntryConfiguration();
  const config = orderEntryConfiguration({
    dataset: { environment: "prod", datasetId: "d1" },
    sales: { ...base.sales, orderTops: { defaultTopCode: 1001, quotationTopCode: 1000, eligibleTopCodes: [1000, 1001], options: [{ code: 1001, name: "PEDIDO DE VENDA", isQuote: false }, { code: 1000, name: "ORÇAMENTO DE VENDA", isQuote: true }] } },
  });
  const quotation = draftRecord({ localId: "x", status: "synced", remoteId: "r-x", topCode: 1000, remoteDraftNumber: 4 });
  const targets = [{ code: 1001, name: "PEDIDO DE VENDA" }, { code: 2209, name: "PEDIDO DE VENDA - ZFM" }];
  const quoteDetail = orderDetail({ id: "r-x", topCode: 1000, topName: "ORÇAMENTO DE VENDA", canConvert: true, convertTargets: targets, version: 3 });
  const show = (orders: ReturnType<typeof fakeOrders>, connectivity: "online" | "offline" = "online", draft = quotation) =>
    renderWithModal(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([draft], { open: async () => ({ draft, lines: [] }) })} connectivity={connectivity} orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);

  it("shows the operation by name, lists the targets by name and converts with the detail's version and dataset", async () => {
    const convert = jest.fn(async () => orderDetail({ id: "r-x", topCode: 2209, topName: "PEDIDO DE VENDA - ZFM" }));
    await show(fakeOrders({ getEntryConfiguration: async () => config, get: async () => quoteDetail, convert }));
    expect(await screen.findByText("Operação: ORÇAMENTO DE VENDA")).toBeTruthy();
    expect(screen.queryByText(/TOP/)).toBeNull();
    fireEvent.press(await screen.findByRole("button", { name: "Transformar em pedido" }));
    expect(await screen.findByRole("button", { name: "Operação PEDIDO DE VENDA" })).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Operação PEDIDO DE VENDA - ZFM" }));
    await waitFor(() => expect(convert).toHaveBeenCalledWith("r-x", { clientRequestId: expect.any(String), expectedVersion: 3, expectedDataset: { environment: "prod", datasetId: "d1" }, topCode: 2209, belowMinimumAccepted: false }));
  });

  const MESSAGE = "Pedido mínimo de R$ 5.000,00 do representante.";
  const convertTo = async (convert: jest.Mock) => {
    await show(fakeOrders({ getEntryConfiguration: async () => config, get: async () => quoteDetail, convert }));
    fireEvent.press(await screen.findByRole("button", { name: "Transformar em pedido" }));
    fireEvent.press(await screen.findByRole("button", { name: "Operação PEDIDO DE VENDA" }));
  };

  it("minimum order set to warn: asks with the value and converts only once confirmed", async () => {
    const convert = jest.fn(async (_id: string, request: { belowMinimumAccepted?: boolean }) => {
      if (request.belowMinimumAccepted !== true) throw new ApiRequestError({ status: 409, code: "conflict", reason: "minimum_order_warning", message: MESSAGE });
      return orderDetail({ id: "r-x", topCode: 1001 });
    });
    await convertTo(convert);
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    expect(convert).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole("button", { name: "Seguir assim mesmo" }));
    await waitFor(() => expect(convert.mock.calls.map(([, request]) => request.belowMinimumAccepted)).toEqual([false, true]));
  });

  it("minimum order set to block: shows the value and does not offer to go on", async () => {
    const convert = jest.fn(async () => {
      throw new ApiRequestError({ status: 400, code: "validation_failed", message: MESSAGE, issues: [{ path: "items", code: "minimum_order" }] });
    });
    await convertTo(convert);
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    expect(screen.getByText("Pedido mínimo")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Seguir assim mesmo" })).toBeNull();
    expect(convert).toHaveBeenCalledTimes(1);
  });

  it("27018 -> 27019: the accepted conversion drops the old number before the new one exists, then shows the new one", async () => {
    let draft = { ...quotation, erpNumber: 27018, sendState: "submitted" as const, sendCode: "sent" };
    const answer = orderDetail({ id: "r-x", status: "queued", version: 4, erpNumber: 27018, topCode: 1001 });
    const noteReplacement = jest.fn(async () => {
      draft = { ...draft, erpNumber: null as unknown as number, sendCode: "queued" };
    });
    const localOrders = fakeLocalOrders([draft], { open: async () => ({ draft, lines: [] }), noteReplacement });
    const orders = fakeOrders({ getEntryConfiguration: async () => config, get: async () => quoteDetail, convert: async () => answer });
    const element = (revision: number) => (
      <SaleDetailScreen localId="x" revision={revision} localOrders={localOrders} connectivity="online" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />
    );
    const { rerender } = await renderWithModal(element(0));
    expect(await screen.findByText(/nº 27018/)).toBeTruthy();
    fireEvent.press(await screen.findByRole("button", { name: "Transformar em pedido" }));
    fireEvent.press(await screen.findByRole("button", { name: "Operação PEDIDO DE VENDA" }));
    await waitFor(() => expect(noteReplacement).toHaveBeenCalledWith(answer));
    await waitFor(() => expect(screen.queryByText(/27018/)).toBeNull());

    draft = { ...draft, erpNumber: 27019, sendCode: "sent" };
    await rerender(element(1));
    expect(await screen.findByText(/nº 27019/)).toBeTruthy();
    expect(screen.queryByText(/27018/)).toBeNull();
  });

  it("shows the refusal text and keeps the quotation", async () => {
    const convert = async () => {
      throw new ApiRequestError({ status: 409, code: "conflict", message: "x", reason: "version_conflict" });
    };
    await show(fakeOrders({ getEntryConfiguration: async () => config, get: async () => quoteDetail, convert }));
    fireEvent.press(await screen.findByRole("button", { name: "Transformar em pedido" }));
    fireEvent.press(await screen.findByRole("button", { name: "Operação PEDIDO DE VENDA" }));
    expect(await screen.findByText("Não foi possível transformar em pedido")).toBeTruthy();
    expect(screen.getByText(/alterado em outro lugar/)).toBeTruthy();
  });

  it("says 'Sem conexão' instead of converting while offline", async () => {
    const convert = jest.fn();
    const orders = fakeOrders({ getEntryConfiguration: async () => config, get: async () => quoteDetail, convert });
    const { rerender } = await show(orders);
    await screen.findByRole("button", { name: "Transformar em pedido" });
    rerender(<SaleDetailScreen localId="x" localOrders={fakeLocalOrders([quotation], { open: async () => ({ draft: quotation, lines: [] }) })} connectivity="offline" orders={orders} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} />);
    fireEvent.press(await screen.findByRole("button", { name: "Transformar em pedido" }));
    expect(await screen.findByText("Sem conexão")).toBeTruthy();
    expect(convert).not.toHaveBeenCalled();
  });

  it("is not offered when the server does not say canConvert, and the operation never shows a code", async () => {
    const regular = { ...quotation, topCode: 1001 };
    await show(fakeOrders({ getEntryConfiguration: async () => config, get: async () => orderDetail({ id: "r-x", topCode: 1001, topName: "PEDIDO DE VENDA" }) }), "online", regular);
    expect(await screen.findByText("Operação: PEDIDO DE VENDA")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Transformar em pedido" })).toBeNull();
  });

  it("names the document by the operation the server reads now, never Orçamento and Pedido at once (order 27041)", async () => {
    const stored = { ...quotation, erpNumber: 27041, sendState: "submitted" as const, sendCode: "sent" };
    await show(fakeOrders({ getEntryConfiguration: async () => config, get: async () => orderDetail({ id: "r-x", topCode: 1001, topName: "PEDIDO DE VENDA", updatedAt: "2026-12-07T10:47:58.000Z" }) }), "online", stored);
    expect(await screen.findByText("Operação: PEDIDO DE VENDA")).toBeTruthy();
    expect(screen.getByText("Pedido nº 27041")).toBeTruthy();
    expect(screen.queryByText(/Orçamento/)).toBeNull();
    expect(screen.getByText(/Última alteração 07.12.2026/)).toBeTruthy();
  });

  it("falls back to 'Tipo de operação' when no name is known", async () => {
    await show(fakeOrders({ getEntryConfiguration: async () => orderEntryConfiguration(), get: async () => orderDetail({ id: "r-x", topCode: 1000 }) }));
    expect(await screen.findByText("Operação: Tipo de operação")).toBeTruthy();
  });
});
