import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { orderStatusView } from "../lib/labels";
import { customer, customerDetail, customersPage, orderDetail, orderListItem, ordersPage } from "../test/fixtures";
import { apiError, callsTo, renderApp, type Handlers } from "../test/harness";
import { OrderStatusBadge } from "./order-status-badges";
import { mailtoUrl, shareMessage, whatsappUrl } from "./customer-share";

const TOKEN = "A".repeat(43);
const LINK_ID = "0190a000-0000-7000-8000-0000000000b1";
const OTHER_ID = "0190a000-0000-7000-8000-0000000000b2";
const ANSWERED_ID = "0190a000-0000-7000-8000-0000000000b3";
const ORDER_ID = "0190a000-0000-7000-8000-0000000000aa";

const view = (overrides: Record<string, unknown> = {}) => ({
  id: LINK_ID,
  customerCode: 1001,
  state: "generated",
  createdAt: "2026-11-30T10:00:00.000Z",
  expiresAt: "2026-12-07T10:00:00.000Z",
  openedAt: null,
  usedAt: null,
  revokedAt: null,
  orderId: null,
  ...overrides,
});

const created = { link: view(), token: TOKEN, path: `/p/${TOKEN}` };

const handlers = (extra: Handlers = {}): Handlers => ({
  "GET /customers/:code/share-links": { body: { items: [view()] } },
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  "POST /customers/:code/share-links": { status: 201, body: created },
  ...extra,
});

describe("Link para o cliente montar", () => {
  it("builds the exact message, WhatsApp and e-mail links", () => {
    const link = `http://x.test/p/${TOKEN}`;
    expect(shareMessage(link)).toBe(`Olá! Segue o link para fazer seu pedido na Plac: ${link}`);
    expect(whatsappUrl(link)).toBe(`https://wa.me/?text=${encodeURIComponent(shareMessage(link))}`);
    expect(mailtoUrl(link)).toContain(`&body=${encodeURIComponent(shareMessage(link))}`);
    expect(mailtoUrl(link).startsWith("mailto:?subject=")).toBe(true);
  });

  it("the new sale shows the button once the customer is chosen, generates the link and opens the dialog", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", { handlers: handlers() });
    const button = await screen.findByRole("button", { name: "Link para o cliente montar" }, { timeout: 5000 });
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Link para o cliente montar" });
    const url = `${window.location.origin}/p/${TOKEN}`;
    expect(within(dialog).getByLabelText("Link do pedido")).toHaveValue(url);
    expect(within(dialog).getByRole("link", { name: /WhatsApp/ })).toHaveAttribute("href", whatsappUrl(url));
    expect(within(dialog).getByRole("link", { name: /E-mail/ })).toHaveAttribute("href", mailtoUrl(url));
    await user.click(within(dialog).getByRole("button", { name: "Copiar o link" }));
    expect(await navigator.clipboard.readText()).toBe(url);
    expect(callsTo(calls, "POST", "/customers/1001/share-links")).toHaveLength(1);
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i += 1) expect(`${store.key(i)}=${store.getItem(store.key(i) as string)}`).not.toContain(TOKEN);
    }
  });

  it("no button before a customer is chosen", async () => {
    renderApp("/pedidos/novo", { handlers: handlers() });
    await screen.findByText("Selecione o cliente");
    expect(screen.queryByRole("button", { name: "Link para o cliente montar" })).not.toBeInTheDocument();
  });

  it("Clientes: the paper plane icon of a customer generates the link", async () => {
    const { user, calls } = renderApp("/clientes", { handlers: handlers() });
    const icon = await screen.findByRole("button", { name: "Link para o cliente montar" });
    await user.click(icon);
    await screen.findByRole("dialog", { name: "Link para o cliente montar" });
    expect(callsTo(calls, "POST", "/customers/1001/share-links")).toHaveLength(1);
  });

  it("shows the Force error popup on a 409 (no native alert) and no dialog", async () => {
    const { user } = renderApp("/clientes", {
      handlers: handlers({ "POST /customers/:code/share-links": apiError(409, "conflict", "Limite de links ativos atingido.") }),
    });
    await user.click(await screen.findByRole("button", { name: "Link para o cliente montar" }));
    expect(await screen.findByText("Limite de links ativos atingido.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Link para o cliente montar" })).not.toBeInTheDocument();
  });

  it("lists the links with their states, links the answered order and revokes after confirming", async () => {
    let revoked = false;
    const items = () => [
      view({ id: LINK_ID, state: revoked ? "revoked" : "opened", openedAt: "2026-11-30T11:00:00.000Z", revokedAt: revoked ? "2026-11-30T12:00:00.000Z" : null }),
      view({ id: OTHER_ID, state: "expired" }),
      view({ id: ANSWERED_ID, state: "answered", usedAt: "2026-11-30T13:00:00.000Z", orderId: ORDER_ID }),
    ];
    const { user, calls } = renderApp("/clientes", {
      handlers: handlers({
        "GET /customers/:code/share-links": () => ({ body: { items: items() } }),
        "POST /share-links/:id/revoke": () => {
          revoked = true;
          return { body: view({ id: LINK_ID, state: "revoked" }) };
        },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Link para o cliente montar" }));
    const dialog = await screen.findByRole("dialog", { name: "Link para o cliente montar" });
    const list = await within(dialog).findByRole("region", { name: "Links do cliente" });
    expect(await within(list).findByText("Aberto")).toBeInTheDocument();
    expect(within(list).getByText("Expirado")).toBeInTheDocument();
    expect(within(list).getByText("Respondido")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /Pedido/ })).toHaveAttribute("href", `/pedidos/${ORDER_ID}`);
    expect(within(list).getAllByRole("button", { name: "Revogar" })).toHaveLength(1);

    await user.click(within(list).getByRole("button", { name: "Revogar" }));
    expect(callsTo(calls, "POST", `/share-links/${LINK_ID}/revoke`)).toHaveLength(0);
    const confirm = await screen.findByRole("dialog", { name: "Revogar o link?" });
    await user.click(within(confirm).getByRole("button", { name: "Revogar" }));
    await waitFor(() => expect(callsTo(calls, "POST", `/share-links/${LINK_ID}/revoke`)).toHaveLength(1));
    expect(await screen.findByText("Revogado")).toBeInTheDocument();
  });
});

describe("Mandar itens de sempre (ficha do cliente)", () => {
  const usual = (available: boolean | "error"): Handlers => ({
    "GET /customers/:code/usual-items": available === "error" ? apiError(500, "internal", "Falha") : { body: { available } },
    "POST /customers/:code/share-links/usual": { status: 201, body: created },
  });

  it("shows the button next to 'Link para o cliente montar' only when available, and opens the same dialog with the link", async () => {
    const { user, calls } = renderApp("/clientes/1001", { handlers: handlers(usual(true)) });
    const usualButton = await screen.findByRole("button", { name: "Mandar itens de sempre" }, { timeout: 5000 });
    const regular = screen.getByRole("button", { name: "Link para o cliente montar" });
    expect(regular.parentElement).toBe(usualButton.parentElement);
    await user.click(usualButton);
    const dialog = await screen.findByRole("dialog", { name: "Link para o cliente montar" });
    expect(within(dialog).getByLabelText("Link do pedido")).toHaveValue(`${window.location.origin}/p/${TOKEN}`);
    expect(within(dialog).getByRole("link", { name: /WhatsApp/ })).toHaveAttribute("href", whatsappUrl(`${window.location.origin}/p/${TOKEN}`));
    expect(callsTo(calls, "POST", "/customers/1001/share-links/usual")).toHaveLength(1);
    expect(callsTo(calls, "POST", "/customers/1001/share-links")).toHaveLength(0);
  });

  it("is hidden when not available, on error, and outside the customer record", async () => {
    const first = renderApp("/clientes/1001", { handlers: handlers(usual(false)) });
    await screen.findByRole("button", { name: "Link para o cliente montar" }, { timeout: 5000 });
    await waitFor(() => expect(callsTo(first.calls, "GET", "/customers/1001/usual-items")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).not.toBeInTheDocument();
    first.unmount();
    const second = renderApp("/clientes/1001", { handlers: handlers(usual("error")) });
    await screen.findByRole("button", { name: "Link para o cliente montar" }, { timeout: 5000 });
    await waitFor(() => expect(callsTo(second.calls, "GET", "/customers/1001/usual-items")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).not.toBeInTheDocument();
    second.unmount();
    const third = renderApp("/pedidos/novo?customer=1001", { handlers: handlers(usual(true)) });
    await screen.findByRole("button", { name: "Link para o cliente montar" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).not.toBeInTheDocument();
    expect(callsTo(third.calls, "GET", "/customers/1001/usual-items")).toHaveLength(0);
  });

  it("shows the server message in a popup on 409 no_usual_items and opens no dialog", async () => {
    const { user } = renderApp("/clientes/1001", {
      handlers: handlers({
        ...usual(true),
        "POST /customers/:code/share-links/usual": apiError(409, "conflict", "Este cliente ainda não tem itens de sempre.", { details: { reason: "no_usual_items" } }),
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Mandar itens de sempre" }, { timeout: 5000 }));
    expect(await screen.findByText("Este cliente ainda não tem itens de sempre.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Link para o cliente montar" })).not.toBeInTheDocument();
  });
});

describe("selo Pedido do cliente", () => {
  it("replaces Salvo on a customer_link draft only", () => {
    expect(orderStatusView({ status: "draft", origin: "customer_link" }).label).toBe("Pedido do cliente");
    expect(orderStatusView({ status: "draft", origin: "seller" }).label).toBe("Salvo");
    expect(orderStatusView({ status: "draft" }).label).toBe("Salvo");
    expect(orderStatusView({ status: "queued", origin: "customer_link", updatedAt: new Date().toISOString() }).label).toBe("Aguardando envio");
  });

  it("badge renders with icon", () => {
    const { container } = render(<OrderStatusBadge order={{ status: "draft", origin: "customer_link" }} />);
    expect(screen.getByText("Pedido do cliente")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("appears in Vendas (list) and in the order detail", async () => {
    const item = orderListItem({ id: ORDER_ID, origin: "customer_link" });
    const { unmount } = renderApp("/pedidos", { handlers: { "GET /orders": { body: ordersPage([item]) } } });
    expect(await screen.findByText("Pedido do cliente")).toBeInTheDocument();
    unmount();
    renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: { "GET /orders/:id": { body: orderDetail({ origin: "customer_link" }) }, "GET /customers/:code": { body: customerDetail() } },
    });
    expect(await screen.findByText("Pedido do cliente")).toBeInTheDocument();
  });
});
