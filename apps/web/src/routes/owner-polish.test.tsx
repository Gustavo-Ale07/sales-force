import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customerDetail, orderEntryConfiguration } from "../test/fixtures";
import { renderApp, type Handlers } from "../test/harness";
import { stubGuardedImages } from "../test/images";
import { clearPublicShareImageCache } from "../lib/public-share-image";
import { sellerLabel } from "./metas";

const detail = (general: Record<string, boolean>, extra: Handlers = {}): Handlers => ({
  "GET /order-entry/configuration": { body: { ...orderEntryConfiguration, general: { ...orderEntryConfiguration.general, ...general } } },
  ...extra,
});

describe("Ficha do cliente: ações e formatos", () => {
  it("keeps only Novo pedido fixed; Editar cliente and Trocar vendedor live in the more-actions menu", async () => {
    const { user } = renderApp("/clientes/1001", {
      role: "manager",
      handlers: detail({ clientEditEnabled: true }, { "GET /customers/:code": { body: customerDetail({ code: 1001 }) } }),
    });
    await screen.findByRole("link", { name: /Novo pedido/ });
    expect(screen.queryByRole("button", { name: "Editar cliente" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Trocar vendedor" })).not.toBeInTheDocument();
    (await screen.findByRole("button", { name: "Mais ações do cliente" })).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Editar cliente" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Trocar vendedor" })).toBeInTheDocument();
  });

  it("offers no menu when the profile may neither edit nor change the seller", async () => {
    renderApp("/clientes/1001", { role: "seller", handlers: detail({ clientEditEnabled: false }, { "GET /customers/:code": { body: customerDetail({ code: 1001 }) } }) });
    await screen.findByRole("link", { name: /Novo pedido/ });
    expect(screen.queryByRole("button", { name: "Mais ações do cliente" })).not.toBeInTheDocument();
  });

  it("formats phone, mobile and CEP of the registry", async () => {
    const registry = { postalCode: "04576020", street: "Rua A", number: "10", complement: null, neighborhood: "Centro", city: "Ribeirão Preto", state: "SP", mobile: "11999990001", phone: "1130000001", email: null };
    renderApp("/clientes/1001", { handlers: { "GET /customers/:code": { body: customerDetail({ code: 1001, registry }) } } });
    expect(await screen.findByText("(11) 99999-0001")).toBeInTheDocument();
    expect(screen.getByText("(11) 3000-0001")).toBeInTheDocument();
    expect(screen.getByText(/04576-020/)).toBeInTheDocument();
  });
});

describe("Metas: nomes sem ruído", () => {
  it("never shows the ERP placeholder with brackets", () => {
    expect(sellerLabel("<SEM VENDEDOR>", 0)).toBe("Sem vendedor");
    expect(sellerLabel("ANA PAULA", 10)).toBe("Ana Paula");
    expect(sellerLabel(null, 12)).toBe("Vendedor 12");
  });

  it("shows a lone dash, not '— (—)', when positivation is unavailable", async () => {
    const figure = { target: "1000.00", realized: "250.00", percent: "25" };
    const body = {
      month: "2026-11",
      goalsSyncedAt: null,
      salesSyncedAt: null,
      total: { revenue: figure, quantity: { target: null, realized: null, percent: null }, positivation: null },
      bySeller: [{ sellerCode: 0, sellerName: "<SEM VENDEDOR>", revenue: figure, quantity: { target: null, realized: null, percent: null }, positivation: null }],
    };
    renderApp("/metas", { role: "manager", handlers: { "GET /goals": { body } } });
    const table = await screen.findByRole("table", { name: "Metas por vendedor" });
    expect(within(table).getByText("Sem vendedor")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("<SEM VENDEDOR>");
    expect(document.body.textContent).not.toContain("— (—)");
  });
});

describe("Barra superior: notificações", () => {
  it("shows the unread count on the bell", async () => {
    const items = [
      { id: "n1", title: "A", body: "a", refType: "order", refId: "o1", readAt: null, createdAt: "2026-12-01T10:00:00Z" },
      { id: "n2", title: "B", body: "b", refType: "order", refId: "o2", readAt: null, createdAt: "2026-12-01T11:00:00Z" },
      { id: "n3", title: "C", body: "c", refType: "order", refId: "o3", readAt: "2026-12-01T12:00:00Z", createdAt: "2026-12-01T09:00:00Z" },
    ];
    renderApp("/clientes", { handlers: { "GET /notifications": { body: { items, unreadCount: 2 } } } });
    expect(await screen.findByText(", 2 notificações não lidas")).toBeInTheDocument();
  });
});

const TOKEN = "A".repeat(43);
const sharePage = {
  customerName: "CLIENTE TESTE LTDA",
  sellerName: "Maria Representante",
  groups: [
    { code: 1, name: "Tintas", parentCode: null, degree: 1 },
    { code: 2, name: "Pincéis", parentCode: null, degree: 1 },
  ],
  items: [
    { code: 10, description: "Tinta Branca 18L", unit: "BD", groupCode: 1, groupName: "Tintas", quantityStep: null, unitPrice: "100.50", hasImage: true },
    { code: 11, description: "Pincel Chato", unit: "UN", groupCode: 2, groupName: "Pincéis", quantityStep: null, unitPrice: "3.33", hasImage: true },
  ],
  cart: [],
  expiresAt: "2026-12-07T12:00:00Z",
};

describe("/p/<token>: fotos dos produtos", () => {
  it("keeps the photos after the Filtro sheet is opened and closed, downloading each photo only once", async () => {
    clearPublicShareImageCache();
    const { fetchStub } = stubGuardedImages();
    const urlOf = (input: unknown) => (input instanceof Request ? input.url : String(input));
    const imageCalls = () => fetchStub.mock.calls.filter(([request]) => urlOf(request).includes("/image")).length;
    fetchStub.mockImplementation(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/image")) return new Response("x", { status: 200, headers: { "content-type": "image/webp" } });
      return new Response(JSON.stringify(sharePage), { status: 200, headers: { "content-type": "application/json" } });
    });
    const { user } = renderApp(`/p/${TOKEN}`, { signedIn: false });
    expect(await screen.findByRole("heading", { level: 1, name: "Cliente Teste LTDA" })).toBeInTheDocument();
    const photos = () => document.querySelectorAll("main img");
    await waitFor(() => expect(photos()).toHaveLength(2));
    expect(imageCalls()).toBe(2);

    await user.click(screen.getByRole("button", { name: "Filtro" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect(photos()).toHaveLength(2);
    expect(photos()[0]).toHaveAttribute("src", expect.stringMatching(/^blob:/));
    expect(imageCalls()).toBe(2);
  });

  it("asks again for a photo that failed instead of latching the broken state", async () => {
    clearPublicShareImageCache();
    const { fetchStub } = stubGuardedImages();
    let attempts = 0;
    fetchStub.mockImplementation(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/products/10/image")) {
        attempts += 1;
        return attempts === 1 ? new Response(null, { status: 500 }) : new Response("x", { status: 200, headers: { "content-type": "image/webp" } });
      }
      if (url.includes("/image")) return new Response("x", { status: 200, headers: { "content-type": "image/webp" } });
      return new Response(JSON.stringify(sharePage), { status: 200, headers: { "content-type": "application/json" } });
    });
    const { unmount } = renderApp(`/p/${TOKEN}`, { signedIn: false });
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(attempts).toBe(1));
    expect(document.querySelectorAll("main img")).toHaveLength(1);
    unmount();
    renderApp(`/p/${TOKEN}`, { signedIn: false });
    await waitFor(() => expect(document.querySelectorAll("main img")).toHaveLength(2));
  });
});
