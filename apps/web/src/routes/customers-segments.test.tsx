import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customer, customersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const handlers = {
  "GET /customers": { body: customersPage([customer()]) },
  "GET /customers/segments": { body: { total: 40, month: 12, week: 5, today: 1, noOrders30d: 9, never: 3 } },
};

describe("Clientes: cartões de segmento", () => {
  it("shows the server counts, filters by the clicked card (URL + API) and clears on a second click", async () => {
    const { user, calls, router } = renderApp("/clientes", { handlers });
    const card = await screen.findByRole("button", { name: /Positivados na semana/ });
    await waitFor(() => expect(screen.getByRole("button", { name: /Positivados na semana/ })).toHaveTextContent("5"));
    expect(card).toHaveAttribute("aria-pressed", "false");
    await user.click(card);
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").at(-1)?.search.get("segment")).toBe("week"));
    expect(router.state.location.search).toMatchObject({ segment: "week" });
    expect(await screen.findByRole("button", { name: /Positivados na semana/ })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: /Positivados na semana/ }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("segment"));
  });

  it("reads the segment and the extra filters from the URL into the request", async () => {
    const { calls } = renderApp("/clientes?segment=never&personType=J&state=sp&city=Campinas&financial=overdue", { handlers });
    await screen.findByRole("heading", { level: 2, name: "1 cliente" });
    const search = callsTo(calls, "GET", "/customers").at(-1)?.search;
    expect(search?.get("segment")).toBe("never");
    expect(search?.get("personType")).toBe("J");
    expect(search?.get("state")).toBe("SP");
    expect(search?.get("city")).toBe("Campinas");
    expect(search?.get("financial")).toBe("overdue");
  });
});
