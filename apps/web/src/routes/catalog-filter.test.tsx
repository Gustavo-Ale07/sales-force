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
  it("replaces the group selects by a Filtro button; opens, selects, Limpar, Aplicar and shows the count", async () => {
    const { user, calls, router } = renderApp("/produtos", { handlers });
    await screen.findByText("Balão látex 9 pol. vermelho");
    expect(screen.queryByRole("combobox", { name: "Grupo" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(sheet).getByRole("group", { name: "Grupo" })).toBeInTheDocument();
    // Subgrupo only appears once a Grupo with children is chosen.
    expect(within(sheet).queryByRole("group", { name: "Subgrupo" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Balões" }));
    await user.click(within(sheet).getByRole("button", { name: "Látex" }));
    await user.click(within(sheet).getByRole("button", { name: "Limpar" }));
    expect(within(sheet).getByRole("button", { name: "Balões" })).toHaveAttribute("aria-pressed", "false");
    expect(within(sheet).queryByRole("group", { name: "Subgrupo" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Balões" }));
    await user.click(within(sheet).getByRole("button", { name: "Látex" }));
    // Not applied yet.
    expect(callsTo(calls, "GET", "/products").at(-1)?.search.has("group")).toBe(false);
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/products").at(-1)?.search.get("group")).toBe("31"));
    expect(router.state.location.search).toMatchObject({ group: 31 });
    expect(await screen.findByRole("button", { name: "Filtro · 2" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filtro · 2" }));
    const again = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(again).getByRole("button", { name: "Balões" })).toHaveAttribute("aria-pressed", "true");
    expect(within(again).getByRole("button", { name: "Látex" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(again).getByRole("button", { name: "Limpar" }));
    await user.click(within(again).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("group"));
    expect(screen.getByRole("button", { name: "Filtro" })).toBeInTheDocument();
  });
});
