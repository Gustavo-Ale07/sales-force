import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { todayInSaoPaulo } from "../lib/period-presets";
import { parseOrdersSearch } from "../lib/route-search";
import { customer, customersPage, orderListItem, ordersPage } from "../test/fixtures";
import { callsTo, renderApp, type Handlers } from "../test/harness";

/** Vendas opens on "Hoje" for every profile; links with filters and the explicit "Todo o período" keep every period (owner 2026-12-14). */
const handlers: Handlers = {
  "GET /orders": { body: ordersPage([orderListItem()]) },
  "GET /customers": { body: customersPage([customer()]) },
};

const lastOrdersCall = (calls: ReturnType<typeof renderApp>["calls"]) => callsTo(calls, "GET", "/orders").at(-1)?.search;
const FILTRO = /^Filtro( · \d+)?$/;

describe("Vendas: período padrão Hoje", () => {
  it.each(["seller", "manager", "admin"] as const)("opens with from = to = today in the URL and in the API call (%s)", async (role) => {
    const today = todayInSaoPaulo();
    const { calls, router } = renderApp("/pedidos", { handlers, role });
    await screen.findAllByText("Comercial Alfa Ltda");
    // the very first list read is already today's: no unfiltered list is fetched before the URL is rewritten
    const first = callsTo(calls, "GET", "/orders")[0]!.search;
    expect(first.get("from")).toBe(today);
    expect(first.get("to")).toBe(today);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ from: today, to: today }));
    expect(router.state.location.search).not.toHaveProperty("period");
    expect(first.has("period")).toBe(false);
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();
  });

  it("the Período field shows Hoje", async () => {
    const { user } = renderApp("/pedidos", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    await user.click(screen.getByRole("button", { name: FILTRO }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(sheet).getByRole("combobox", { name: "Período" })).toHaveTextContent("Hoje");
  });

  it("'Todo o período' is written as period=all, loads without dates and survives a reload", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    await user.click(screen.getByRole("button", { name: FILTRO }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("combobox", { name: "Período" }));
    await user.click(await screen.findByRole("option", { name: "Todo o período" }));
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("from")).toBeNull());
    expect(lastOrdersCall(calls)?.get("to")).toBeNull();
    expect(lastOrdersCall(calls)?.has("period")).toBe(false);
    expect(router.state.location.search).toMatchObject({ period: "all" });
    expect(router.state.location.search).not.toHaveProperty("from");
    expect(screen.getByRole("button", { name: "Filtro" })).toBeInTheDocument();

    // "reload": the same address opened again does not bring today back
    const again = renderApp("/pedidos?period=all", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(callsTo(again.calls, "GET", "/orders").every((call) => !call.search.has("from") && !call.search.has("to"))).toBe(true);
    expect(again.router.state.location.search).toMatchObject({ period: "all" });
  });

  it("'Limpar' in the filter sheet goes back to Hoje, not to every period", async () => {
    const today = todayInSaoPaulo();
    const { user, calls } = renderApp("/pedidos?period=all&status=draft", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    await user.click(screen.getByRole("button", { name: FILTRO }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("button", { name: "Limpar" }));
    expect(within(sheet).getByRole("combobox", { name: "Período" })).toHaveTextContent("Hoje");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("from")).toBe(today));
    expect(lastOrdersCall(calls)?.get("to")).toBe(today);
    expect(lastOrdersCall(calls)?.get("statuses")).toBeNull();
  });

  it("'Limpar filtros' of the empty list goes back to Hoje", async () => {
    const today = todayInSaoPaulo();
    const { user, calls } = renderApp("/pedidos?customerCode=1001", { handlers: { ...handlers, "GET /orders": { body: ordersPage([]) } } });
    const empty = (await screen.findByText("Nenhuma venda encontrada com esses filtros.")).closest("td")!;
    await user.click(within(empty).getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("from")).toBe(today));
    expect(lastOrdersCall(calls)?.get("customerCode")).toBeNull();
  });

  it("an empty today says so and 'Ver todo o período' shows every period", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers: { ...handlers, "GET /orders": { body: ordersPage([]) } } });
    const empty = (await screen.findByText("Nenhuma venda hoje.")).closest("td")!;
    await user.click(within(empty).getByRole("button", { name: "Ver todo o período" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ period: "all" }));
    expect(lastOrdersCall(calls)?.has("from")).toBe(false);
  });

  it.each([
    ["customer link", "/pedidos?customerCode=1001", "customerCode"],
    ["dashboard queued link", "/pedidos?status=queued", "statuses"],
    ["dashboard send_error link", "/pedidos?stage=send_error", "stages"],
    ["search link", "/pedidos?search=alfa", "search"],
  ])("a %s does not get the default period", async (_name, url, param) => {
    const { calls, router } = renderApp(url, { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(callsTo(calls, "GET", "/orders").every((call) => !call.search.has("from") && !call.search.has("to"))).toBe(true);
    expect(lastOrdersCall(calls)?.has(param)).toBe(true);
    expect(router.state.location.search).not.toHaveProperty("from");
  });

  it("removing the only filter of a link keeps every period (no fall back to today)", async () => {
    const { user, calls, router } = renderApp("/pedidos?search=alfa", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    await user.clear(screen.getByRole("searchbox", { name: "Buscar venda" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ period: "all" }));
    expect(lastOrdersCall(calls)?.has("from")).toBe(false);
  });

  it("an address with from/to keeps that period on reload", async () => {
    const { calls, router } = renderApp("/pedidos?from=2026-03-01&to=2026-03-05", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(lastOrdersCall(calls)?.get("from")).toBe("2026-03-01");
    expect(lastOrdersCall(calls)?.get("to")).toBe("2026-03-05");
    expect(router.state.location.search).toMatchObject({ from: "2026-03-01", to: "2026-03-05" });
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();
  });
});

describe("parsing of period=all", () => {
  it("is kept only without dates and only with the value 'all'", () => {
    expect(parseOrdersSearch({ period: "all" })).toEqual({ period: "all" });
    expect(parseOrdersSearch({ period: "all", from: "2026-03-01" })).toEqual({ from: "2026-03-01" });
    expect(parseOrdersSearch({ period: "today" })).toEqual({});
    expect(parseOrdersSearch({ period: 1 })).toEqual({});
  });
});
