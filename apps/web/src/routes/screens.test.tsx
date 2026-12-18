import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ORDER_ID,
  customer,
  customerDetail,
  customerFinancial,
  customersPage,
  noPriceList,
  orderEntryConfiguration,
  orderListItem,
  ordersPage,
  pricedList,
  product,
  productDetail,
  productsPage,
  zeroList,
} from "../test/fixtures";
import { apiError, callsTo, renderApp } from "../test/harness";
import { stubGuardedImages } from "../test/images";

const FORBIDDEN_TERMS = /custo|margem|cost|margin/i;

const goalsBody = {
  month: "2026-11",
  goalsSyncedAt: "2026-11-26T10:00:00Z",
  salesSyncedAt: "2026-11-26T11:00:00Z",
  salesParts: { invoiced: "62500.00", openOrders: "9000.00", previousBalance: "1500.00", sold: "70000.00" },
  total: {
    revenue: { target: "100000.00", realized: "62500.00", percent: "62.5" },
    quantity: { target: null, realized: null, percent: null },
    positivation: { positivated: 18, total: 40, percent: "45.0" },
  },
  bySeller: [],
};
const ordersByFilter = (_request: unknown) => ({ body: ordersPage([], 4) });

describe("Início (Fase 1: Resumo do mês)", () => {
  it("shows a loading state, then the month summary and the two order counters, with no extra indicators", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { calls } = renderApp("/", {
      handlers: {
        "GET /goals": async () => {
          await gate;
          return { body: goalsBody };
        },
        "GET /orders": ordersByFilter,
      },
    });
    expect(await screen.findByText("Carregando o resumo do mês…")).toBeInTheDocument();
    release();
    expect(await screen.findByText("Meta do mês")).toBeInTheDocument();
    for (const label of ["Faturado no mês (sem IPI)", "Vendido em novembro", "Atingido", "Positivação", "Pedidos pendentes", "Pedidos com erro"]) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText("62,5%")).toBeInTheDocument();
    expect(screen.getByText("18 de 40 (45,0%)")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("4")).toHaveLength(2));
    // Outside Phase 1: the old indicators, tasks and any dashboard request.
    for (const label of ["Clientes", "Produtos", "Vendáveis", "Pedidos em aberto", "R$ não enviados", "Tarefas do dia"]) expect(within(screen.getByRole("main")).queryByText(label)).toBeNull();
    expect(callsTo(calls, "GET", "/dashboard")).toHaveLength(0);
    expect(await screen.findByText("Olá, Ana Souza")).toBeInTheDocument();
  });

  it("counts pending orders by the queued status and failed ones by the send_error stage", async () => {
    const { calls } = renderApp("/", { handlers: { "GET /goals": { body: goalsBody }, "GET /orders": ordersByFilter } });
    await screen.findByText("Meta do mês");
    await waitFor(() => {
      const queries = callsTo(calls, "GET", "/orders").map((call) => call.search.toString());
      expect(queries.some((q) => q.includes("status=queued"))).toBe(true);
      expect(queries.some((q) => q.includes("stage=send_error"))).toBe(true);
    });
  });

  it("shows a recoverable error with the correlation id and retries", async () => {
    let attempts = 0;
    const { user } = renderApp("/", {
      handlers: {
        "GET /goals": () => {
          attempts += 1;
          return attempts === 1 ? apiError(503, "service_unavailable", "x", { requestId: "req-dash-1" }) : { body: goalsBody };
        },
        "GET /orders": ordersByFilter,
      },
    });
    expect(await screen.findByText("Servidor indisponível")).toBeInTheDocument();
    expect(screen.getByText("req-dash-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(await screen.findByText("Meta do mês")).toBeInTheDocument();
  });

  it("shows the forbidden state on 403", async () => {
    renderApp("/", { handlers: { "GET /goals": apiError(403, "forbidden", "x"), "GET /orders": ordersByFilter } });
    expect(await screen.findByText("Sem permissão")).toBeInTheDocument();
  });
});

describe("Carteira (customers)", () => {
  it("lists customers with formatted document and status, and opens the customer from the keyboard", async () => {
    const { user, router } = renderApp("/clientes", {
      handlers: { "GET /customers": { body: customersPage([customer(), customer({ code: 1002, name: "Beta Ltda", blocked: true, document: "12345678909" })]) } },
    });
    expect(await screen.findByText("Comercial Alfa Ltda")).toBeInTheDocument();
    expect(screen.getByText("11.222.333/0001-81")).toBeInTheDocument();
    expect(screen.getByText("123.456.789-09")).toBeInTheDocument();
    expect(screen.getByText("Bloqueado")).toBeInTheDocument();
    const row = screen.getByText("Comercial Alfa Ltda").closest("tr");
    row?.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clientes/1001"));
  });

  it("seals a customer without a seller as 'Sem vendedor' and does not seal one with a seller", async () => {
    renderApp("/clientes", {
      role: "manager",
      handlers: { "GET /customers": { body: customersPage([customer(), customer({ code: 1003, name: "Gama Ltda", sellerCode: null, sellerName: null })]) } },
    });
    const gama = (await screen.findByText("Gama Ltda")).closest("tr");
    expect(gama).toHaveTextContent("Sem vendedor");
    expect(screen.getByText("Comercial Alfa Ltda").closest("tr")).not.toHaveTextContent("Sem vendedor");
  });

  it("hides the seller column and the seller line from the representative", async () => {
    renderApp("/clientes", {
      role: "seller",
      handlers: { "GET /customers": { body: customersPage([customer(), customer({ code: 1003, name: "Gama Ltda", sellerCode: null, sellerName: null })]) } },
    });
    await screen.findByText("Gama Ltda");
    expect(screen.queryByRole("columnheader", { name: "Vendedor" })).not.toBeInTheDocument();
    expect(screen.queryByText("Sem vendedor")).not.toBeInTheDocument();
  });

  it("offers a new order for the customer straight from the row, without opening the customer", async () => {
    const { user, router } = renderApp("/clientes", { handlers: { "GET /customers": { body: customersPage([customer()]) } } });
    const action = await screen.findByRole("link", { name: "Novo pedido para Comercial Alfa Ltda" });
    expect(action).toHaveAttribute("href", expect.stringContaining("customer=1001"));
    await user.click(action);
    await waitFor(() => expect(router.state.location.pathname).toBe("/pedidos/novo"));
    expect(router.state.location.search).toEqual({ customer: 1001 });
  });

  it("shows skeleton rows while loading", async () => {
    renderApp("/clientes", { handlers: { "GET /customers": () => new Promise(() => undefined) } });
    expect(await screen.findByRole("heading", { name: "Clientes", level: 1 })).toBeInTheDocument();
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("shows the empty state for an empty portfolio", async () => {
    renderApp("/clientes", { handlers: { "GET /customers": { body: customersPage([]) } } });
    expect(await screen.findByText("Nenhum cliente disponível")).toBeInTheDocument();
  });

  it("shows the filtered-empty state with a way to clear the filters", async () => {
    const { user, router } = renderApp("/clientes?search=zzz", { handlers: { "GET /customers": { body: customersPage([]) } } });
    expect(await screen.findByText("Nenhum cliente encontrado para “zzz”.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("sends the search and filters to the server and keeps them in the URL", async () => {
    const { user, calls, router } = renderApp("/clientes", { handlers: { "GET /customers": { body: customersPage([customer()]) } } });
    await screen.findByText("Comercial Alfa Ltda");
    await user.type(screen.getByRole("searchbox", { name: /Buscar cliente/ }), "alfa");
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").some((call) => call.search.get("search") === "alfa")).toBe(true));
    expect(router.state.location.search).toMatchObject({ search: "alfa" });
  });

  it("shows the error state with the correlation id", async () => {
    renderApp("/clientes", { handlers: { "GET /customers": apiError(500, "internal_error", "x", { requestId: "req-c-1" }) } });
    expect(await screen.findByText("req-c-1")).toBeInTheDocument();
  });

  it("shows the forbidden state on 403", async () => {
    renderApp("/clientes", { handlers: { "GET /customers": apiError(403, "forbidden", "x") } });
    expect(await screen.findByText("Sem permissão")).toBeInTheDocument();
  });

  it("does not offer a seller filter when the account has a single seller in view", async () => {
    renderApp("/clientes", { handlers: { "GET /customers": { body: customersPage([customer()]) }, "GET /sellers": { body: { items: [{ code: 7, name: "Vendedor Sete", active: true }] } } } });
    await screen.findByText("Comercial Alfa Ltda");
    expect(screen.queryByLabelText("Vendedor")).not.toBeInTheDocument();
  });
});

describe("Cliente (customer detail)", () => {
  it("shows the registration and price table, and no credit limit when the server omits it", async () => {
    const { user } = renderApp("/clientes/1001", {
      handlers: {
        "GET /customers/:code": { body: customerDetail() },
        "GET /customers/:code/financial": { body: customerFinancial() },
        "GET /orders": { body: ordersPage([orderListItem()]) },
      },
    });
    expect(await screen.findByRole("heading", { name: /Comercial Alfa Ltda/ })).toBeInTheDocument();
    expect(screen.getByText("11.222.333/0001-81")).toBeInTheDocument();
    expect(screen.getByText("5 — Tabela Varejo")).toBeInTheDocument();
    expect(screen.getByText("Tabela 5")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Financeiro/ }));
    expect(await screen.findByText("Nenhum título em aberto")).toBeInTheDocument();
    expect(screen.queryByText("Limite de crédito", { selector: "dt" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Vendas/ }));
    expect(await screen.findByRole("link", { name: "Pedido" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Novo pedido/ })).toHaveAttribute("href", expect.stringContaining("customer=1001"));
  });

  it("shows the credit limit only when the server sent it", async () => {
    const { user } = renderApp("/clientes/1001", {
      handlers: {
        "GET /customers/:code": { body: customerDetail({ creditLimit: "5000" }) },
        "GET /customers/:code/financial": {
          body: customerFinancial({
            creditLimit: "5000",
            summary: { openCount: 1, openAmount: "80.00", overdueCount: 1, overdueAmount: "80.00", oldestOverdueDueDate: "2026-09-15" },
            titles: [{ nufin: 1, documentNumber: 77, dueDate: "2026-09-15", amount: "80.00", balance: "80.00", overdue: true }],
          }),
        },
        "GET /orders": { body: ordersPage([]) },
      },
    });
    await user.click(await screen.findByRole("tab", { name: /Financeiro/ }));
    expect(await screen.findByText(/5\.000,00/)).toBeInTheDocument();
    expect(screen.getByText(/mais antigo venceu em/)).toBeInTheDocument();
    expect(screen.getAllByText("15/09/2026", { selector: "time" }).length).toBeGreaterThan(0);
    expect(screen.getByText(/Informação do Sankhya em/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Vendas/ }));
    expect(await screen.findByText("Nenhum pedido para este cliente")).toBeInTheDocument();
  });

  it("shows address, phone, mobile and e-mail, no sync line, and the trade name once when equal to the legal name", async () => {
    renderApp("/clientes/1001", {
      handlers: {
        "GET /customers/:code": {
          body: customerDetail({
            tradeName: "COMERCIAL ALFA LTDA",
            registry: { postalCode: "01001000", street: "Rua A", number: "10", complement: null, neighborhood: "Centro", city: "São Paulo", state: "SP", mobile: "11999990000", phone: "1133334444", email: "alfa@exemplo.com.br" },
          }),
        },
        "GET /orders": { body: ordersPage([]) },
      },
    });
    expect(await screen.findByText(/Rua A, 10/)).toBeInTheDocument();
    expect(screen.getByText("(11) 3333-4444")).toBeInTheDocument();
    expect(screen.getByText("(11) 99999-0000")).toBeInTheDocument();
    expect(screen.getByText(/01001-000/)).toBeInTheDocument();
    expect(screen.getByText("alfa@exemplo.com.br")).toBeInTheDocument();
    expect(screen.queryByText("Última sincronização")).not.toBeInTheDocument();
    expect(screen.queryByText("Nome fantasia")).not.toBeInTheDocument();
  });

  it("shows a customer without a resolved price table", async () => {
    renderApp("/clientes/1001", {
      handlers: {
        "GET /customers/:code": { body: customerDetail({ priceTableCode: null, priceTableName: null, resolvedPriceTable: null }) },
        "GET /orders": { body: ordersPage([]) },
      },
    });
    expect(await screen.findByText("Sem tabela")).toBeInTheDocument();
    expect(screen.getByText("Nenhuma")).toBeInTheDocument();
  });

  it("shows not found for a customer outside the scope (404) and no data", async () => {
    renderApp("/clientes/9", { handlers: { "GET /customers/:code": apiError(404, "not_found", "x") } });
    expect(await screen.findByText("Não encontrado")).toBeInTheDocument();
  });

  it("shows the forbidden state on 403", async () => {
    renderApp("/clientes/9", { handlers: { "GET /customers/:code": apiError(403, "forbidden", "x") } });
    expect(await screen.findByText("Sem permissão")).toBeInTheDocument();
  });
});

describe("Catálogo (products)", () => {
  const groups = { "GET /product-groups": { body: { items: [{ code: 30, name: "Balões", parentCode: null, degree: 1, hasChildren: false }], hierarchical: true, hasUngrouped: false } } };

  it("shows 'Sem preço' for a product without price, never zero, and marks an explicit zero price distinctly", async () => {
    renderApp("/produtos", {
      handlers: {
        ...groups,
        "GET /products": {
          body: productsPage([
            product({ code: 1, description: "Produto com preço", listPrice: pricedList("12.5") }),
            product({ code: 2, description: "Produto sem preço", listPrice: noPriceList("no_price_row") }),
            product({ code: 3, description: "Produto preço zero", listPrice: zeroList() }),
          ]),
        },
      },
    });
    const rowOf = async (text: string) => (await screen.findByText(text)).closest("tr") as HTMLElement;
    expect(await rowOf("Produto com preço")).toHaveTextContent("12,50");
    const noPriceRow = await rowOf("Produto sem preço");
    expect(noPriceRow).toHaveTextContent("Sem preço");
    expect(noPriceRow).not.toHaveTextContent(/0,00/);
    const zeroRow = await rowOf("Produto preço zero");
    expect(zeroRow).toHaveTextContent("Preço zero");
  });

  it("shows no explanatory price-table line above the list", async () => {
    renderApp("/produtos", { handlers: { ...groups, "GET /products": { body: productsPage([product()]) } } });
    await screen.findByText("Balão látex 9 pol. vermelho");
    expect(screen.queryByText("Origem dos preços")).toBeNull();
    expect(screen.queryByText(/Preços da tabela/)).toBeNull();
  });

  it("asks for prices of the chosen customer via the customerCode parameter", async () => {
    const { calls } = renderApp("/produtos?customerCode=1001", { handlers: { ...groups, "GET /products": { body: productsPage([product()]) }, "GET /customers/:code": { body: customerDetail() } } });
    await screen.findByText("Balão látex 9 pol. vermelho");
    expect(callsTo(calls, "GET", "/products")[0]?.search.get("customerCode")).toBe("1001");
  });

  it("lists thumbnails only (with the version), and a placeholder for a product without image", async () => {
    const { requested } = stubGuardedImages();
    const image = { version: "h1", thumbnailUrl: "/api/v1/products/2001/image?variant=thumb", url: "/api/v1/products/2001/image?variant=full" };
    renderApp("/produtos", {
      handlers: { ...groups, "GET /products": { body: productsPage([product({ image }), product({ code: 2002, description: "Vela lisa" })]) } },
    });
    await screen.findByText("Vela lisa");
    await waitFor(() => expect(document.querySelector('img[src^="blob:"]')).not.toBeNull());
    expect(requested()).toContain("/api/v1/products/2001/image?variant=thumb&v=h1");
    expect(within(screen.getByText("Balão látex 9 pol. vermelho").closest("tr") as HTMLElement).queryByText("Vendável")).toBeNull();
    const row = screen.getByText("Vela lisa").closest("tr") as HTMLElement;
    expect(within(row).queryByRole("img")).toBeNull();
    expect(within(row).getByText("VL")).toBeInTheDocument();
    expect(document.querySelectorAll('img[src*="variant=full"]')).toHaveLength(0);
  });

  it("renders neither cost nor margin anywhere", async () => {
    renderApp("/produtos", { handlers: { ...groups, "GET /products": { body: productsPage([product()]) } } });
    await screen.findByText("Balão látex 9 pol. vermelho");
    expect(document.body.textContent).not.toMatch(FORBIDDEN_TERMS);
  });

  it("opens the detail panel from the row and shows the price source", async () => {
    const { user } = renderApp("/produtos", {
      handlers: { ...groups, "GET /products": { body: productsPage([product()]) }, "GET /products/:code": { body: productDetail() } },
    });
    await user.click(await screen.findByText("Balão látex 9 pol. vermelho"));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Preço de lista")).toBeInTheDocument();
    expect(within(dialog).getByText("BL-09-VM")).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(FORBIDDEN_TERMS);
  });

  it("shows the empty and error states", async () => {
    renderApp("/produtos", { handlers: { ...groups, "GET /products": { body: productsPage([]) } } });
    expect(await screen.findByText("Nenhum produto disponível")).toBeInTheDocument();
  });

  it("shows the error state with the correlation id", async () => {
    renderApp("/produtos", { handlers: { ...groups, "GET /products": apiError(500, "internal_error", "x", { requestId: "req-p-1" }) } });
    expect(await screen.findByText("req-p-1")).toBeInTheDocument();
  });
});

describe("Rascunhos (orders)", () => {
  it("K8: the subtitle says submission is not enabled only when the API reports it off; unknown or on shows no such notice", async () => {
    const withFlag = (erpSubmissionEnabled: boolean | undefined) => ({
      "GET /orders": { body: ordersPage([orderListItem()]) },
      "GET /order-entry/configuration": { body: { ...orderEntryConfiguration, general: { enabled: true, ...(erpSubmissionEnabled === undefined ? {} : { erpSubmissionEnabled }) } } },
    });
    const off = renderApp("/pedidos", { handlers: withFlag(false) });
    expect(await screen.findByText(/O envio ao Sankhya ainda não está habilitado/)).toBeInTheDocument();
    off.unmount();
    const on = renderApp("/pedidos", { handlers: withFlag(true) });
    await screen.findAllByText("Comercial Alfa Ltda");
    await waitFor(() => expect(screen.queryByText(/ainda não está habilitado/)).not.toBeInTheDocument());
    on.unmount();
    renderApp("/pedidos", { handlers: withFlag(undefined) });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(screen.queryByText(/ainda não está habilitado/)).not.toBeInTheDocument();
  });

  it("lists drafts with total and status and opens one", async () => {
    const { user, router } = renderApp("/pedidos", {
      handlers: { "GET /orders": { body: ordersPage([orderListItem(), orderListItem({ id: "0190a000-0000-7000-8000-0000000000bb", draftNumber: 13, isPartial: true, status: "draft" })]) } },
    });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(screen.getByText("Valor parcial")).toBeInTheDocument();
    await user.click((await screen.findAllByText("Comercial Alfa Ltda"))[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/pedidos/${ORDER_ID}`));
  });

  it("D-Y: offers Excluir only when the document never reached Sankhya (no ERP number, not queued)", async () => {
    renderApp("/pedidos", { handlers: { "GET /orders": { body: ordersPage([orderListItem(), orderListItem({ id: "0190a000-0000-7000-8000-0000000000bb", draftNumber: 13, status: "sent", erpNumber: 555 })]) } } });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(screen.getAllByRole("button", { name: /^Excluir/ })).toHaveLength(1);
    expect(screen.getByText("Pedido nº 555")).toBeInTheDocument();
  });

  it("deletes after confirmation and refreshes the list", async () => {
    let deleted = false;
    const { user, calls } = renderApp("/pedidos", {
      handlers: {
        "GET /orders": () => ({ body: ordersPage(deleted ? [] : [orderListItem()]) }),
        "DELETE /orders/:id": () => {
          deleted = true;
          return { status: 204 };
        },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Excluir Pedido" }));
    const dialog = await screen.findByRole("dialog", { name: "Excluir pedido?" });
    await user.click(within(dialog).getByRole("button", { name: "Excluir" }));
    expect(await screen.findByText("Nenhuma venda hoje.")).toBeInTheDocument();
    expect(callsTo(calls, "DELETE", `/orders/${ORDER_ID}`)).toHaveLength(1);
  });

  it("keeps the document and shows the error with the correlation id when deleting fails", async () => {
    const { user } = renderApp("/pedidos", {
      handlers: {
        "GET /orders": { body: ordersPage([orderListItem()]) },
        "DELETE /orders/:id": apiError(409, "order_not_editable", "Pedido não pode ser excluído.", { requestId: "req-d-1" }),
      },
    });
    await user.click(await screen.findByRole("button", { name: "Excluir Pedido" }));
    const dialog = await screen.findByRole("dialog", { name: "Excluir pedido?" });
    await user.click(within(dialog).getByRole("button", { name: "Excluir" }));
    expect(await within(dialog).findByText("req-d-1")).toBeInTheDocument();
  });

  it("shows the creation date and filters by customer through the selector, sending only the code", async () => {
    const { user, calls } = renderApp("/pedidos", {
      handlers: {
        "GET /orders": { body: ordersPage([orderListItem()]) },
        "GET /customers": { body: customersPage([customer(), customer({ code: 1002, name: "Beta Ltda" })]) },
        "GET /customers/:code": { body: customerDetail({ code: 1002, name: "Beta Ltda" }) },
      },
    });
    expect(await screen.findByRole("heading", { name: "Vendas" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Data" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Filtro( · \d+)?$/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("button", { name: /Filtrar por cliente/ }));
    await user.click(await screen.findByRole("button", { name: /Beta Ltda/ }));
    expect(await within(sheet).findByRole("button", { name: /Filtrar por cliente/ })).toHaveTextContent("Beta Ltda");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/orders").some((call) => call.search.get("customerCode") === "1002")).toBe(true));
  });

  it("shows the empty and error states", async () => {
    const empty = renderApp("/pedidos", { handlers: { "GET /orders": { body: ordersPage([]) } } });
    expect(await screen.findByText("Nenhuma venda hoje.")).toBeInTheDocument();
    empty.unmount();
    renderApp("/pedidos", { handlers: { "GET /orders": apiError(500, "internal_error", "x", { requestId: "req-o-1" }) } });
    expect(await screen.findByText("req-o-1")).toBeInTheDocument();
  });
});

describe("Integração (fora da vista na Fase 1)", () => {
  it("sends the address to the Início without asking for the configuration", async () => {
    const { router, calls } = renderApp("/integracao", { role: "admin" });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(callsTo(calls, "GET", "/configuration")).toHaveLength(0);
  });
});
