import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/harness";

const TOKEN = "A".repeat(43);

const page = {
  customerName: "Cliente Teste Ltda",
  sellerName: "Maria Representante",
  groups: [
    { code: 1, name: "Tintas", parentCode: null, degree: 1 },
    { code: 2, name: "Pincéis", parentCode: null, degree: 1 },
  ],
  items: [
    { code: 10, description: "Tinta Branca 18L", unit: "BD", groupCode: 1, groupName: "Tintas", quantityStep: "2", unitPrice: "100.50", ipi: { status: "rate", percentual: "10" }, hasImage: true },
    { code: 11, description: "Pincel Chato", unit: "UN", groupCode: 2, groupName: "Pincéis", quantityStep: null, unitPrice: "3.333333", hasImage: false },
    { code: 12, description: "Rolo de Lã", unit: "UN", groupCode: 2, groupName: "Pincéis", quantityStep: null, unitPrice: "20", hasImage: false },
  ],
  expiresAt: "2026-12-07T12:00:00Z",
};

type Reply = { status: number; body?: unknown };
function stub(handlers: { get?: () => Reply; post?: (body: unknown) => Reply }) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const reply = url.endsWith("/order")
      ? (handlers.post?.(JSON.parse(String(init?.body))) ?? { status: 200, body: { received: true } })
      : (handlers.get?.() ?? { status: 200, body: page });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const open = () => renderApp(`/p/${TOKEN}`, { signedIn: false });

describe("/p/<token> (public customer page)", () => {
  it("loads without session or server code, sends no cookies nor server code header, and keeps the token out of web storage", async () => {
    const calls = stub({});
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Cliente Teste Ltda" })).toBeInTheDocument();
    expect(screen.getByText("Maria Representante")).toBeInTheDocument();
    const first = calls[0];
    expect(first?.url).toContain(`/api/v1/public/share/${TOKEN}`);
    expect(first?.init?.credentials).toBe("omit");
    expect(JSON.stringify(first?.init?.headers)).not.toMatch(/server-code/i);
    expect(JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage))).not.toContain(TOKEN);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", expect.stringContaining("noindex"));
    expect(document.head.querySelector('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    expect(screen.getByRole("article", { name: "Tinta Branca 18L" })).toBeInTheDocument();
  });

  it("shows a skeleton while loading", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => undefined));
    open();
    expect(await screen.findByRole("status", { name: "Carregando" })).toBeInTheDocument();
  });

  it("filters by search and group", async () => {
    stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Pincel Chato" });
    await user.click(screen.getByRole("button", { name: "Tintas" }));
    expect(screen.queryByRole("article", { name: "Pincel Chato" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Todos" }));
    await user.type(screen.getByRole("searchbox"), "rolo");
    expect(screen.queryByRole("article", { name: "Pincel Chato" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Rolo de Lã" })).toBeInTheDocument();
  });

  it("builds the cart on the closed-pack step with domain totals (net, IPI, gross) and sends the order", async () => {
    const calls = stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Tinta Branca 18L" });
    await user.click(screen.getByRole("button", { name: "Adicionar Tinta Branca 18L" }));
    const field = screen.getByRole("textbox", { name: "Quantidade de Tinta Branca 18L" });
    expect(field).toHaveValue("2");
    await user.click(screen.getAllByRole("button", { name: "Aumentar" })[0] as HTMLElement);
    expect(field).toHaveValue("4");
    expect(screen.getByTestId("cart-count")).toHaveTextContent("1");
    // 4 x 100,50 = 402,00 + IPI 10% (40,20) = 442,20
    expect(screen.getByTestId("cart-total")).toHaveTextContent("442,20");
    await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Total sem IPI")).toBeInTheDocument();
    expect(within(dialog).getAllByText("R$ 402,00")).toHaveLength(2);
    expect(within(dialog).getByText("R$ 40,20")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Observações"), "Entregar pela manhã");
    await user.click(within(dialog).getByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByText("Pedido enviado")).toBeInTheDocument();
    const post = calls.find((call) => call.url.endsWith("/order"));
    expect(post?.init?.credentials).toBe("omit");
    expect(JSON.parse(String(post?.init?.body))).toEqual({ items: [{ productCode: 10, quantity: "4" }], notes: "Entregar pela manhã" });
  });

  it("blocks the send while a quantity is off the step", async () => {
    stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Tinta Branca 18L" });
    await user.click(screen.getByRole("button", { name: "Adicionar Tinta Branca 18L" }));
    const field = screen.getByRole("textbox", { name: "Quantidade de Tinta Branca 18L" });
    await user.clear(field);
    await user.type(field, "3");
    await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Enviar pedido" })).toBeDisabled();
  });

  it("names the wrong item in a popup and highlights it on 400 validation_failed", async () => {
    stub({ post: () => ({ status: 400, body: { code: "validation_failed", message: "x", details: { issues: [{ path: "items[1]", code: "quantity_step", message: "Quantidade fora do pacote" }] } } }) });
    const { user } = open();
    await screen.findByRole("article", { name: "Tinta Branca 18L" });
    await user.click(screen.getByRole("button", { name: "Adicionar Tinta Branca 18L" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Pincel Chato" }));
    await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
    const review = await screen.findByRole("dialog");
    await user.click(within(review).getByRole("button", { name: "Enviar pedido" }));
    await waitFor(() => expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2));
    const popup = screen.getAllByRole("dialog", { hidden: true })[1] as HTMLElement;
    expect(within(popup).getByText("Pincel Chato")).toBeInTheDocument();
    expect(within(popup).getByText("Quantidade fora do pacote")).toBeInTheDocument();
    expect(review.querySelector('[data-invalid="true"]')).toHaveTextContent("Pincel Chato");
    await user.click(within(popup).getAllByRole("button", { name: "Fechar" }).at(-1) as HTMLElement);
    expect(screen.getByRole("button", { name: "Enviar pedido" })).toBeEnabled();
  });

  it("shows the neutral invalid-link screen on 404", async () => {
    stub({ get: () => ({ status: 404, body: { code: "not_found", message: "n" } }) });
    open();
    expect(await screen.findByRole("heading", { name: "Link inválido" })).toBeInTheDocument();
    expect(screen.queryByText("Cliente Teste Ltda")).not.toBeInTheDocument();
  });

  it("answers 429 with a generic popup", async () => {
    stub({ get: () => ({ status: 429 }) });
    open();
    const popup = await screen.findByRole("dialog");
    expect(within(popup).getByText("Não foi possível concluir")).toBeInTheDocument();
  });

  it("repeating the send shows the same confirmation (idempotent)", async () => {
    stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Rolo de Lã" });
    await user.click(screen.getByRole("button", { name: "Adicionar Rolo de Lã" }));
    await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Enviar pedido" }));
    expect(await screen.findByRole("heading", { name: "Pedido enviado" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
