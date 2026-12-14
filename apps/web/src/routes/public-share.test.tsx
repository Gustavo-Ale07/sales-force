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
  cart: [] as { productCode: number; quantity: string }[],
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

/** Opens a searchable multi-selection of the Filtro sheet, toggles each option and closes the list. */
async function pick(user: ReturnType<typeof renderApp>["user"], root: HTMLElement, field: string, ...names: string[]) {
  await user.click(within(root).getByRole("combobox", { name: field }));
  const list = await screen.findByRole("listbox", { name: `Pesquisar ${field.toLowerCase()}` });
  for (const name of names) await user.click(within(list).getByRole("option", { name }));
  await user.keyboard("{Escape}");
}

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

  it("filters by group in the Filtro sheet: open, select, Limpar, Aplicar and the count on the button", async () => {
    stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Pincel Chato" });
    // No row of group chips any more: only the button next to the search.
    expect(screen.queryByRole("button", { name: "Tintas" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    // Flat group tree: only Grupo, nothing invented for Subgrupo.
    expect(within(sheet).getByRole("group", { name: "Grupo" })).toBeInTheDocument();
    expect(within(sheet).queryByRole("group", { name: "Subgrupo" })).not.toBeInTheDocument();
    await pick(user, sheet, "Grupo", "Tintas");
    await user.click(within(sheet).getByRole("button", { name: "Limpar" }));
    expect(within(sheet).getByRole("combobox", { name: "Grupo" })).toHaveTextContent("Todos");
    await pick(user, sheet, "Grupo", "Tintas");
    // Nothing is filtered until Aplicar.
    expect(screen.getByRole("article", { name: "Pincel Chato", hidden: true })).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    expect(screen.queryByRole("dialog", { name: "Filtro" })).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Pincel Chato" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Tinta Branca 18L" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filtro · 1" }));
    const again = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(again).getByRole("combobox", { name: "Grupo" })).toHaveTextContent("Tintas");
    await pick(user, again, "Grupo", "Pincéis");
    await user.click(within(again).getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Pincel Chato" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Filtro · 2" }));
    const last = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(last).getByRole("button", { name: "Limpar" }));
    await user.click(within(last).getByRole("button", { name: "Aplicar" }));
    expect(screen.getByRole("button", { name: "Filtro" })).toBeInTheDocument();
  });

  it("offers Subgrupo only when the payload tree has one, limited to the chosen groups", async () => {
    const tree = {
      ...page,
      groups: [
        { code: 1, name: "Tintas", parentCode: null, degree: 1 },
        { code: 2, name: "Pincéis", parentCode: null, degree: 1 },
        { code: 3, name: "Esmaltes", parentCode: 1, degree: 2 },
        { code: 4, name: "Acrílicas", parentCode: 1, degree: 2 },
      ],
      items: [
        { ...page.items[0], code: 10, description: "Esmalte Azul", groupCode: 3, groupName: "Esmaltes" },
        { ...page.items[0], code: 13, description: "Tinta Acrílica", groupCode: 4, groupName: "Acrílicas" },
        { ...page.items[1], code: 11, description: "Pincel Chato", groupCode: 2, groupName: "Pincéis" },
      ],
    };
    stub({ get: () => ({ status: 200, body: tree }) });
    const { user } = open();
    await screen.findByRole("article", { name: "Pincel Chato" });
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("combobox", { name: "Subgrupo" }));
    expect(within(await screen.findByRole("listbox", { name: "Pesquisar subgrupo" })).getAllByRole("option").map((option) => option.textContent)).toEqual(["Acrílicas", "Esmaltes"]);
    await user.keyboard("{Escape}");
    await pick(user, sheet, "Grupo", "Pincéis");
    expect(within(sheet).queryByRole("group", { name: "Subgrupo" })).not.toBeInTheDocument();
    await pick(user, sheet, "Grupo", "Pincéis", "Tintas");
    await pick(user, sheet, "Subgrupo", "Esmaltes");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    expect(screen.getByRole("article", { name: "Esmalte Azul" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Tinta Acrílica" })).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Pincel Chato" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();
  });

  it("filters by search", async () => {
    stub({});
    const { user } = open();
    await screen.findByRole("article", { name: "Pincel Chato" });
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
    expect(JSON.parse(String(post?.init?.body))).toEqual({ items: [{ productCode: 10, quantity: "4" }], notes: "Entregar pela manhã", belowMinimumAccepted: false });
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

  describe("itens de sempre (cart que o link já traz)", () => {
    const withCart = { ...page, cart: [{ productCode: 10, quantity: "4" }, { productCode: 12, quantity: "3" }, { productCode: 999, quantity: "1" }] };

    it("opens with the cart filled (only listed products) and 'Gostei, pode enviar' sends exactly those lines", async () => {
      const calls = stub({ get: () => ({ status: 200, body: withCart }) });
      const { user } = open();
      await screen.findByRole("article", { name: "Tinta Branca 18L" });
      expect(screen.getByTestId("cart-count")).toHaveTextContent("2");
      expect(screen.getByRole("textbox", { name: "Quantidade de Tinta Branca 18L" })).toHaveValue("4");
      expect(screen.getByRole("textbox", { name: "Quantidade de Rolo de Lã" })).toHaveValue("3");
      await user.click(screen.getByRole("button", { name: "Gostei, pode enviar" }));
      expect(await screen.findByText("Pedido enviado")).toBeInTheDocument();
      const post = calls.find((call) => call.url.endsWith("/order"));
      expect(JSON.parse(String(post?.init?.body))).toEqual({
        items: [
          { productCode: 10, quantity: "4" },
          { productCode: 12, quantity: "3" },
        ],
        belowMinimumAccepted: false,
      });
    });

    it("sends the edited cart (quantity changed, item removed, item added)", async () => {
      const calls = stub({ get: () => ({ status: 200, body: withCart }) });
      const { user } = open();
      await screen.findByRole("article", { name: "Tinta Branca 18L" });
      await user.click(screen.getAllByRole("button", { name: "Aumentar" })[0] as HTMLElement);
      await user.click(screen.getByRole("button", { name: "Adicionar Pincel Chato" }));
      await user.click(screen.getByRole("button", { name: "Revisar pedido" }));
      const review = await screen.findByRole("dialog");
      await user.click(within(review).getByRole("button", { name: "Remover Rolo de Lã" }));
      await user.click(within(review).getByRole("button", { name: "Enviar pedido" }));
      expect(await screen.findByText("Pedido enviado")).toBeInTheDocument();
      const post = calls.find((call) => call.url.endsWith("/order"));
      expect(JSON.parse(String(post?.init?.body)).items).toEqual([
        { productCode: 10, quantity: "6" },
        { productCode: 11, quantity: "1" },
      ]);
    });

    it("an ordinary link (empty cart) has no 'Gostei, pode enviar'", async () => {
      stub({});
      const { user } = open();
      await screen.findByRole("article", { name: "Tinta Branca 18L" });
      expect(screen.queryByRole("button", { name: "Gostei, pode enviar" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Adicionar Rolo de Lã" }));
      expect(screen.queryByRole("button", { name: "Gostei, pode enviar" })).not.toBeInTheDocument();
    });

    it("errors on the quick send still come in a popup", async () => {
      stub({ get: () => ({ status: 200, body: withCart }), post: () => ({ status: 500 }) });
      const { user } = open();
      await user.click(await screen.findByRole("button", { name: "Gostei, pode enviar" }));
      expect(await screen.findByText("Não foi possível concluir")).toBeInTheDocument();
    });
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
