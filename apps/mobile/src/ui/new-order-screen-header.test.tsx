import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { customer, draftRecord, fakeLocalOrders, fakeOrders, fakeProducts, orderDetail, orderEntryConfiguration, pageOf, product } from "../test-doubles";
import { NewOrderScreen } from "./new-order-screen";
import { withModal } from "../test-render";
import { fillMandatoryHeader } from "./fill-mandatory-header";

async function pressAndSettle(element: unknown, delayMs = 100) {
  await act(async () => {
    fireEvent.press(element as never);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), delayMs));
  });
}

// The single "Confirmar" button lives on the summary step: from the cart, "Próximo" gets there (already there when editing).
async function saveFromSummary() {
  const next = screen.queryByRole("button", { name: "Próximo" });
  if (next !== null) await pressAndSettle(next);
  await pressAndSettle(screen.getByRole("button", { name: "Confirmar" }));
}
afterEach(async () => {
  await new Promise<void>((resolve) => setTimeout(() => resolve(), 400));
});

const copo = product(5, { description: "Copo 200 ml", listPrice: { state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 } });
const base = orderEntryConfiguration();
const config = orderEntryConfiguration({
  sales: {
    ...base.sales,
    defaultNegotiationTypeCode: 1,
    negotiationTypes: [
      { code: 1, label: "À vista", sellable: true },
      { code: 2, label: "Antigo", sellable: false },
      { code: 3, label: "30 dias" },
    ],
    orderTops: { defaultTopCode: 1001, quotationTopCode: 1000, eligibleTopCodes: [1000, 1001] },
  },
});

async function openCart(localOrders = fakeLocalOrders(), carriers: readonly { code: number; name: string }[] = [{ code: 7, name: "Transportes Alfa" }], onNegotiation?: () => Promise<void>) {
  const repositories = {
    customers: { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) },
    products: fakeProducts({ list: async () => pageOf([copo]) }),
    orders: fakeOrders({ getEntryConfiguration: async () => config, listCarriers: async () => carriers }),
  };
  await render(withModal(<NewOrderScreen repositories={repositories} onUnauthenticated={() => undefined} localOrders={localOrders} />));
  await pressAndSettle(await screen.findByText("Padaria Central"));
  if (onNegotiation) await onNegotiation();
  await fillMandatoryHeader();
  await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
  await pressAndSettle(screen.getByRole("button", { name: "Adicionar Copo 200 ml ao carrinho" }));
  await pressAndSettle(screen.getByRole("tab", { name: "Carrinho (1)" }));
}

describe("NewOrderScreen order options (D-A, D-B)", () => {
  it("offers the TOPs and only the sellable negotiation types", async () => {
    await openCart(fakeLocalOrders(), undefined, async () => {
      expect(screen.getByRole("radio", { name: "Operação Pedido (TOP 1001)" })).toBeTruthy();
      expect(screen.getByRole("radio", { name: "Operação Orçamento (TOP 1000)" })).toBeTruthy();
      // The negotiation types sit behind one searchable field: only its empty label shows until it is opened.
      expect(screen.queryByLabelText("Negociação À vista")).toBeNull();
      await pressAndSettle(screen.getByRole("button", { name: "Escolher tipo de negociação" }));
      expect(screen.getByRole("button", { name: "Negociação À vista" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Negociação 30 dias" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Negociação Antigo" })).toBeNull();
      await pressAndSettle(screen.getByRole("button", { name: "Negociação 30 dias" }));
      expect(screen.queryByLabelText("Pesquisar tipo de negociação")).toBeNull();
      expect(screen.getByText("30 dias")).toBeTruthy();
    });
  });

  it("saves the chosen TOP and negotiation type on the local draft", async () => {
    const save = jest.fn(async (input: { negotiationTypeCode: number | null }) => draftRecord({ negotiationTypeCode: input.negotiationTypeCode }));
    await openCart(fakeLocalOrders([], { save: save as never }), undefined, async () => {
      await pressAndSettle(screen.getByRole("radio", { name: "Operação Orçamento (TOP 1000)" }));
      await pressAndSettle(screen.getByRole("button", { name: "Escolher tipo de negociação" }));
      await pressAndSettle(screen.getByRole("button", { name: "Negociação 30 dias" }));
    });
    await saveFromSummary();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ topCode: 1000, negotiationTypeCode: 3, carrierCode: 7 }));
  });

  it("saves the header chosen on the mandatory step (nothing is preselected)", async () => {
    const save = jest.fn(async () => draftRecord());
    await openCart(fakeLocalOrders([], { save: save as never }));
    await saveFromSummary();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ negotiationTypeCode: 1, freightType: "CIF", carrierCode: 7 }));
  });

  it("saves the chosen carrier; the sheet offers real carriers only, no 'Nenhuma'", async () => {
    const save = jest.fn(async () => draftRecord());
    await openCart(fakeLocalOrders([], { save: save as never }), [{ code: 9, name: "Rápido" }], async () => {
      await pressAndSettle(screen.getByRole("button", { name: "Escolher transportadora" }));
      expect(screen.queryByText("Nenhuma")).toBeNull();
      await pressAndSettle(screen.getByRole("button", { name: "Transportadora Rápido" }));
    });
    await saveFromSummary();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ carrierCode: 9 }));
  });

  it("locks Próximo on the negotiation step and highlights exactly what is missing", async () => {
    const repositories = {
      customers: { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) },
      products: fakeProducts({ list: async () => pageOf([copo]) }),
      orders: fakeOrders({ getEntryConfiguration: async () => config, listCarriers: async () => [] }),
    };
    await render(withModal(<NewOrderScreen repositories={repositories} onUnauthenticated={() => undefined} localOrders={fakeLocalOrders()} />));
    await pressAndSettle(await screen.findByText("Padaria Central"));
    await pressAndSettle(screen.getByRole("button", { name: "Escolher transportadora" }));
    expect(screen.getByText("Nenhum resultado encontrado.")).toBeTruthy();
    await pressAndSettle(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByText(/Tipo de negociação.*obrigatório/)).toBeTruthy();
    expect(screen.getByText(/Frete.*obrigatório/)).toBeTruthy();
    expect(screen.getByText(/Transportadora.*obrigatório/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Próximo" }).props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByLabelText("Etapa 2 de 4: Negociação")).toBeTruthy();
  });

  // Online path (no local store): the save button and the success title follow the TOP, never a literal code.
  async function toSummaryOnline(topRadio: string | null) {
    const create = jest.fn(async () => orderDetail({ draftNumber: 9, customerCode: 10, customerName: "Padaria Central", estimatedTotal: "10.00" }));
    const repositories = {
      customers: { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) },
      products: fakeProducts({ list: async () => pageOf([copo]) }),
      orders: fakeOrders({ getEntryConfiguration: async () => config, listCarriers: async () => [{ code: 7, name: "Transportes Alfa" }], create }),
    };
    await render(withModal(<NewOrderScreen repositories={repositories} onUnauthenticated={() => undefined} />));
    await pressAndSettle(await screen.findByText("Padaria Central"));
    if (topRadio !== null) await pressAndSettle(screen.getByRole("radio", { name: topRadio }));
    await fillMandatoryHeader();
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    await pressAndSettle(screen.getByRole("button", { name: "Adicionar Copo 200 ml ao carrinho" }));
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    return create;
  }

  it("online path: one 'Confirmar' button, never a second save button, and the success follows the quotation TOP", async () => {
    const create = await toSummaryOnline("Operação Orçamento (TOP 1000)");
    expect(screen.queryByRole("button", { name: /^Salvar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
    await pressAndSettle(screen.getByRole("button", { name: "Confirmar" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ topCode: 1000 }));
    expect(screen.getByText("Orçamento salvo")).toBeTruthy();
  });

  it("online path: the same single 'Confirmar' and an 'Pedido' success for the default (order) TOP", async () => {
    await toSummaryOnline(null);
    expect(screen.queryByRole("button", { name: /^Salvar/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Confirmar" })).toHaveLength(1);
    await pressAndSettle(screen.getByRole("button", { name: "Confirmar" }));
    expect(screen.getByText("Pedido salvo")).toBeTruthy();
  });
});
