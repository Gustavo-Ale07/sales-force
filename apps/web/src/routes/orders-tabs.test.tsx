import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { orderListItem, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const handlers = { "GET /orders": { body: ordersPage([orderListItem()]) } };

describe("Vendas: abas Não enviados / Enviados", () => {
  it("opens on Todos (no group sent to the API, no Situação) and Não enviados / Enviados narrow it", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(callsTo(calls, "GET", "/orders").at(-1)?.search.has("group")).toBe(false);
    expect(screen.queryByRole("radio", { name: "Enviados" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filtro" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    const pick = async (field: string, option: string) => {
      await user.click(within(sheet).getByRole("combobox", { name: field }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    expect(within(sheet).getByRole("combobox", { name: "Pedidos" })).toHaveTextContent("Todos");
    expect(within(sheet).queryByRole("combobox", { name: "Situação" })).not.toBeInTheDocument();
    await pick("Pedidos", "Não enviados");
    await pick("Situação", "Salvo");
    await pick("Pedidos", "Enviados");
    expect(within(sheet).getByRole("combobox", { name: "Situação" })).not.toHaveTextContent("Salvo");
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/orders").at(-1)?.search.get("group")).toBe("sent"));
    expect(router.state.location.search).toMatchObject({ group: "sent" });
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();
  });

  it("an older link with an explicit group=unsent keeps filtering by Não enviados", async () => {
    const { calls } = renderApp("/pedidos?group=unsent", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(callsTo(calls, "GET", "/orders").at(-1)?.search.get("group")).toBe("unsent");
  });

  it("a link with a Sankhya stage lands on Enviados", async () => {
    const { calls } = renderApp("/pedidos?stage=invoiced", { handlers });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(callsTo(calls, "GET", "/orders").at(-1)?.search.get("group")).toBe("sent");
  });

  it("the list shows ONE situation label per order, with no second line of Sankhya jargon", async () => {
    const order = orderListItem({ status: "sent", erpStatus: { code: 0, label: "Pendente", invoiceNumber: null, checkedAt: "2026-11-10T12:00:00.000Z" }, erpBilling: { state: "sent" } });
    renderApp("/pedidos?group=sent", { handlers: { "GET /orders": { body: ordersPage([order]) } } });
    await screen.findAllByText("Comercial Alfa Ltda");
    expect(screen.queryByText("Enviado (sem confirmação)")).not.toBeInTheDocument();
    expect(screen.queryByText(/Sankhya: Pendente/)).not.toBeInTheDocument();
  });
});
