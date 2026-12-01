import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customerDetail, orderEntryConfiguration } from "../test/fixtures";
import { apiError, callsTo, renderApp, type Handlers } from "../test/harness";

const view = (selection: Record<string, unknown> | null) => ({
  customerCode: 1001,
  tableCode: 5,
  tableName: "Tabela Padrão",
  options: [
    { versionId: 12, effectiveFrom: "2026-11-01T03:00:00.000Z", effectiveFromDate: "2026-11-01", label: "Vigência 01/11/2026", current: true },
    { versionId: 9, effectiveFrom: "2026-08-17T03:00:00.000Z", effectiveFromDate: "2026-08-17", label: "Vigência 17/08/2026", current: false },
  ],
  selection,
  effectiveVersionId: 12,
  effectiveSource: "current",
});

const stored = (patch: Record<string, unknown> = {}) => ({
  versionId: 9,
  validUntil: "2026-12-20",
  validUntilAt: "2026-12-21T02:59:59.999Z",
  active: true,
  version: 3,
  updatedAt: "2026-12-01T12:00:00.000Z",
  updatedByName: "Gerente",
  ...patch,
});

const handlers = (extra: Handlers = {}): Handlers => ({
  "GET /order-entry/configuration": { body: { ...orderEntryConfiguration, general: { ...orderEntryConfiguration.general, clientEditEnabled: true } } },
  "GET /customers/:code": { body: customerDetail({ code: 1001 }) },
  "GET /customers/:code/price-version": { body: view(null) },
  ...extra,
});

describe("Ficha do cliente: versão da tabela de preço (PRICEVER-1)", () => {
  it("seller sees no field and never calls the endpoint", async () => {
    const { user, calls } = renderApp("/clientes/1001", { role: "seller", handlers: handlers() });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByLabelText("Telefone");
    expect(within(dialog).queryByText("Versão da tabela de preço")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Válido até")).not.toBeInTheDocument();
    expect(calls.filter((call) => call.path === "/customers/1001/price-version")).toHaveLength(0);
  });

  it("manager sees Vigente by default, with both fields", async () => {
    const { user } = renderApp("/clientes/1001", { role: "manager", handlers: handlers() });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Versão da tabela de preço")).toBeInTheDocument();
    expect(within(dialog).getByText("Vigente")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Válido até")).toHaveValue("");
  });

  it("shows Vigente when the stored choice already lapsed", async () => {
    const { user } = renderApp("/clientes/1001", {
      role: "admin",
      handlers: handlers({ "GET /customers/:code/price-version": { body: view(stored({ active: false })) } }),
    });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Vigente")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Válido até")).toHaveValue("");
  });

  it("requires the date and sends PUT with expectedVersion", async () => {
    const { user, calls } = renderApp("/clientes/1001", {
      role: "manager",
      handlers: handlers({
        "GET /customers/:code/price-version": { body: view(stored()) },
        "PUT /customers/:code/price-version": { body: view(stored({ versionId: 12, version: 4 })) },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByDisplayValue("2026-12-20");
    await user.click(within(dialog).getByLabelText("Versão da tabela de preço"));
    await user.click(await screen.findByRole("option", { name: "Vigência 01/11/2026" }));
    const date = within(dialog).getByLabelText("Válido até");
    await user.clear(date);
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(await within(dialog).findByText("Informe a data.")).toBeInTheDocument();
    expect(callsTo(calls, "PUT", "/customers/1001/price-version")).toHaveLength(0);
    await user.type(date, "2026-12-30");
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(callsTo(calls, "PUT", "/customers/1001/price-version")).toHaveLength(1));
    expect(callsTo(calls, "PUT", "/customers/1001/price-version")[0]?.body).toEqual({ versionId: 12, validUntil: "2026-12-30", expectedVersion: 3 });
    expect(callsTo(calls, "PATCH", "/customers/1001")).toHaveLength(0);
  });

  it("back to Vigente sends both null", async () => {
    const { user, calls } = renderApp("/clientes/1001", {
      role: "manager",
      handlers: handlers({
        "GET /customers/:code/price-version": { body: view(stored()) },
        "PUT /customers/:code/price-version": { body: view(null) },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByDisplayValue("2026-12-20");
    await user.click(within(dialog).getByLabelText("Versão da tabela de preço"));
    await user.click(await screen.findByRole("option", { name: "Vigente" }));
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(callsTo(calls, "PUT", "/customers/1001/price-version")).toHaveLength(1));
    expect(callsTo(calls, "PUT", "/customers/1001/price-version")[0]?.body).toEqual({ versionId: null, validUntil: null, expectedVersion: 3 });
  });

  it("409 version_conflict reloads and explains", async () => {
    const { user, calls } = renderApp("/clientes/1001", {
      role: "manager",
      handlers: handlers({ "PUT /customers/:code/price-version": apiError(409, "version_conflict", "x") }),
    });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Versão da tabela de preço");
    await user.click(within(dialog).getByLabelText("Versão da tabela de preço"));
    await user.click(await screen.findByRole("option", { name: "Vigência 17/08/2026" }));
    await user.type(within(dialog).getByLabelText("Válido até"), "2026-12-30");
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(await within(dialog).findByText(/alterada por outra pessoa/)).toBeInTheDocument();
    await waitFor(() => expect(callsTo(calls, "GET", "/customers/1001/price-version").length).toBeGreaterThan(1));
  });

  it("422 shows the server message", async () => {
    const { user } = renderApp("/clientes/1001", {
      role: "manager",
      handlers: handlers({ "PUT /customers/:code/price-version": apiError(422, "validation_failed", "A data deve ser hoje ou posterior.") }),
    });
    await user.click(await screen.findByRole("button", { name: "Editar cliente" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Versão da tabela de preço");
    await user.click(within(dialog).getByLabelText("Versão da tabela de preço"));
    await user.click(await screen.findByRole("option", { name: "Vigência 17/08/2026" }));
    await user.type(within(dialog).getByLabelText("Válido até"), "2026-01-01");
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(await within(dialog).findByText("A data deve ser hoje ou posterior.")).toBeInTheDocument();
  });
});
