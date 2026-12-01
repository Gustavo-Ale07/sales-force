import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { product, productsPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const groups = {
  "GET /product-groups": {
    body: {
      items: [
        { code: 30, name: "Balões", parentCode: null, degree: 1, hasChildren: true, subtreeCodes: [30, 31] },
        { code: 31, name: "Látex", parentCode: 30, degree: 2, hasChildren: false, subtreeCodes: [31] },
        { code: 40, name: "Velas", parentCode: null, degree: 1, hasChildren: false, subtreeCodes: [40] },
      ],
      hierarchical: true,
      hasUngrouped: false,
    },
  },
};
const handlers = { ...groups, "GET /products": { body: productsPage([product()]) } };

describe("Catálogo: Filtro (Grupo e Subgrupo)", () => {
  it("searchable multi-selection: several groups go to the API as `groups`; one as `group`; Limpar empties", async () => {
    const { user, calls, router } = renderApp("/produtos", { handlers });
    await screen.findByText("Balão látex 9 pol. vermelho");
    await user.click(await screen.findByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("combobox", { name: "Grupo" }));
    const list = await screen.findByRole("listbox", { name: "Pesquisar grupo" });
    await user.click(within(list).getByRole("option", { name: "Balões" }));
    // The panel stays open for the next pick, and the search narrows the list.
    await user.type(screen.getByRole("combobox", { name: "Pesquisar grupo" }), "vel");
    expect(within(screen.getByRole("listbox", { name: "Pesquisar grupo" })).queryByRole("option", { name: "Balões" })).not.toBeInTheDocument();
    await user.click(within(screen.getByRole("listbox", { name: "Pesquisar grupo" })).getByRole("option", { name: "Velas" }));
    await user.keyboard("{Escape}");
    expect(within(sheet).getByRole("combobox", { name: "Grupo" })).toHaveTextContent("2 selecionados");
    // Not applied yet.
    expect(callsTo(calls, "GET", "/products").at(-1)?.search.has("groups")).toBe(false);
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/products").at(-1)?.search.get("groups")).toBe("30,40"));
    expect(callsTo(calls, "GET", "/products").at(-1)?.search.has("group")).toBe(false);
    expect(router.state.location.search).toMatchObject({ groups: [30, 40] });
    expect(await screen.findByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filtro · 2" }));
    const again = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(again).getByRole("combobox", { name: "Grupo" })).toHaveTextContent("2 selecionados");
    await user.click(within(again).getByRole("button", { name: "Limpar" }));
    await user.click(within(again).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("groups"));
    expect(screen.getByRole("button", { name: "Filtro" })).toBeInTheDocument();
  });

  it("Subgrupo follows the chosen Grupo; one subgroup is sent as `group` (older link form)", async () => {
    const { user, calls, router } = renderApp("/produtos", { handlers });
    await screen.findByText("Balão látex 9 pol. vermelho");
    await user.click(await screen.findByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("combobox", { name: "Grupo" }));
    await user.click(within(await screen.findByRole("listbox", { name: "Pesquisar grupo" })).getByRole("option", { name: "Velas" }));
    await user.keyboard("{Escape}");
    // Velas has no subgrupo: the Subgrupo field is not offered.
    expect(within(sheet).queryByRole("combobox", { name: "Subgrupo" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("combobox", { name: "Grupo" }));
    await user.click(within(await screen.findByRole("listbox", { name: "Pesquisar grupo" })).getByRole("option", { name: "Velas" }));
    await user.click(within(screen.getByRole("listbox", { name: "Pesquisar grupo" })).getByRole("option", { name: "Balões" }));
    await user.keyboard("{Escape}");
    await user.click(within(sheet).getByRole("combobox", { name: "Subgrupo" }));
    await user.click(within(await screen.findByRole("listbox", { name: "Pesquisar subgrupo" })).getByRole("option", { name: "Látex" }));
    await user.keyboard("{Escape}");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/products").at(-1)?.search.get("group")).toBe("31"));
    expect(router.state.location.search).toMatchObject({ group: 31 });
  });

  it("an older link with group=31 opens with Balões / Látex selected", async () => {
    const { user, calls } = renderApp("/produtos?group=31", { handlers });
    await screen.findByText("Balão látex 9 pol. vermelho");
    expect(callsTo(calls, "GET", "/products").at(-1)?.search.get("group")).toBe("31");
    await user.click(await screen.findByRole("button", { name: "Filtro · 2" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(sheet).getByRole("combobox", { name: "Grupo" })).toHaveTextContent("Balões");
    expect(within(sheet).getByRole("combobox", { name: "Subgrupo" })).toHaveTextContent("Látex");
  });
});
