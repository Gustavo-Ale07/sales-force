import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRefreshCooldowns } from "../lib/realtime";
import { ORDER_ID, customer, customerDetail, customersPage, orderDetail, orderListItem, ordersPage, product, productsPage } from "../test/fixtures";
import { renderApp } from "../test/harness";

/** RT-1: an open order and the Vendas list follow Sankhya by themselves (no leave/re-enter, no pull to refresh). */

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

const stageOf = (code: "received" | "in_dispatch") =>
  ({
    stage: code,
    label: code === "received" ? "Recebido" : "Na expedição",
    pendingSector: null,
    nunota: 5001,
    invoiceNumber: null,
    updatedAt: "2026-11-23T14:00:00.000Z",
    checkedAt: "2026-11-23T15:30:00.000Z",
    readError: null,
  }) as const;

const base = {
  "GET /products": { body: productsPage([product()]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  "POST /orders/:id/refresh": { status: 202, body: { accepted: true } },
};

type Call = { method: string; path: string };
const posts = (calls: Call[]) => calls.filter((call) => call.method === "POST" && call.path === `/orders/${ORDER_ID}/refresh`).length;
const detailReads = (calls: Call[]) => calls.filter((call) => call.method === "GET" && call.path === `/orders/${ORDER_ID}`).length;
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  resetRefreshCooldowns();
  setVisibility("visible");
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("RT-1: telas abertas se atualizam sozinhas", () => {
  it("o detalhe pede a leitura ao servidor a cada ~15 s e mostra a etapa nova sem ação do usuário", async () => {
    let current: "received" | "in_dispatch" = "received";
    const { calls } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: { ...base, "GET /orders/:id": () => ({ body: orderDetail({ status: "sent", erpNumber: 5001, erpStage: stageOf(current) }) }) },
    });
    const region = await screen.findByRole("region", { name: "Situação no Sankhya" });
    expect(region).toHaveTextContent("Situação no Sankhya: Recebido");
    const before = posts(calls);
    current = "in_dispatch";
    await advance(16_000);
    await waitFor(() => expect(screen.getByRole("region", { name: "Situação no Sankhya" })).toHaveTextContent("Situação no Sankhya: Na expedição"));
    expect(posts(calls)).toBeGreaterThan(before);
  });

  it("com a aba oculta não pede leitura nem relê o detalhe", async () => {
    const { calls } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: { ...base, "GET /orders/:id": { body: orderDetail({ status: "sent", erpNumber: 5001, erpStage: stageOf("received") }) } },
    });
    await screen.findByRole("region", { name: "Situação no Sankhya" });
    act(() => setVisibility("hidden"));
    const posted = posts(calls);
    const reads = detailReads(calls);
    await advance(46_000);
    expect(posts(calls)).toBe(posted);
    expect(detailReads(calls)).toBe(reads);
  });

  it("404 na releitura: aviso curto e volta para a lista de Vendas", { timeout: 20_000 }, async () => {
    let gone = false;
    const { router } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: {
        ...base,
        "GET /orders": { body: ordersPage([]) },
        "GET /orders/:id": () => (gone ? { status: 404, body: { code: "not_found", message: "x" } } : { body: orderDetail({ status: "sent", erpNumber: 5001, erpStage: stageOf("received") }) }),
      },
    });
    await screen.findByRole("region", { name: "Situação no Sankhya" });
    gone = true;
    await advance(16_000);
    await waitFor(() => expect(router.state.location.pathname).toBe("/pedidos"));
    expect((await screen.findAllByText("Este pedido foi excluído no Sankhya")).length).toBeGreaterThan(0);
  });

  it("a lista de Vendas relê a cada ~30 s mantendo os filtros", async () => {
    const { calls } = renderApp("/pedidos?search=balao", {
      handlers: { ...base, "GET /orders": { body: ordersPage([orderListItem()]) } },
    });
    const reads = () => calls.filter((call) => call.method === "GET" && call.path === "/orders") as (Call & { search: URLSearchParams })[];
    await waitFor(() => expect(reads().length).toBeGreaterThan(0));
    const before = reads().length;
    await advance(31_000);
    await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    expect(reads().every((call) => call.search.get("search") === "balao")).toBe(true);
  });

  it("o editor mantém o texto digitado quando a releitura muda a situação, e avisa", async () => {
    let status: "draft" | "sent" = "draft";
    const { user } = renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: { ...base, "GET /orders/:id": () => ({ body: orderDetail({ status, version: status === "draft" ? 1 : 2, ...(status === "sent" ? { erpNumber: 5001 } : {}) }) }) },
    });
    const field = await screen.findByLabelText(/^Quantidade de /);
    await user.clear(field);
    await user.type(field, "7");
    status = "sent";
    await advance(16_000);
    expect(await screen.findByText("O pedido mudou de situação")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Quantidade de /)).toHaveValue("7");
  });
});
