import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ORDER_ID, customer, customerDetail, customersPage, orderDetail, orderEntryConfiguration, orderItem, ordersPage, productsPage } from "../test/fixtures";
import { apiError, callsTo, renderApp, type Handler, type Handlers, type MockRequest } from "../test/harness";

/**
 * Minimum order on the paths that create a document from another one (owner 2026-12-10): converting a quotation,
 * duplicating, repeating the last order and the customer link. "Avisar" asks and goes on only when confirmed; "Bloquear"
 * shows the message and creates nothing.
 */

const MESSAGE = "Pedido mínimo de R$ 5.000,00 do representante.";

const accepted = (call: MockRequest | undefined) => (call?.body as { belowMinimumAccepted?: boolean }).belowMinimumAccepted;

/** The server's answers: the question until confirmed ("Avisar"), or the refusal ("Bloquear"). */
const answer =
  (action: "warn" | "block", created: { status?: number; body: unknown }): Handler =>
  (request) => {
    if (action === "block") return apiError(400, "validation_failed", MESSAGE, { issues: [{ path: "items", code: "minimum_order", message: MESSAGE }] });
    return (request.body as { belowMinimumAccepted?: boolean }).belowMinimumAccepted === true
      ? created
      : apiError(409, "conflict", MESSAGE, { details: { reason: "minimum_order_warning" } });
  };

/** 1000 is the quotation operation here, so the editor offers the quotation actions. */
const withQuotation = {
  ...orderEntryConfiguration,
  sales: { ...orderEntryConfiguration.sales, orderTops: { defaultTopCode: 1001, quotationTopCode: 1000, eligibleTopCodes: [1001, 1000] } },
};

const editor = (order: ReturnType<typeof orderDetail>, extra: Handlers): Handlers => ({
  "GET /order-entry/configuration": { body: withQuotation },
  "GET /orders/:id": { body: order },
  "GET /products": { body: productsPage([]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  ...extra,
});

const quotation = () =>
  orderDetail({ topCode: 1000, canConvert: true, convertTargets: [{ code: 1001, name: "PEDIDO DE VENDA" }], items: [orderItem()] });

const PATHS = [
  {
    name: "repeat the last order",
    route: "/clientes/1001",
    button: "Repetir último pedido",
    method: "/customers/1001/orders/repeat-last",
    handlers: (action: "warn" | "block"): Handlers => ({
      "GET /customers/:code": { body: customerDetail() },
      "GET /orders": { body: ordersPage([]) },
      "GET /customers/:code/order-templates": { body: { items: [] } },
      "GET /orders/:id": { body: orderDetail() },
      "POST /customers/:code/orders/repeat-last": answer(action, { status: 201, body: { order: orderDetail(), skippedLines: [] } }),
    }),
  },
  {
    name: "duplicate an order",
    route: `/pedidos/${ORDER_ID}`,
    button: "Duplicar pedido",
    method: "/orders",
    handlers: (action: "warn" | "block"): Handlers =>
      editor(orderDetail({ items: [orderItem()] }), { "POST /orders": answer(action, { status: 201, body: orderDetail() }) }),
  },
  {
    name: "duplicate a quotation as an order",
    route: `/pedidos/${ORDER_ID}`,
    button: "Duplicar como pedido",
    method: `/orders/${ORDER_ID}/duplicate-as-order`,
    handlers: (action: "warn" | "block"): Handlers =>
      editor(orderDetail({ topCode: 1000, items: [orderItem()] }), {
        "POST /orders/:id/duplicate-as-order": answer(action, { status: 201, body: { order: orderDetail(), skippedLines: [] } }),
      }),
  },
  {
    name: "convert a quotation",
    route: `/pedidos/${ORDER_ID}`,
    button: "Transformar em pedido",
    method: `/orders/${ORDER_ID}/convert`,
    handlers: (action: "warn" | "block"): Handlers =>
      editor(quotation(), { "POST /orders/:id/convert": answer(action, { body: orderDetail({ items: [orderItem()] }) }) }),
  },
] as const;

describe.each(PATHS)("minimum order: $name", ({ route, button, method, handlers }) => {
  it("warn: asks with the value and goes on only when confirmed", async () => {
    const { user, calls } = renderApp(route, { handlers: handlers("warn"), role: "seller" });
    await user.click(await screen.findByRole("button", { name: button }, { timeout: 5000 }));
    // "Transformar em pedido" opens the list of target operations.
    const target = screen.queryByRole("option", { name: "PEDIDO DE VENDA" });
    if (target) await user.click(target);
    const dialog = await screen.findByRole("dialog", { name: "Pedido abaixo do mínimo" });
    expect(within(dialog).getByText(MESSAGE)).toBeInTheDocument();
    expect(callsTo(calls, "POST", method).map(accepted)).toEqual([false]);
    await user.click(within(dialog).getByRole("button", { name: "Seguir assim mesmo" }));
    await waitFor(() => expect(callsTo(calls, "POST", method).map(accepted)).toEqual([false, true]));
  });

  it("block: shows the message and asks nothing", async () => {
    const { user, calls } = renderApp(route, { handlers: handlers("block"), role: "seller" });
    await user.click(await screen.findByRole("button", { name: button }, { timeout: 5000 }));
    const target = screen.queryByRole("option", { name: "PEDIDO DE VENDA" });
    if (target) await user.click(target);
    expect((await screen.findAllByText(new RegExp("Pedido mínimo de R\\$"))).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog", { name: "Pedido abaixo do mínimo" })).not.toBeInTheDocument();
    expect(callsTo(calls, "POST", method)).toHaveLength(1);
  }, 15000);
});

describe("minimum order: customer link", () => {
  const TOKEN = "a".repeat(43);
  const page = {
    customerName: "Cliente Teste Ltda",
    sellerName: "Vendedor",
    groups: [],
    items: [{ code: 10, description: "Tinta Branca 18L", unit: "UN", unitPrice: "100.50", quantityStep: "2", groupCode: null }],
    cart: [],
  };

  function stub(action: "warn" | "block") {
    const sent: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (!String(input).endsWith("/order")) return reply(200, page);
      const body = JSON.parse(String(init?.body)) as { belowMinimumAccepted?: boolean };
      sent.push(body.belowMinimumAccepted);
      if (action === "warn" && body.belowMinimumAccepted === true) return reply(200, { received: true });
      const code = action === "warn" ? "minimum_order_warning" : "minimum_order";
      return reply(400, { code: "validation_failed", message: "Inválido", details: { issues: [{ path: "items", code, message: MESSAGE }] } });
    });
    return sent;
  }

  afterEach(() => vi.restoreAllMocks());

  async function send() {
    const { user } = renderApp(`/p/${TOKEN}`, { signedIn: false });
    await screen.findByRole("article", { name: "Tinta Branca 18L" });
    await user.click(screen.getByRole("button", { name: "Adicionar Tinta Branca 18L" }));
    await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Enviar pedido" }));
    return user;
  }

  it("warn: the customer confirms and the order is sent", async () => {
    const sent = stub("warn");
    const user = await send();
    const dialog = await screen.findByRole("dialog", { name: "Pedido abaixo do mínimo" });
    expect(within(dialog).getByText(MESSAGE)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Seguir assim mesmo" }));
    expect(await screen.findByText("Pedido enviado")).toBeInTheDocument();
    expect(sent).toEqual([false, true]);
  });

  it("block: the customer sees the message and nothing is received", async () => {
    const sent = stub("block");
    await send();
    expect(await screen.findByRole("dialog", { name: "Pedido mínimo" })).toHaveTextContent(MESSAGE);
    expect(screen.queryByText("Pedido enviado")).not.toBeInTheDocument();
    expect(sent).toEqual([false]);
  });
});
