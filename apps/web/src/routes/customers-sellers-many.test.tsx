import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customer, customersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const sellers = Array.from({ length: 2500 }, (_, index) => ({ code: index + 1, name: index === 1999 ? "Zélia Çabral" : `Vendedor ${index + 1}`, active: true }));
const handlers = {
  "GET /customers": { body: customersPage([customer()]) },
  "GET /sellers": { body: { items: sellers } },
};

describe("Clientes: Filtro com muitos vendedores", () => {
  it("is a searchable select (no chips): accent-insensitive search, windowed list, one seller sent to the API", async () => {
    const { user, calls } = renderApp("/clientes", { handlers, role: "manager" });
    await screen.findByRole("heading", { level: 2, name: "1 cliente" });
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(sheet).queryByRole("button", { pressed: true })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("combobox", { name: "Vendedor" }));
    expect(screen.getAllByRole("option").length).toBeLessThan(40);
    await user.type(await screen.findByRole("combobox", { name: "Pesquisar vendedor" }), "zelia cabral");
    await user.click(await screen.findByRole("option", { name: "Zélia Çabral" }));
    await user.keyboard("{Escape}");
    expect(within(sheet).getByRole("combobox", { name: "Vendedor" })).toHaveTextContent("Zélia Çabral");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").at(-1)?.search.get("sellerCode")).toBe("2000"));
  }, 30_000);
});
