import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customer, customersPage, orderEntryConfiguration } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const handlers = {
  "GET /order-entry/configuration": { body: { ...orderEntryConfiguration, general: { ...orderEntryConfiguration.general, clientCreationEnabled: true } } },
  "GET /customers": { body: customersPage([customer(), customer({ code: 1002, name: "Beta Ltda", tradeName: "BETA LTDA" }), customer({ code: 1003, name: "Ação Ltda", tradeName: "Acao  ltda" })], 4) },
  "GET /customers/letters": { body: { letters: [{ letter: "A", count: 3 }] } },
  "GET /sellers": { body: { items: [{ code: 7, name: "Vendedor Sete", active: true }, { code: 8, name: "Vendedor Oito", active: true }] } },
};

describe("Clientes: cartão único", () => {
  it("keeps the pill search and Filtro outside the card; Novo cliente sits in the list title row, with the count only in the title", async () => {
    renderApp("/clientes", { handlers });
    const search = await screen.findByRole("searchbox", { name: "Buscar cliente" }, { timeout: 5000 });
    const heading = await screen.findByRole("heading", { level: 2, name: "4 clientes" });
    const root = heading.closest("[aria-busy]") as HTMLElement;
    expect(root).not.toContainElement(search);
    expect(root).toContainElement(screen.getByRole("button", { name: "Novo cliente" }));
    expect(root).not.toContainElement(screen.getByRole("button", { name: "Filtro" }));
    expect(root).toContainElement(screen.getByRole("table"));
    expect(search).toHaveAttribute("placeholder", "Buscar");
    // The filter button sits beside the search field, not inside it.
    expect(search.parentElement).not.toContainElement(screen.getByRole("button", { name: "Filtro" }));
    expect(heading.parentElement).toContainElement(screen.getByRole("button", { name: "Novo cliente" }));
    expect(screen.queryByText("Clientes na carteira")).not.toBeInTheDocument();
    expect(screen.queryByText("Clientes sem tabela de preço")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "A-Z" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "A–Z" })).not.toBeInTheDocument();
  });

  it("uses the singular for one customer", async () => {
    renderApp("/clientes", { handlers: { ...handlers, "GET /customers": { body: customersPage([customer()]) } } });
    expect(await screen.findByRole("heading", { level: 2, name: "1 cliente" })).toBeInTheDocument();
  });

  it("puts Importar itens in the three-dots menu of the list header", async () => {
    const { user } = renderApp("/clientes", { handlers });
    await screen.findByRole("heading", { level: 2, name: "4 clientes" });
    expect(screen.queryByRole("menuitem", { name: "Importar itens" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mais opções da lista" }));
    await user.click(await screen.findByRole("menuitem", { name: "Importar itens" }));
    expect(await screen.findByRole("dialog", { name: "Importar itens do orçamento" })).toBeInTheDocument();
  });

  it("shows the paper plane (svg) with its aria-label on every row", async () => {
    renderApp("/clientes", { handlers });
    await screen.findByText("Comercial Alfa Ltda");
    const buttons = screen.getAllByRole("button", { name: "Enviar para o cliente" });
    expect(buttons).toHaveLength(3);
    const svg = buttons[0]?.querySelector('svg[data-icon="paper-plane"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe("0 0 32 32");
    expect(svg?.getAttribute("fill")).toBe("currentColor");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.querySelector("path")?.getAttribute("d")).toMatch(/^M29\.3,2\.6c/);
  });

  it("shows the paper plane as a borderless 44 px button", async () => {
    renderApp("/clientes", { handlers });
    await screen.findByText("Comercial Alfa Ltda");
    const button = screen.getAllByRole("button", { name: "Enviar para o cliente" })[0] as HTMLElement;
    expect(button.className).toMatch(/size-11/);
    expect(button.className).toMatch(/border-0/);
  });

  it("shows the trade name only when it differs from the legal name (ignoring case and accents)", async () => {
    renderApp("/clientes", { handlers });
    const alfa = (await screen.findByText("Comercial Alfa Ltda")).closest("tr") as HTMLElement;
    expect(within(alfa).getByText("Alfa Festas")).toBeInTheDocument();
    const beta = screen.getByText("Beta Ltda").closest("tr") as HTMLElement;
    expect(within(beta).getAllByText(/beta ltda/i)).toHaveLength(1);
    const acao = screen.getByText("Ação Ltda").closest("tr") as HTMLElement;
    expect(within(acao).queryByText(/Acao/)).not.toBeInTheDocument();
  });

  it("Filtros holds ordering, seller and Sem tabela de preço, with Limpar, Aplicar and the count on the button", async () => {
    const { user, calls, router } = renderApp("/clientes", { handlers });
    await screen.findByRole("heading", { level: 2, name: "4 clientes" });
    expect(screen.queryByRole("combobox", { name: /Tabela de preço/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    // No chips: every selection in the sheet is a select field.
    expect(within(sheet).queryByRole("button", { pressed: true })).not.toBeInTheDocument();
    const order = within(sheet).getByRole("combobox", { name: "Ordenação" });
    expect(order).toHaveTextContent("A-Z");
    await user.click(order);
    await user.click(await screen.findByRole("option", { name: "Z-A" }));
    await user.click(within(sheet).getByRole("checkbox", { name: "Sem tabela de preço" }));
    await user.click(within(sheet).getByRole("button", { name: "Limpar" }));
    expect(within(sheet).getByRole("checkbox", { name: "Sem tabela de preço" })).not.toBeChecked();
    expect(within(sheet).getByRole("combobox", { name: "Ordenação" })).not.toHaveTextContent("Z-A");
    await user.click(within(sheet).getByRole("combobox", { name: "Ordenação" }));
    await user.click(await screen.findByRole("option", { name: "Z-A" }));
    await user.click(within(sheet).getByRole("checkbox", { name: "Sem tabela de preço" }));
    await user.click(within(sheet).getByRole("combobox", { name: "Vendedor" }));
    await user.click(await screen.findByRole("option", { name: "Vendedor Oito" }));    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").at(-1)?.search.get("hasPriceTable")).toBe("false"));
    const last = callsTo(calls, "GET", "/customers").at(-1)?.search;
    expect(last?.get("sort")).toBe("-name");
    expect(last?.get("sellerCode")).toBe("8");
    expect(router.state.location.search).toMatchObject({ sort: "-name", hasPriceTable: "false", sellerCode: 8 });
    expect(await screen.findByRole("button", { name: "Filtro · 3" })).toBeInTheDocument();
  });
});
