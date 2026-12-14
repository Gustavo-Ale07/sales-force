import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/harness";

const CODE = "PLC-7K3M9Q";

const view = {
  orderNumber: 4821,
  customerName: "CLIENTE TESTE LTDA",
  orderDate: "2026-12-10",
  itemCount: 7,
  invoiceNumber: null as number | null,
  carrierName: null as string | null,
  inAnalysis: false,
  steps: [
    { key: "received", label: "Recebido", state: "done" },
    { key: "review", label: "Em conferência", state: "done" },
    { key: "separation", label: "Em separação", state: "current" },
    { key: "invoiced", label: "Faturado", state: "upcoming" },
  ],
  history: [
    { label: "Recebido", at: "2026-12-10T12:00:00Z" },
    { label: "Em conferência", at: "2026-12-11T15:30:00Z" },
    { label: "Em separação", at: "2026-12-12T18:45:00Z" },
  ],
  seller: { name: "Maria Representante", whatsappUrl: null as string | null },
};

function stub(reply: () => { status: number; body?: unknown } | "network") {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    calls.push({ url: String(input), init });
    const result = reply();
    if (result === "network") throw new TypeError("network");
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), { status: result.status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const open = (path: string) => renderApp(path, { signedIn: false });

describe("/acompanhar (start screen)", () => {
  it("normalizes what was typed and opens /acompanhar/<CODE>", async () => {
    const calls = stub(() => ({ status: 200, body: view }));
    const { user } = open("/acompanhar");
    const field = await screen.findByLabelText("Código do pedido");
    await user.type(field, "plc 7k3m9q");
    await user.click(screen.getByRole("button", { name: "Ver meu pedido" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Pedido 4821" })).toBeInTheDocument();
    expect(calls[0]?.url).toContain(`/api/v1/public/tracking/${CODE}`);
  });

  it("a malformed code shows the not-found popup without calling the server", async () => {
    const calls = stub(() => ({ status: 200, body: view }));
    const { user } = open("/acompanhar");
    await user.type(await screen.findByLabelText("Código do pedido"), "abc");
    await user.click(screen.getByRole("button", { name: "Ver meu pedido" }));
    expect(await screen.findByRole("dialog", { name: "Pedido não encontrado" })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe("/acompanhar/<code> (status)", () => {
  it("renders stages with the right state, ordered history, no invoice and no carrier, and keeps the code out of storage", async () => {
    const calls = stub(() => ({ status: 200, body: view }));
    open(`/acompanhar/${CODE}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Pedido 4821" })).toBeInTheDocument();
    expect(screen.getByText(/^cliente teste/i)).toBeInTheDocument();
    expect(screen.getByTestId("current-stage")).toHaveTextContent("Em separação");

    const list = document.querySelector<HTMLElement>('[data-layout="stepper"]')!;
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-state"))).toEqual(["done", "done", "current", "upcoming"]);
    expect(items[2]).toHaveAttribute("aria-current", "step");
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(within(items[0] as HTMLElement).getByText("Concluída")).toBeInTheDocument();
    expect(within(items[3] as HTMLElement).getByText("Pendente")).toBeInTheDocument();
    // Vertical on the phone, horizontal from md.
    expect(list.className).toContain("flex-col");
    expect(list.className).toContain("md:flex-row");

    const history = within(screen.getByRole("region", { name: "Histórico" })).getAllByRole("listitem");
    expect(history.map((item) => item.querySelector("span")?.textContent)).toEqual(["Em separação", "Em conferência", "Recebido"]);
    expect(history[0]?.querySelector("time")?.textContent).toMatch(/^\d{2}\/\d{2}\/\d{2,4} \d{2}:\d{2}$/);

    expect(screen.getByText("10/12/2026")).toBeInTheDocument();
    expect(screen.queryByText("Nota fiscal")).not.toBeInTheDocument();
    expect(screen.queryByText("Transportadora")).not.toBeInTheDocument();

    expect(calls[0]?.init?.credentials).toBe("omit");
    expect(JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage))).not.toContain(CODE);
    expect(document.head.querySelector('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    expect(document.title).toBe("Acompanhar pedido");
  });

  it("shows invoice, carrier and the WhatsApp button only when they exist", async () => {
    stub(() => ({
      status: 200,
      body: { ...view, invoiceNumber: 99123, carrierName: "TRANSPORTES TESTE", seller: { name: "Maria Representante", whatsappUrl: "https://wa.me/5500000000000" } },
    }));
    open(`/acompanhar/${CODE}`);
    expect(await screen.findByText("Nota fiscal")).toBeInTheDocument();
    expect(screen.getByText("99123")).toBeInTheDocument();
    expect(screen.getByText("Transportes Teste")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Falar com Maria Representante" });
    expect(link).toHaveAttribute("href", "https://wa.me/5500000000000");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("without WhatsApp the representative card shows only the name", async () => {
    stub(() => ({ status: 200, body: view }));
    open(`/acompanhar/${CODE}`);
    const card = await screen.findByRole("region", { name: "Representante" });
    expect(within(card).getByText("Maria Representante")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/Falar com/)).not.toBeInTheDocument();
  });

  it("marks the current stage as Em análise", async () => {
    stub(() => ({ status: 200, body: { ...view, inAnalysis: true } }));
    open(`/acompanhar/${CODE}`);
    await screen.findByRole("heading", { level: 1, name: "Pedido 4821" });
    expect(screen.getByTestId("current-stage")).toHaveTextContent("Em análise");
  });

  it("reads only the contract fields: extra data in the payload is never rendered", async () => {
    stub(() => ({
      status: 200,
      body: { ...view, totalValue: "98765.43", unitPrice: "11.11", cnpj: "00.000.000/0001-91", address: "Rua Fictícia 100", email: "x@teste.invalid", seller: { ...view.seller, phone: "11999990000" } },
    }));
    const { container } = open(`/acompanhar/${CODE}`);
    await screen.findByRole("heading", { level: 1, name: "Pedido 4821" });
    const text = container.textContent ?? "";
    for (const secret of ["98765", "11.11", "00.000.000", "Rua Fictícia", "x@teste.invalid", "11999990000", "R$"]) expect(text).not.toContain(secret);
  });

  it("404 sends the person back to the start screen with the field filled and explains the solution", async () => {
    stub(() => ({ status: 404, body: { code: "not_found", message: "x" } }));
    open(`/acompanhar/${CODE}`);
    const popup = await screen.findByRole("dialog", { name: "Pedido não encontrado" });
    expect(within(popup).getByText("Confira o código no e-mail ou fale com o seu representante.")).toBeInTheDocument();
    expect(screen.getByLabelText("Código do pedido")).toHaveValue(CODE);
  });

  it("429 (no body) shows the rate-limit popup", async () => {
    stub(() => ({ status: 429 }));
    open(`/acompanhar/${CODE}`);
    const popup = await screen.findByRole("dialog", { name: "Muitas tentativas" });
    expect(within(popup).getByText("Aguarde um minuto e tente de novo.")).toBeInTheDocument();
  });

  it("a network failure offers Tentar novamente, which loads the order", async () => {
    let fail = true;
    stub(() => (fail ? "network" : { status: 200, body: view }));
    const { user } = open(`/acompanhar/${CODE}`);
    const popup = await screen.findByRole("dialog", { name: "Sem conexão" });
    fail = false;
    await user.click(within(popup).getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Pedido 4821" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows a skeleton while loading", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => undefined));
    open(`/acompanhar/${CODE}`);
    expect(await screen.findByRole("status", { name: "Carregando" })).toBeInTheDocument();
  });
});
