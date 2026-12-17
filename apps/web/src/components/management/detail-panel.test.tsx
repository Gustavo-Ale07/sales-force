import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { account } from "../../test/fixtures";
import { apiError, callsTo, renderApp, type Handlers } from "../../test/harness";

afterEach(cleanup);

type Detail = ApiSchema<"ManagementDetail">;
type Item = ApiSchema<"ManagementDetailItem">;

const ORDER = "0190a000-0000-7000-8000-000000000001";

const figures = {
  goal: "100000.00",
  week: "1500.00",
  invoiced: "60000.00",
  openOrders: "10000.00",
  total: "70000.00",
  previousBalance: "500.00",
  monthSales: "69500.00",
  missing: "30000.00",
  invoicedPercent: "60.0",
  openPercent: "10.0",
  missingPercent: "30.0",
  totalPercent: "70.0",
  attainedPercent: "69.5",
};

const month = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  weekStart: "2026-11-30",
  referenceDate: "2026-11-30",
  total: figures,
  groups: [{ code: 3, name: "Televendas", figures }],
  groupOptions: [],
  supervisorOptions: [],
  sellers: [],
};

const item = (n: number, over: Partial<Item> = {}): Item => ({
  key: `doc-${n}`,
  kind: "document",
  number: 1000 + n,
  customerCode: n,
  customerName: `Cliente ${n}`,
  sellerName: "Vendedor Alfa",
  date: "2026-11-05",
  value: "100.00",
  orderId: null,
  ...over,
});

const detail = (card: Detail["card"], over: Partial<Detail> = {}): Detail => ({
  card,
  month: "2026-11",
  unit: "money",
  total: "60000.00",
  bySeller: [{ sellerCode: 1, name: "Vendedor Alfa", value: "60000.00" }],
  parts: [],
  items: [item(1, { orderId: ORDER }), item(2, { customerName: "Padaria São João" })],
  ...over,
});

const sum = detail("monthSales", {
  total: "69500.00",
  items: [],
  parts: [
    { card: "invoiced", value: "60000.00", sign: 1 },
    { card: "openOrders", value: "10000.00", sign: 1 },
    { card: "previousBalance", value: "500.00", sign: -1 },
  ],
});

const render = (path = "/gestao", handlers: Handlers = {}) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: {
          authenticated: true,
          authMode: "dev",
          account: { ...account, role: "manager", managementPanel: true },
          expiresAt: "2026-12-30T20:00:00.000Z",
        },
      },
      "GET /management/month": { body: month },
      "GET /management/detail": (request) => {
        const card = request.search.get("card") as Detail["card"];
        return { body: card === "monthSales" ? sum : detail(card) };
      },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };
const hit = (name: RegExp) => screen.findByRole("button", { name }, wait);

describe("Gestão: card detail panel", () => {
  it("opens from the card with the total and bars as received, and closing returns to the panel", async () => {
    const { user, calls, router } = render();
    await user.click(await hit(/^Detalhar Faturado em novembro/));
    const dialog = await screen.findByRole("dialog", { name: "Faturado em novembro (sem IPI)" }, wait);
    expect(await within(dialog).findByTestId("detail-total", undefined, wait)).toHaveTextContent("R$ 60.000,00");
    expect(within(dialog).getByRole("list", { name: "Por representante" })).toHaveTextContent("Vendedor AlfaR$ 60.000,00");
    const query = callsTo(calls, "GET", "/management/detail")[0]?.search;
    expect(query?.get("card")).toBe("invoiced");
    expect(query?.get("month")).toBe("2026-11");
    expect(router.state.location.search).toMatchObject({ detalhe: "invoiced" });
    await user.click(within(dialog).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), wait);
    expect(router.state.location.search).not.toHaveProperty("detalhe");
  }, 30_000);

  it("sends the group of a group card", async () => {
    const { user, calls } = render();
    await user.click(await hit(/^Detalhar Televendas/));
    await screen.findByRole("dialog", { name: "Faturado em novembro (sem IPI) · Televendas" }, wait);
    await waitFor(() => expect(callsTo(calls, "GET", "/management/detail")[0]?.search.get("group")).toBe("3"), wait);
  }, 30_000);

  it("searches number, customer and representative and links only rows with a target", async () => {
    const { user } = render("/gestao?detalhe=invoiced");
    const list = await screen.findByRole("list", { name: "Itens" }, wait);
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    expect(within(list).getByRole("link", { name: /1001/ })).toHaveAttribute("href", `/pedidos/${ORDER}`);
    const search = screen.getByRole("searchbox", { name: /Buscar/ });
    await user.type(search, "sao joao");
    expect(screen.getByRole("list", { name: "Itens" })).toHaveTextContent("Padaria São João");
    expect(within(screen.getByRole("list", { name: "Itens" })).getAllByRole("listitem")).toHaveLength(1);
    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("Nada encontrado")).toBeInTheDocument();
  }, 30_000);

  it("renders long lists in steps and searches all of them", async () => {
    const items = Array.from({ length: 60 }, (_, index) => item(index + 1));
    const { user } = render("/gestao?detalhe=invoiced", { "GET /management/detail": { body: detail("invoiced", { items }) } });
    const list = await screen.findByRole("list", { name: "Itens" }, wait);
    expect(within(list).getAllByRole("listitem")).toHaveLength(50);
    await user.click(screen.getByRole("button", { name: "Ver mais" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(60);
    await user.type(screen.getByRole("searchbox", { name: /Buscar/ }), "1060");
    expect(within(screen.getByRole("list", { name: "Itens" })).getAllByRole("listitem")).toHaveLength(1);
  }, 30_000);

  it("opens a line of the month sales and goes back", async () => {
    const { user } = render();
    await user.click(await hit(/^Detalhar Vendas de novembro/));
    const parts = await screen.findByRole("list", { name: "Composição" }, wait);
    expect(parts).toHaveTextContent("FaturadoR$ 60.000,00+Na empresaR$ 10.000,00−Saldo anteriorR$ 500,00");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    await user.click(within(parts).getByRole("button", { name: /Na empresa/ }));
    expect(await screen.findByRole("dialog", { name: "Pedidos na empresa" }, wait)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Vendas de novembro (sem IPI)" }));
    expect(await screen.findByRole("dialog", { name: "Vendas de novembro (sem IPI)" }, wait)).toBeInTheDocument();
  }, 30_000);

  it("follows the order link and shows the panel again on back", async () => {
    const { user, router } = render("/gestao?detalhe=invoiced");
    await user.click(await screen.findByRole("link", { name: /1001/ }, wait));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/pedidos/${ORDER}`), wait);
    // The lazy order page replaces the panel a moment after the URL changes.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), wait);
    router.history.back();
    expect(await screen.findByRole("dialog", { name: "Faturado em novembro (sem IPI)" }, wait)).toBeInTheDocument();
  }, 30_000);

  it("shows counts as integers, opens the customer and says when there is nothing", async () => {
    const customers = detail("atRisk", {
      unit: "count",
      total: "1412",
      bySeller: [{ sellerCode: 1, name: "Vendedor Alfa", value: "1412" }],
      items: [item(7, { kind: "customer", number: null, date: "2026-07" })],
    });
    render("/gestao?detalhe=atRisk", { "GET /management/detail": { body: customers } });
    expect(await screen.findByTestId("detail-total", undefined, wait)).toHaveTextContent(/^1\.412$/);
    const link = screen.getByRole("link", { name: /Cliente 7/ });
    expect(link).toHaveAttribute("href", "/clientes/7");
    expect(link).toHaveTextContent("07/2026");
    cleanup();
    render("/gestao?detalhe=stopped", { "GET /management/detail": { body: detail("stopped", { total: "0", unit: "count", bySeller: [], items: [] }) } });
    expect(await screen.findByText("Nada no período", undefined, wait)).toBeInTheDocument();
  }, 30_000);

  it("shows the error with a retry inside the panel", async () => {
    render("/gestao?detalhe=invoiced", { "GET /management/detail": apiError(500, "internal_error", "Falha") });
    const dialog = await screen.findByRole("dialog", undefined, wait);
    expect(await within(dialog).findByRole("button", { name: /Tentar/ }, wait)).toBeInTheDocument();
  }, 30_000);

  it("lists the products of Produtos vendidos with their own search", async () => {
    const product = item(1, { key: "p-1", kind: "product", label: "FITA AZUL", number: null, customerCode: null, customerName: null, sellerName: null, date: null });
    const { calls } = render("/gestao?detalhe=productsSold&detalheVendedor=1", {
      "GET /management/detail": { body: detail("productsSold", { unit: "count", total: "1", bySeller: [], items: [product] }) },
    });
    const dialog = await screen.findByRole("dialog", { name: "Produtos vendidos" }, wait);
    expect(await within(dialog).findByRole("list", { name: "Itens" }, wait)).toHaveTextContent("Fita AzulR$ 100,00");
    expect(within(dialog).getByRole("searchbox", { name: "Buscar produto" })).toBeInTheDocument();
    expect(callsTo(calls, "GET", "/management/detail")[0]?.search.get("seller")).toBe("1");
  }, 30_000);

  it("wraps long product names in up to two lines instead of truncating them", async () => {
    const label = "FORMA REDONDA ANTIADERENTE 30CM VERDE SALVIA";
    const product = item(1, { key: "p-1", kind: "product", label, number: null, customerCode: null, customerName: null, sellerName: null, date: null });
    render("/gestao?detalhe=productsSold&detalheVendedor=1", {
      "GET /management/detail": { body: detail("productsSold", { unit: "count", total: "1", bySeller: [], items: [product] }) },
    });
    const dialog = await screen.findByRole("dialog", { name: "Produtos vendidos" }, wait);
    const name = await within(dialog).findByText(/Verde Salvia/i, undefined, wait);
    expect(name).toHaveClass("line-clamp-2");
    expect(name).not.toHaveClass("truncate");
  }, 30_000);

  it("shows Performance as a percent with the average and the months", async () => {
    const months = ["2026-05", "2026-06"].map((date, index) =>
      item(index, { key: date, kind: "month", number: null, customerCode: null, customerName: null, sellerName: null, date }),
    );
    render("/gestao?detalhe=performance&detalheVendedor=1", {
      "GET /management/detail": { body: detail("performance", { unit: "percent", total: "-3.3", average: "200.00", bySeller: [], items: months }) },
    });
    const dialog = await screen.findByRole("dialog", { name: "Performance" }, wait);
    expect(await within(dialog).findByTestId("detail-total", undefined, wait)).toHaveTextContent("queda de3,3%");
    expect(dialog).toHaveTextContent("Média de 6 mesesR$ 200,00");
    expect(within(dialog).getByRole("list", { name: "Itens" })).toHaveTextContent("Maio de 2026R$ 100,00");
    expect(within(dialog).queryByRole("searchbox")).not.toBeInTheDocument();
  }, 30_000);
});
