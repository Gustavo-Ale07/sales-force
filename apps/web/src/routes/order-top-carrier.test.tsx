import type { ApiSchema } from "@salesforce/contracts/client";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ORDER_ID, customer, customerDetail, customersPage, orderDetail, orderEntryConfiguration, orderItem, pricedList, product, productsPage } from "../test/fixtures";
import { apiError, callsTo, fillOrderHeader, pickSearchOption, renderApp, type Handlers } from "../test/harness";

const NEW_ID = "0190a000-0000-7000-8000-0000000000bb";
const config: ApiSchema<"OrderEntryConfiguration"> = {
  ...orderEntryConfiguration,
  sales: {
    ...orderEntryConfiguration.sales,
    discountAuthorityMode: "erp",
    negotiationTypes: [
      { code: 2, label: "30 dias" },
      { code: 23, label: "Devolução", sellable: false },
      { code: 24, label: "Troca", sellable: false },
    ],
    defaultNegotiationTypeCode: 2,
    orderTops: {
      defaultTopCode: 1001,
      quotationTopCode: 1000,
      eligibleTopCodes: [1001, 1000],
      options: [
        { code: 1000, name: "ORÇAMENTO DE VENDA", isQuote: true },
        { code: 1001, name: "PEDIDO DE VENDA", isQuote: false },
      ],
      newDocumentTopCode: 1000,
    },
  },
};
const carriers = { items: [{ code: 7, name: "Transportes Alfa" }, { code: 9, name: "Beta Cargas" }] };
const base = (extra: Handlers = {}): Handlers => ({
  "GET /order-entry/configuration": { body: config },
  "GET /carriers": { body: carriers },
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  "GET /products": { body: productsPage([product({ code: 2001, description: "Balão látex", listPrice: pricedList("12.5") })]) },
  ...extra,
});

describe("TOP do pedido e transportadora (D-A, D-C)", () => {
  beforeEach(() => window.localStorage.removeItem("sf:last:carrier"));

  it("lists the enabled operations by name with the quotation always preselected (no remembered choice), and sellable negotiation types", async () => {
    window.localStorage.setItem("sf:last:top", "1001");
    const ctx = renderApp("/pedidos/novo?customer=1001", { handlers: base() });
    const top = await screen.findByLabelText(/Tipo de operação/, undefined, { timeout: 5000 });
    await waitFor(() => expect(top).toHaveTextContent("ORÇAMENTO DE VENDA"));
    expect(screen.queryByText(/TOP/)).not.toBeInTheDocument();
    const { user } = ctx;
    await user.click(top);
    const topList = await screen.findByRole("listbox");
    expect(screen.queryByRole("combobox", { name: "Pesquisar tipo de operação" })).not.toBeInTheDocument();
    expect(within(topList).getAllByRole("option").map((o) => o.textContent)).toEqual(["ORÇAMENTO DE VENDA", "PEDIDO DE VENDA"]);
    await user.keyboard("{Escape}");
    const negotiation = screen.getByLabelText(/Tipo de negociação/);
    await waitFor(() => expect(negotiation).toBeEnabled());
    await user.click(negotiation);
    const list = await screen.findByRole("listbox");
    expect(within(list).queryByRole("option", { name: "Devolução" })).not.toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: "Troca" })).not.toBeInTheDocument();
    expect(within(list).getByRole("option", { name: "30 dias" })).toBeInTheDocument();
  });

  it("uses a search-select for the carrier: closed shows only the value, open focuses the search and filters by part of the name or the code", async () => {
    const { user } = renderApp("/pedidos/novo?customer=1001", { handlers: base() });
    const carrier = await screen.findByLabelText(/^Transportadora/);
    expect(carrier).toHaveTextContent("Escolher");
    await waitFor(() => expect(carrier).toBeEnabled());
    await user.click(carrier);
    const search = await screen.findByRole("combobox", { name: "Pesquisar transportadora" });
    expect(search).toHaveFocus();
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(2);
    await user.keyboard("BETA");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Beta Cargas"]);
    await user.clear(search);
    await user.keyboard("7");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Transportes Alfa"]);
    await user.clear(search);
    await user.keyboard("zzz");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByText("Nenhum resultado encontrado.")).toBeInTheDocument();
    await user.clear(search);
    await user.keyboard("{Enter}");
    expect(carrier).toHaveTextContent("Beta Cargas");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    // The last choice per field is remembered (code only) and listed first the next time.
    expect(window.localStorage.getItem("sf:last:carrier")).toBe("9");
    await user.click(carrier);
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows the search box only above 6 operations", async () => {
    const many: ApiSchema<"OrderEntryConfiguration"> = {
      ...config,
      sales: {
        ...config.sales,
        orderTops: {
          ...config.sales.orderTops,
          options: [1000, 1001, 1002, 1003, 1004, 1005, 1006].map((code) => ({ code, name: `Operação ${code}`, isQuote: code === 1000 })),
        },
      },
    };
    const { user } = renderApp("/pedidos/novo?customer=1001", { handlers: base({ "GET /order-entry/configuration": { body: many } }) });
    const top = await screen.findByLabelText(/Tipo de operação/, undefined, { timeout: 5000 });
    await waitFor(() => expect(top).toHaveTextContent("Operação 1000"));
    await user.click(top);
    expect(await screen.findByRole("combobox", { name: "Pesquisar tipo de operação" })).toBeInTheDocument();
  });

  it("sends topCode and carrierCode (none by default, null) when creating", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", {
      handlers: base({ "POST /orders": { status: 201, body: orderDetail({ id: NEW_ID }) } }),
    });
    const carrier = await screen.findByLabelText(/^Transportadora/);
    expect(carrier).toHaveTextContent("Escolher");
    await pickSearchOption(user, screen.getByLabelText(/Tipo de operação/), "PEDIDO DE VENDA");
    await pickSearchOption(user, carrier, "Beta Cargas");
    await fillOrderHeader(user);
    await user.click(await screen.findByRole("button", { name: "Produtos" }));
    await user.click(await screen.findByRole("button", { name: /^Adicionar .*Balão/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar pedido" }));
    await user.click(await screen.findByRole("button", { name: "Sim, enviar" }));
    await waitFor(() => expect(callsTo(calls, "POST", "/orders")).toHaveLength(1));
    expect(callsTo(calls, "POST", "/orders")[0]?.body).toMatchObject({ topCode: 1001, carrierCode: 9 });
  });

  it("starts with negotiation, freight and carrier empty and blocks the save, marking what is missing", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", {
      handlers: base({ "POST /orders": { status: 201, body: orderDetail({ id: NEW_ID }) } }),
    });
    const negotiation = await screen.findByLabelText(/Tipo de negociação/);
    expect(negotiation).toHaveTextContent("Escolher");
    expect(screen.getByLabelText(/^Frete/)).toHaveTextContent("Selecione");
    expect(await screen.findByLabelText(/^Transportadora/)).toHaveTextContent("Escolher");
    await user.click(await screen.findByRole("button", { name: "Produtos" }));
    await user.click(await screen.findByRole("button", { name: /^Adicionar .*Balão/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar orçamento" }));
    expect((await screen.findAllByText("Obrigatório")).length).toBe(3);
    expect(callsTo(calls, "POST", "/orders")).toHaveLength(0);
  });

  it("blocks the save when only the carrier is missing, pointing at it and sending nothing (F0)", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", {
      handlers: base({ "POST /orders": { status: 201, body: orderDetail({ id: NEW_ID }) } }),
    });
    expect(await screen.findByLabelText(/^Transportadora/)).toHaveTextContent("Escolher");
    const negotiation = await screen.findByLabelText(/Tipo de negociação/);
    await pickSearchOption(user, negotiation, "30 dias");
    await pickSearchOption(user, screen.getByLabelText(/^Frete/), "CIF");
    await user.click(await screen.findByRole("button", { name: "Produtos" }));
    await user.click(await screen.findByRole("button", { name: /^Adicionar .*Balão/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar orçamento" }));
    expect(await screen.findAllByText("Obrigatório")).toHaveLength(1);
    expect(callsTo(calls, "POST", "/orders")).toHaveLength(0);
  });

  it("explains an unknown carrier issue from the server", async () => {
    const { user } = renderApp("/pedidos/novo?customer=1001", {
      handlers: base({
        "POST /orders": apiError(400, "validation_failed", "Inválido", { issues: [{ path: "carrierCode", code: "carrier_unknown", message: "x" }] }),
      }),
    });
    await fillOrderHeader(user);
    await user.click(await screen.findByRole("button", { name: "Produtos" }));
    await user.click(await screen.findByRole("button", { name: /^Adicionar .*Balão/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar orçamento" }));
    expect(await screen.findByText("Transportadora inválida ou inativa.")).toBeInTheDocument();
  });
});

describe("Duplicar como pedido (D-B)", () => {
  const quotation = (extra: Partial<ApiSchema<"OrderDetail">> = {}) =>
    orderDetail({ topCode: 1000, items: [orderItem()], ...extra });
  const open = (extra: Handlers) =>
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: base({ [`GET /orders/${ORDER_ID}`]: { body: quotation() }, "GET /orders/:id": { body: quotation() }, ...extra }) });

  it("is offered only for a quotation (replacing the plain duplicate)", async () => {
    open({});
    expect(await screen.findByRole("button", { name: "Duplicar como pedido" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Duplicar pedido" })).not.toBeInTheDocument();
  });

  it("is not offered for an ordinary order", async () => {
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: base({ "GET /orders/:id": { body: orderDetail({ topCode: 1001 }) } }) });
    expect(await screen.findByRole("button", { name: "Duplicar pedido" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Duplicar como pedido" })).not.toBeInTheDocument();
  });

  it("shows the expedição flag read-only only when the server sends it (admin/technical, D-O)", async () => {
    const { unmount } = renderApp(`/pedidos/${ORDER_ID}`, { handlers: base({ "GET /orders/:id": { body: orderDetail({ topCode: 1001, expedicao: false }) } }) });
    expect(await screen.findByText("Expedição: não marcada")).toBeInTheDocument();
    expect(screen.queryByLabelText(/expedição/i)).not.toBeInTheDocument();
    unmount();
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: base({ "GET /orders/:id": { body: orderDetail({ topCode: 1001 }) } }) });
    expect(await screen.findByRole("button", { name: "Duplicar pedido" })).toBeInTheDocument();
    expect(screen.queryByText(/Expedição/)).not.toBeInTheDocument();
  });

  it("posts clientRequestId and expectedDataset, opens the new draft and lists the skipped lines", async () => {
    const { user, calls, router } = open({
      "POST /orders/:id/duplicate-as-order": {
        status: 201,
        body: { order: orderDetail({ id: NEW_ID, topCode: 1001 }), skippedLines: [{ lineNo: 2, productCode: 3003, reason: "no_price" }] },
      },
      "GET /orders/:id": { body: orderDetail({ id: NEW_ID, topCode: 1001 }) },
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar como pedido" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/pedidos/${NEW_ID}`));
    const body = callsTo(calls, "POST", `/orders/${ORDER_ID}/duplicate-as-order`)[0]?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["belowMinimumAccepted", "clientRequestId", "expectedDataset"]);
    expect(await screen.findByText(/Código 3003: Produto sem preço para este cliente/)).toBeInTheDocument();
  });

  it.each([
    ["not_a_quotation", "Este pedido não é um orçamento"],
    ["order_top_not_configured", "Tipo de operação do pedido não configurado"],
    ["no_usable_lines", "Nenhum item do orçamento pode ser pedido agora"],
  ])("explains the 409 %s", async (reason, title) => {
    const { user } = open({
      "POST /orders/:id/duplicate-as-order": apiError(409, "conflict", "x", {
        details: { reason, ...(reason === "no_usable_lines" ? { skippedLines: [{ lineNo: 1, productCode: 2001, reason: "product_inactive" }] } : {}) },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Duplicar como pedido" }));
    expect(await screen.findByText(title)).toBeInTheDocument();
    if (reason === "no_usable_lines") expect(await screen.findByText(/Produto inativo/)).toBeInTheDocument();
  });
});
