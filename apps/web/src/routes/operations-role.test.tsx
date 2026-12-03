import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { navItemsFor } from "../components/nav-items";
import { toAuthUser } from "../lib/api-auth-client";
import { customersPage, dashboard, ordersPage } from "../test/fixtures";
import { openUserMenu, renderApp, type Handlers } from "../test/harness";

const handlers = (): Handlers => ({
  "GET /dashboard": { body: dashboard() },
  "GET /customers": { body: customersPage([]) },
  "GET /orders": { body: ordersPage([]) },
});

const ALLOWED = ["/auth/session"];

describe("Perfil Operações (a tela Aguardando liberação saiu do menu, dono 2026-12-03)", () => {
  it("labels the role Operações", () => {
    const user = toAuthUser({ id: "0190a000-0000-7000-8000-000000000001", username: "op", displayName: "Op", role: "operations", sellerCodes: [] } as never);
    expect(user.roleLabel).toBe("Operações");
  });

  it("navItemsFor gives no menu item, whatever the flags", () => {
    expect(navItemsFor("operations", true, false)).toEqual([]);
    expect(navItemsFor("operations", false, true)).toEqual([]);
  });

  it.each(["/", "/pedidos", "/clientes", "/produtos", "/aprovacoes", "/integracao", "/configuracoes", "/pedidos/novo", "/aguardando-liberacao"])(
    "sends %s to Meu perfil, with no redirect loop",
    async (path) => {
      const { router } = renderApp(path, { handlers: handlers(), role: "operations" });
      await waitFor(() => expect(router.state.location.pathname).toBe("/perfil"));
      expect(await screen.findByRole("button", { name: "Trocar foto" })).toBeInTheDocument();
    },
  );

  it("shows Meu perfil: photo controls, no sync block, no release-queue, sync or seller requests, and Sair in the user menu", async () => {
    const { calls, user } = renderApp("/perfil", { handlers: handlers(), role: "operations" });
    expect(await screen.findByRole("button", { name: "Trocar foto" })).toBeInTheDocument();
    expect(screen.queryByText("Sincronização")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sincronizar agora" })).toBeNull();
    await openUserMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Sair" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Atualizar dados" })).toBeNull();
    expect(calls.map((call) => call.path).filter((path) => !ALLOWED.includes(path))).toEqual([]);
  });
});
