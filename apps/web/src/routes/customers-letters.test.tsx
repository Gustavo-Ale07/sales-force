import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customer, customersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const handlers = {
  "GET /customers": { body: customersPage([customer()]) },
  "GET /customers/letters": { body: { letters: [{ letter: "A", count: 3 }, { letter: "C", count: 12 }, { letter: "#", count: 1 }] } },
};

describe("Clientes: letra no Filtros", () => {
  it("offers only letters with data in the sheet, filters by the chosen one (URL + API) and clears it", async () => {
    const { user, calls, router } = renderApp("/clientes", { handlers });
    await screen.findByRole("heading", { level: 2, name: "1 cliente" });
    expect(screen.queryByRole("navigation", { name: "Índice alfabético" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("combobox", { name: "Letra" }));
    expect(screen.queryByRole("option", { name: "B" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "C" }));
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").at(-1)?.search.get("initial")).toBe("C"));
    expect(router.state.location.search).toMatchObject({ initial: "C" });
    await user.click(await screen.findByRole("button", { name: "Filtro · 1" }));
    const again = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(again).getByRole("button", { name: "Limpar" }));
    await user.click(within(again).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("initial"));
  });

  it("an invalid initial in the URL is ignored", async () => {
    const { calls } = renderApp("/clientes?initial=zz", { handlers });
    await screen.findByRole("heading", { level: 2, name: "1 cliente" });
    expect(callsTo(calls, "GET", "/customers").at(-1)?.search.has("initial")).toBe(false);
  });
});
