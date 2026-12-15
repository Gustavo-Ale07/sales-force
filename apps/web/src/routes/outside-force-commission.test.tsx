import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { callsTo, renderApp } from "../test/harness";

afterEach(cleanup);

const handlers = {
  "GET /goals": { body: { month: "2026-11", goalsSyncedAt: null, salesSyncedAt: null, total: { revenue: { target: null, realized: null, percent: null }, positivation: null }, bySeller: [] } },
  "GET /sellers": {
    body: {
      items: [
        { code: 7, name: "Vendedor Alfa", active: true },
        { code: 8, name: "Vendedor Beta", active: true },
      ],
    },
  },
  "GET /force-config/commission-outside-sellers": { body: { sellers: [{ sellerCode: 7, name: "Vendedor Alfa" }], updatedAt: "2026-12-01T00:00:00.000Z" } },
  "PUT /force-config/commission-outside-sellers": (request: { body: unknown }) => ({ body: { sellers: [], updatedAt: "2026-12-02T00:00:00.000Z", echo: request.body } }),
};
const wait = { timeout: 8000 };

describe("Parâmetros: Comissão fora do Force", () => {
  it("lists, searches, adds, removes and saves the whole list", async () => {
    const { user, calls } = renderApp("/parametros?aba=comissao-fora", { handlers, role: "manager" });
    expect(await screen.findByText("Vendedor Alfa", undefined, wait)).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Buscar vendedor" }));
    // Already-marked sellers are not offered again.
    expect(screen.queryByRole("option", { name: /Alfa/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole("combobox", { name: "Buscar vendedor" }), "bet");
    await user.click(await screen.findByRole("option", { name: /Vendedor Beta/ }, wait));
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    expect(screen.getByText("Vendedor Beta")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remover Vendedor Alfa" }));
    expect(screen.queryByText("Vendedor Alfa")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(callsTo(calls, "PUT", "/force-config/commission-outside-sellers").at(-1)?.body).toEqual({ sellerCodes: [8] }), wait);
  }, 30_000);

  it("shows the empty state and offers nothing to a role without access", async () => {
    const empty = renderApp("/parametros?aba=comissao-fora", {
      handlers: { ...handlers, "GET /force-config/commission-outside-sellers": { body: { sellers: [], updatedAt: null } } },
      role: "admin",
    });
    expect(await screen.findByText("Nenhum vendedor", undefined, wait)).toBeInTheDocument();
    empty.unmount();
    renderApp("/parametros?aba=comissao-fora", { handlers, role: "seller" });
    expect(await screen.findByText("Acesso negado", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Comissão fora do Force" })).not.toBeInTheDocument();
  }, 30_000);
});
