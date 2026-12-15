import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { todayInSaoPaulo } from "../lib/period-presets";
import { asDate, asIntList } from "../lib/search-params";
import { MAX_ORDER_PRODUCTS, parseOrdersSearch } from "../lib/route-search";
import { customer, customerDetail, customersPage, orderListItem, ordersPage, priceContext, product, productDetail, productsPage } from "../test/fixtures";
import { callsTo, renderApp, type Handlers } from "../test/harness";

const CABO = product({ code: 12, description: "CABO FLEXIVEL 2,5 MM", reference: "CB-25" });
const BALAO = product({ code: 34, description: "BALAO LATEX 9 POL", reference: "BL-09" });

const handlers = (overrides: Handlers = {}): Handlers => ({
  "GET /orders": { body: ordersPage([orderListItem()]) },
  "GET /customers": { body: customersPage([customer(), customer({ code: 1002, name: "Beta Ltda" })]) },
  "GET /customers/:code": { body: customerDetail({ code: 1002, name: "Beta Ltda" }) },
  "GET /products": { body: productsPage([CABO, BALAO]) },
  "GET /products/:code": (request, params) => ({ body: productDetail(params["code"] === "34" ? { code: 34, description: BALAO.description } : { code: 12, description: CABO.description }) }),
  ...overrides,
});

const lastOrdersCall = (calls: ReturnType<typeof renderApp>["calls"]) => callsTo(calls, "GET", "/orders").at(-1)?.search;

/** Opens the "Filtro" sheet, picks each [field, option] in its select and applies. */
async function chooseInSheet(user: ReturnType<typeof renderApp>["user"], ...picks: [string, string][]) {
  await user.click(screen.getByRole("button", { name: /^Filtro( · \d+)?$/ }));
  const sheet = await screen.findByRole("dialog", { name: "Filtro" });
  for (const [field, label] of picks) {
    await user.click(within(sheet).getByRole("combobox", { name: field }));
    await user.click(await screen.findByRole("option", { name: label }));
  }
  await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
}

const FILTRO = /^Filtro( · \d+)?$/;

/** Opens the "Filtro" sheet and returns it. */
async function openSheet(user: ReturnType<typeof renderApp>["user"]) {
  await user.click(screen.getByRole("button", { name: FILTRO }));
  return screen.findByRole("dialog", { name: "Filtro" });
}

const applyButton = (sheet: HTMLElement) => within(sheet).getByRole("button", { name: "Aplicar" });

const longDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Opens the calendar of the date field `label` and clicks the day `iso`, paging months as needed. */
async function pickDate(user: ReturnType<typeof renderApp>["user"], sheet: HTMLElement, label: string, iso: string) {
  await user.click(within(sheet).getByRole("button", { name: label }));
  const dayName = longDate.format(new Date(`${iso}T00:00:00Z`));
  const dayButton = () => screen.queryByRole("button", { name: new RegExp(`^${dayName}( \\(hoje\\))?$`) });
  if (dayButton() === null) {
    // the calendar opens on the field's month (or today's): PageUp/PageDown move a month each, faster than clicking
    const shown = document.querySelector<HTMLElement>("button[data-date]")!.dataset["date"]!;
    const months = (Number(iso.slice(0, 4)) - Number(shown.slice(0, 4))) * 12 + Number(iso.slice(5, 7)) - Number(shown.slice(5, 7));
    await user.keyboard((months < 0 ? "{PageUp}" : "{PageDown}").repeat(Math.abs(months)));
  }
  await user.click(dayButton()!);
}

const today = () => todayInSaoPaulo();

/** Inside the open sheet: opens the products picker, ticks the given products by name and confirms the picker. */
async function pickProducts(user: ReturnType<typeof renderApp>["user"], sheet: HTMLElement, ...names: RegExp[]) {
  await user.click(within(sheet).getByRole("button", { name: "Filtrar por produtos" }));
  for (const name of names) await user.click(await screen.findByRole("checkbox", { name }));
  await user.click(screen.getByRole("button", { name: "Aplicar filtro" }));
}

describe("Vendas: filtros comerciais", () => {
  it("there is no visible filter bar, tab or loose selector outside the Filtro: only the search box and one Filtro button", async () => {
    renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(screen.queryByRole("group", { name: "Filtros de pedidos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("search", { name: "Filtros de pedidos" })).not.toBeInTheDocument();
    for (const name of ["Filtrar por cliente", "Filtrar por produtos"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    for (const name of ["Data usada no período", "Data inicial", "Data final"]) expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Buscar pedidos por descrição do produto" })).not.toBeInTheDocument();
    for (const role of ["tab", "tablist", "radio"] as const) expect(screen.queryByRole(role)).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Buscar venda" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: FILTRO })).toHaveLength(1);
  });

  it("the Filtro holds Situação, Cliente, Período and Produto (and Pedidos)", async () => {
    const { user } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    for (const heading of ["Pedidos", "Situação", "Cliente", "Período", "Produtos", "Descrição do produto"]) expect(within(sheet).getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Filtrar por cliente" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Filtrar por produtos" })).toBeInTheDocument();
  });

  it("period: sends the dates as typed, keeps them in the URL and shows a chip; the date field can be switched", async () => {
    const { calls, router, user } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("combobox", { name: "Período" }));
    await user.click(await screen.findByRole("option", { name: "Escolher datas" }));
    await pickDate(user, sheet, "Data inicial", "2026-03-01");
    await pickDate(user, sheet, "Data final", "2026-03-31");
    // nothing is applied before "Aplicar": the list is still on today
    expect(lastOrdersCall(calls)?.get("from")).toBe(today());
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("from")).toBe("2026-03-01"));
    expect(lastOrdersCall(calls)?.get("to")).toBe("2026-03-31");
    expect(lastOrdersCall(calls)?.get("dateField")).toBeNull();
    expect(router.state.location.search).toMatchObject({ from: "2026-03-01", to: "2026-03-31" });
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();

    const again = await openSheet(user);
    await user.click(within(again).getByRole("combobox", { name: "Data usada no período" }));
    await user.click(await screen.findByRole("option", { name: "Última atualização" }));
    await user.click(applyButton(again));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("dateField")).toBe("updatedAt"));
  });

  it("period: the end date cannot be before the start (those days are disabled); a start moved after the end pushes the end", async () => {
    const ctx = renderApp("/pedidos?from=2026-03-10&to=2026-03-20", { handlers: handlers() });
    const { calls } = ctx;
    await screen.findAllByText("Comercial Alfa Ltda");
    const { user } = ctx;
    const sheet = await openSheet(user);
    const before = callsTo(calls, "GET", "/orders").length;
    expect(within(sheet).getByRole("button", { name: "Data inicial" })).toHaveTextContent("10/03/2026");
    expect(within(sheet).getByRole("button", { name: "Data final" })).toHaveTextContent("20/03/2026");
    await user.click(within(sheet).getByRole("button", { name: "Data final" }));
    expect(await screen.findByRole("button", { name: "9 de março de 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "10 de março de 2026" })).toBeEnabled();
    await user.keyboard("{Escape}");
    await pickDate(user, sheet, "Data inicial", "2026-03-25");
    expect(within(sheet).getByRole("button", { name: "Data final" })).toHaveTextContent("25/03/2026");
    // nothing is applied before "Aplicar"
    expect(callsTo(calls, "GET", "/orders").length).toBe(before);
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("to")).toBe("2026-03-25"));
    expect(lastOrdersCall(calls)?.get("from")).toBe("2026-03-25");
  });

  it("period: a single day (from = to) and a range of different days both go to the API, both ends included", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    let sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("combobox", { name: "Período" }));
    await user.click(await screen.findByRole("option", { name: "Escolher datas" }));
    await pickDate(user, sheet, "Data inicial", "2026-03-10");
    await pickDate(user, sheet, "Data final", "2026-03-10");
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("from")).toBe("2026-03-10"));
    expect(lastOrdersCall(calls)?.get("to")).toBe("2026-03-10");

    sheet = await openSheet(user);
    await pickDate(user, sheet, "Data final", "2026-03-12");
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("to")).toBe("2026-03-12"));
    expect(lastOrdersCall(calls)?.get("from")).toBe("2026-03-10");
    expect(router.state.location.search).toMatchObject({ from: "2026-03-10", to: "2026-03-12" });
  });

  it("period: 'Escolher datas' shows De and Até; the label 'Personalizado' is gone", async () => {
    const { user } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    expect(within(sheet).queryByRole("button", { name: "Data inicial" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("combobox", { name: "Período" }));
    expect(screen.queryByRole("option", { name: "Personalizado" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "Escolher datas" }));
    expect(within(sheet).getByRole("heading", { name: "De" })).toBeInTheDocument();
    expect(within(sheet).getByRole("heading", { name: "Até" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Data inicial" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Data final" })).toBeInTheDocument();
  });

  it("customer: sends only the code and shows the name in a chip that can be removed", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: /Filtrar por cliente/ }));
    await user.click(await screen.findByRole("button", { name: /Beta Ltda/ }));
    // nothing is applied before "Aplicar"
    expect(lastOrdersCall(calls)?.get("customerCode")).toBeNull();
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("customerCode")).toBe("1002"));
    expect(router.state.location.search).toMatchObject({ customerCode: 1002 });
    const again = await openSheet(user);
    await user.click(await within(again).findByRole("button", { name: "Remover cliente" }));
    await user.click(applyButton(again));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("customerCode")).toBeNull());
    expect(router.state.location.search).not.toHaveProperty("customerCode");
  });

  it("single product: picked from the search list, sent as productCodes, shown as a chip with code and name", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const first = await openSheet(user);
    await pickProducts(user, first, /Selecionar CABO FLEXIVEL/i);
    // nothing is applied before "Aplicar" of the Filtro
    expect(lastOrdersCall(calls)?.get("productCodes")).toBeNull();
    await user.click(applyButton(first));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productCodes")).toBe("12"));
    expect(lastOrdersCall(calls)?.get("productMatch")).toBeNull();
    expect(router.state.location.search).toMatchObject({ products: [12] });
    // one product: the "any / all" choice is not offered in the Filtro sheet
    const sheet = await openSheet(user);
    expect(within(sheet).getByRole("button", { name: "Filtrar por produtos" })).toHaveTextContent("1 produto selecionado");
    expect(within(sheet).queryByText("Correspondência dos produtos")).not.toBeInTheDocument();
  });

  it("several products: 'any' by default, 'all' on request, and each chip removes only its product", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const first = await openSheet(user);
    await pickProducts(user, first, /Selecionar CABO FLEXIVEL/i, /Selecionar BALAO LATEX/i);
    await user.click(applyButton(first));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productCodes")).toBe("12,34"));
    expect(lastOrdersCall(calls)?.get("productMatch")).toBeNull();

    const sheet = await openSheet(user);
    const matchField = within(sheet).getByRole("combobox", { name: "Correspondência dos produtos" });
    expect(matchField).toHaveTextContent("Qualquer selecionado");
    await user.click(matchField);
    await user.click(await screen.findByRole("option", { name: "Todos selecionados" }));
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productMatch")).toBe("all"));
    expect(lastOrdersCall(calls)?.get("productCodes")).toBe("12,34");
    expect(router.state.location.search).toMatchObject({ products: [12, 34], productMatch: "all" });
    expect(screen.getByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();
  });

  it("the product search box queries the catalog by name, code or reference", async () => {
    const { user, calls } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Filtrar por produtos" }));
    await user.type(await screen.findByRole("searchbox", { name: "Buscar produto para o filtro" }), "CB-25");
    await waitFor(() => expect(callsTo(calls, "GET", "/products").some((call) => call.search.get("search") === "CB-25")).toBe(true));
  });

  it("the selection survives a new search and a page change, and Cancelar discards it", async () => {
    const { user, calls } = renderApp("/pedidos", {
      handlers: handlers({ "GET /products": (request) => ({ body: request.search.get("search") === "balao" ? productsPage([BALAO]) : productsPage([CABO, BALAO], priceContext, 25) }) }),
    });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Filtrar por produtos" }));
    await user.click(await screen.findByRole("checkbox", { name: /Selecionar CABO FLEXIVEL/i }));
    await user.click(screen.getByRole("button", { name: "Próxima página" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/products").some((call) => call.search.get("page") === "2")).toBe(true));
    await user.type(screen.getByRole("searchbox", { name: "Buscar produto para o filtro" }), "balao");
    await user.click(await screen.findByRole("checkbox", { name: /Selecionar BALAO LATEX/i }));
    expect(screen.getByText("2 de 20 selecionados.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(lastOrdersCall(calls)?.get("productCodes")).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Filtrar por produtos" })).toHaveTextContent("Todos os produtos");
  });

  it("the rule for several products is chosen explicitly in the dialog and applied with the products", async () => {
    const { user, calls } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Filtrar por produtos" }));
    await user.click(await screen.findByRole("checkbox", { name: /Selecionar CABO FLEXIVEL/i }));
    // one product: there is nothing to combine yet
    expect(screen.queryByRole("combobox", { name: "Correspondência dos produtos selecionados" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("checkbox", { name: /Selecionar BALAO LATEX/i }));
    const choice = await screen.findByRole("combobox", { name: "Correspondência dos produtos selecionados" });
    expect(choice).toHaveTextContent("Qualquer selecionado");
    await user.click(choice);
    await user.click(await screen.findByRole("option", { name: "Todos selecionados" }));
    await user.click(screen.getByRole("button", { name: "Aplicar filtro" }));
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productMatch")).toBe("all"));
    expect(lastOrdersCall(calls)?.get("productCodes")).toBe("12,34");
  });

  it("the group narrows the product list; \"Limpar seleção\" then Aplicar filtro removes the product filter", async () => {
    const { user, calls } = renderApp("/pedidos?products=%5B12%5D", {
      handlers: handlers({ "GET /product-groups": { body: { items: [{ code: 7, name: "Cabos", parentCode: null, degree: 1, hasChildren: false }], hierarchical: true, hasUngrouped: false } } }),
    });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Filtrar por produtos" }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Grupo dos produtos do filtro" }), "7");
    await waitFor(() => expect(callsTo(calls, "GET", "/products").some((call) => call.search.get("group") === "7")).toBe(true));
    await user.click(screen.getByRole("button", { name: "Limpar seleção" }));
    await user.click(screen.getByRole("button", { name: "Aplicar filtro" }));
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productCodes")).toBeNull());
  });

  it("description of the product: typed text goes to the API as productSearch, shows a chip and can be removed", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    await user.type(within(sheet).getByRole("searchbox", { name: "Buscar pedidos por descrição do produto" }), "cabo flex");
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productSearch")).toBe("cabo flex"));
    expect(router.state.location.search).toMatchObject({ productSearch: "cabo flex" });
    const again = await openSheet(user);
    await user.clear(within(again).getByRole("searchbox", { name: "Buscar pedidos por descrição do produto" }));
    await user.click(applyButton(again));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productSearch")).toBeNull());
    expect(router.state.location.search).not.toHaveProperty("productSearch");
  });

  it("the Situação filter of the sent orders offers \"Aguardando liberação\" and sends stage=awaiting_release (owner 2026-12-03)", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers(), role: "manager" });
    await screen.findAllByText("Comercial Alfa Ltda");
    await chooseInSheet(user, ["Pedidos", "Enviados"], ["Situação", "Aguardando liberação"]);
    await waitFor(() => expect(lastOrdersCall(calls)?.get("stages")).toBe("awaiting_release"));
    expect(router.state.location.search).toMatchObject({ stages: ["awaiting_release"], group: "sent" });
  });

  it("Situação is in the Filtro already in \"Todos\" and takes several marks, sent and not sent together (owner 2026-12-09)", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers(), role: "manager" });
    await screen.findAllByText("Comercial Alfa Ltda");
    const sheet = await openSheet(user);
    expect(within(sheet).getByRole("combobox", { name: "Situação" })).toBeInTheDocument();
    await user.click(within(sheet).getByRole("combobox", { name: "Situação" }));
    await user.click(await screen.findByRole("option", { name: "Salvo" }));
    await user.click(await screen.findByRole("option", { name: "Aguardando liberação" }));
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("statuses")).toBe("draft"));
    expect(lastOrdersCall(calls)?.get("stages")).toBe("awaiting_release");
    expect(router.state.location.search).toMatchObject({ statuses: ["draft"], stages: ["awaiting_release"] });
  });

  it("combined filters: every one goes to the API together, page resets to 1 and 'Limpar filtros' clears them all", async () => {
    const { user, calls, router } = renderApp("/pedidos?page=3&pageSize=50", {
      handlers: handlers({ "GET /orders": { body: { ...ordersPage([orderListItem()], 195), page: 3, pageSize: 50 } } }),
    });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(lastOrdersCall(calls)?.get("page")).toBe("3");

    await chooseInSheet(user, ["Pedidos", "Não enviados"], ["Situação", "Salvo"]);
    await waitFor(() => expect(lastOrdersCall(calls)?.get("statuses")).toBe("draft"));
    expect(lastOrdersCall(calls)?.get("page")).toBe("1");

    const combined = await openSheet(user);
    await user.click(within(combined).getByRole("combobox", { name: "Período" }));
    await user.click(await screen.findByRole("option", { name: "Escolher datas" }));
    await pickDate(user, combined, "Data inicial", "2026-03-01");
    await pickProducts(user, combined, /Selecionar CABO FLEXIVEL/i);
    await user.click(within(combined).getByRole("button", { name: /Filtrar por cliente/ }));
    await user.click(await screen.findByRole("button", { name: /Beta Ltda/ }));
    await user.click(applyButton(combined));

    await waitFor(() => {
      const search = lastOrdersCall(calls);
      expect(search?.get("statuses")).toBe("draft");
      expect(search?.get("from")).toBe("2026-03-01");
      expect(search?.get("productCodes")).toBe("12");
      expect(search?.get("customerCode")).toBe("1002");
      expect(search?.get("pageSize")).toBe("50");
    });

    expect(screen.getByRole("button", { name: "Filtro · 5" })).toBeInTheDocument();
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Limpar" }));
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => {
      const search = lastOrdersCall(calls);
      expect(search?.get("status")).toBeNull();
      expect(search?.get("from")).toBe(today());
      expect(search?.get("to")).toBe(today());
    });
    // the page size the user chose survives the clearing
    expect(router.state.location.search).toMatchObject({ pageSize: 50 });
  });

  it("URL persistence: a link with every filter reproduces the same query, and controls", async () => {
    const { calls, user } = renderApp(
      `/pedidos?${new URLSearchParams({ search: "12", status: "draft", customerCode: "1002", from: "2026-03-01", to: "2026-03-31", dateField: "updatedAt", products: "[12,34]", productMatch: "all", productSearch: "cabo" })}`,
      { handlers: handlers() },
    );
    await screen.findAllByText("Comercial Alfa Ltda");
    const search = callsTo(calls, "GET", "/orders")[0]!.search;
    expect(search.get("search")).toBe("12");
    expect(search.get("statuses")).toBe("draft");
    expect(search.get("customerCode")).toBe("1002");
    expect(search.get("from")).toBe("2026-03-01");
    expect(search.get("to")).toBe("2026-03-31");
    expect(search.get("dateField")).toBe("updatedAt");
    expect(search.get("productCodes")).toBe("12,34");
    expect(search.get("productMatch")).toBe("all");
    expect(search.get("productSearch")).toBe("cabo");

    // Pedidos + Situação (Salvo), Cliente, the custom period and Produtos are all in the Filtro sheet
    expect(screen.getByRole("button", { name: "Filtro · 5" })).toBeInTheDocument();
    const sheet = await openSheet(user);
    expect(within(sheet).getByRole("button", { name: "Data inicial" })).toHaveTextContent("01/03/2026");
    expect(within(sheet).getByRole("button", { name: "Data final" })).toHaveTextContent("31/03/2026");
    expect(within(sheet).getByRole("combobox", { name: "Data usada no período" })).toHaveTextContent("Última atualização");
    expect(within(sheet).getByRole("button", { name: "Filtrar por produtos" })).toHaveTextContent("2 produtos selecionados");
    expect(within(sheet).getByRole("searchbox", { name: "Buscar pedidos por descrição do produto" })).toHaveValue("cabo");
    expect(within(sheet).getByRole("combobox", { name: "Situação" })).toHaveTextContent("Salvo");
    expect(within(sheet).getByRole("combobox", { name: "Correspondência dos produtos" })).toHaveTextContent("Todos selecionados");
  });

  it("pagination keeps every filter and changes only the page", async () => {
    const { user, calls, router } = renderApp("/pedidos?status=draft&from=2026-03-01&products=%5B12%5D", {
      handlers: handlers({ "GET /orders": { body: ordersPage([orderListItem()], 60) } }),
    });
    await screen.findAllByText("Comercial Alfa Ltda");
    await user.click(screen.getByRole("button", { name: "Próxima página" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("page")).toBe("2"));
    const search = lastOrdersCall(calls);
    expect(search?.get("statuses")).toBe("draft");
    expect(search?.get("from")).toBe("2026-03-01");
    expect(search?.get("productCodes")).toBe("12");
    expect(router.state.location.search).toMatchObject({ page: 2, statuses: ["draft"], from: "2026-03-01", products: [12] });
  });

  it("empty result with filters: says nothing was found and offers to clear them", async () => {
    const { user, calls } = renderApp("/pedidos?from=2026-03-01&products=%5B12%5D", { handlers: handlers({ "GET /orders": { body: ordersPage([]) } }) });
    expect(await screen.findByText("Nenhuma venda encontrada com esses filtros.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma venda enviada ainda.")).not.toBeInTheDocument();
    const empty = screen.getByText("Nenhuma venda encontrada com esses filtros.").closest("td")!;
    await user.click(within(empty).getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("productCodes")).toBeNull());
    expect(lastOrdersCall(calls)?.get("from")).toBe(today());
  });

  it("shows a glance of the items in each order", async () => {
    renderApp("/pedidos", {
      handlers: handlers({ "GET /orders": { body: ordersPage([orderListItem({ itemCount: 5, itemPreview: ["Cabo flexível", "Balão látex", "Fita isolante"] })]) } }),
    });
    expect(await screen.findByText("Cabo flexível · Balão látex · Fita isolante · +2")).toBeInTheDocument();
  });

  it("an invalid or contradictory link degrades to the filters that make sense", async () => {
    const { calls } = renderApp("/pedidos?from=2026-13-40&to=2026-03-01&products=%5B%22x%22%5D&productMatch=some&dateField=deletedAt", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const search = callsTo(calls, "GET", "/orders")[0]!.search;
    // the valid end date stays (no start to contradict it); everything invalid is dropped
    expect(search.get("to")).toBe("2026-03-01");
    for (const key of ["from", "productCodes", "productMatch", "dateField"]) expect(search.get(key), key).toBeNull();
  });
});

describe("parsing of the Vendas URL", () => {
  it("asDate accepts only real calendar dates", () => {
    expect(asDate("2026-02-28")).toBe("2026-02-28");
    for (const bad of ["2026-02-30", "2026-13-01", "28/02/2026", "", "2026-2-1", 20260228, undefined, "1800-01-01", "2200-01-01"]) expect(asDate(bad), String(bad)).toBeUndefined();
  });

  it("asIntList accepts an array, a number or a comma list, deduplicates and caps", () => {
    expect(asIntList([12, 34, 12], 5)).toEqual([12, 34]);
    expect(asIntList("12,34", 5)).toEqual([12, 34]);
    expect(asIntList(7, 5)).toEqual([7]);
    expect(asIntList(["12", "x"], 5)).toEqual([12]);
    expect(asIntList(["x"], 5)).toBeUndefined();
    expect(asIntList([], 5)).toBeUndefined();
    expect(asIntList([1, 2, 3, 4, 5, 6], 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("parseOrdersSearch drops what would be inconsistent", () => {
    expect(parseOrdersSearch({ from: "2026-03-10", to: "2026-03-01" })).toEqual({ from: "2026-03-10" });
    expect(parseOrdersSearch({ dateField: "updatedAt" })).toEqual({});
    expect(parseOrdersSearch({ from: "2026-03-01", dateField: "createdAt" })).toEqual({ from: "2026-03-01" });
    expect(parseOrdersSearch({ from: "2026-03-01", dateField: "updatedAt" })).toEqual({ from: "2026-03-01", dateField: "updatedAt" });
    expect(parseOrdersSearch({ products: [12], productMatch: "all" })).toEqual({ products: [12] });
    expect(parseOrdersSearch({ products: [12, 34], productMatch: "all" })).toEqual({ products: [12, 34], productMatch: "all" });
    expect(parseOrdersSearch({ products: [12, 34], productMatch: "any" })).toEqual({ products: [12, 34] });
    expect(parseOrdersSearch({ products: Array.from({ length: MAX_ORDER_PRODUCTS + 3 }, (_, i) => i + 1) }).products).toHaveLength(MAX_ORDER_PRODUCTS);
  });
});

describe("Vendas: ordenação pelos cabeçalhos", () => {
  it.each([
    ["Cliente", "customer"],
    ["Data", "createdAt"],
    ["Situação", "stage"],
  ])("o menu de %s ordena por %s e o outro item inverte", async (header, field) => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    const [asc, desc] = header === "Data" ? ["Ordenar mais antiga", "Ordenar mais recente"] : ["Ordenar A → Z", "Ordenar Z → A"];
    await user.click(screen.getByRole("button", { name: header }));
    await user.click(await screen.findByRole("button", { name: asc }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("sort")).toBe(field));
    expect(router.state.location.search).toMatchObject({ sort: field });
    await user.click(screen.getByRole("button", { name: new RegExp(`^${header}`) }));
    await user.click(await screen.findByRole("button", { name: desc }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("sort")).toBe(`-${field}`));
    expect(router.state.location.search).toMatchObject({ sort: `-${field}` });
  });

  it("aceita os novos valores de ordenação na URL e descarta os desconhecidos", () => {
    for (const sort of ["customer", "-customer", "createdAt", "-createdAt", "stage", "-stage"]) expect(parseOrdersSearch({ sort }).sort).toBe(sort);
    expect(parseOrdersSearch({ sort: "-bogus" })).not.toHaveProperty("sort");
  });

  it("voltar de outra tela mantém ordenação e situações escolhidas", async () => {
    const { router, calls } = renderApp("/pedidos?group=unsent&statuses=%5B%22draft%22%2C%22queued%22%5D&sort=-stage", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(lastOrdersCall(calls)?.get("statuses")).toBe("draft,queued");
    expect(lastOrdersCall(calls)?.get("sort")).toBe("-stage");
    await router.navigate({ to: "/clientes" });
    router.history.back();
    await waitFor(() => expect(router.state.location.search).toMatchObject({ group: "unsent", statuses: ["draft", "queued"], sort: "-stage" }));
  });
});

describe("Vendas: Situação com várias escolhas", () => {
  it("vários não enviados vão como statuses e ficam na URL; a página volta a 1", async () => {
    const { user, calls, router } = renderApp("/pedidos?page=3", { handlers: handlers({ "GET /orders": { body: { ...ordersPage([orderListItem()], 195), page: 3, pageSize: 25 } } }) });
    await screen.findAllByText("Comercial Alfa Ltda");
    await chooseInSheet(user, ["Pedidos", "Não enviados"]);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("combobox", { name: "Situação" }));
    await user.click(await screen.findByRole("option", { name: "Salvo" }));
    await user.click(await screen.findByRole("option", { name: "Aguardando envio" }));
    await user.keyboard("{Escape}");
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("statuses")).toBe("draft,queued"));
    expect(lastOrdersCall(calls)?.get("page")).toBe("1");
    expect(lastOrdersCall(calls)?.has("status")).toBe(false);
    expect(router.state.location.search).toMatchObject({ group: "unsent", statuses: ["draft", "queued"] });
  });

  it("vários enviados vão como stages, incluindo awaiting_release", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    await chooseInSheet(user, ["Pedidos", "Enviados"]);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("combobox", { name: "Situação" }));
    await user.click(await screen.findByRole("option", { name: "Aguardando liberação" }));
    await user.click(await screen.findByRole("option", { name: "Faturado" }));
    await user.keyboard("{Escape}");
    await user.click(applyButton(sheet));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("stages")).toBe("awaiting_release,invoiced"));
    expect(router.state.location.search).toMatchObject({ group: "sent", stages: ["awaiting_release", "invoiced"] });
  });

  it("os parâmetros antigos status e stage continuam valendo, lidos como lista de um item", () => {
    expect(parseOrdersSearch({ status: "draft" })).toEqual({ group: "unsent", statuses: ["draft"] });
    expect(parseOrdersSearch({ stage: "invoiced" })).toEqual({ group: "sent", stages: ["invoiced"] });
    expect(parseOrdersSearch({ statuses: ["draft", "bogus", "queued"] }).statuses).toEqual(["draft", "queued"]);
    expect(parseOrdersSearch({ stages: "received,invoiced" }).stages).toEqual(["received", "invoiced"]);
  });

  it("um link com status antigo manda statuses à API e conta como filtro", async () => {
    const { calls } = renderApp("/pedidos?status=draft", { handlers: handlers() });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(lastOrdersCall(calls)?.get("statuses")).toBe("draft");
    expect(screen.getByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();
  });
});
