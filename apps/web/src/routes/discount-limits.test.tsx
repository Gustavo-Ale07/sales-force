import { waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customersPage, customerDetail, dashboard, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const shellData = {
  "GET /dashboard": { body: dashboard() },
  "GET /customers": { body: customersPage([]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /orders": { body: ordersPage([]) },
};

// W-39 screen (`discount-limits.tsx`) stays in the code but is out of the Phase 1 view (owner, 2026-11-30): the address goes to the Início.
describe("W-39 discount limits (hidden in Phase 1)", () => {
  it("sends every role who types /limites-desconto to the Início without asking for the limits", async () => {
    for (const role of ["seller", "manager", "admin"] as const) {
      const { router, calls, unmount } = renderApp("/limites-desconto", { handlers: shellData, role });
      await waitFor(() => expect(router.state.location.pathname).toBe("/"));
      expect(callsTo(calls, "GET", "/discount-limits")).toHaveLength(0);
      unmount();
    }
  });
});
