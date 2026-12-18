import type { ApiSchema } from "@salesforce/contracts/client";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { apiError, callsTo, renderApp, type Handlers } from "../test/harness";
import { notificationTarget } from "./notificacoes";
import { parameterTabsFor } from "./parameters";

// Invented figures only.
const view: ApiSchema<"OwnerView"> = {
  today: "2030-03-14",
  syncedAt: "2030-03-14T14:05:00.000Z",
  forecast: {
    month: "2030-03",
    invoiced: "40000.00",
    goal: "200000.00",
    outlook: {
      expected: "90000.00",
      low: "80000.00",
      high: "100000.00",
      goalPercent: "45.0",
      closedDays: 9,
      remainingDays: 11,
      curve: [
        { workDay: 1, current: "1000.00", previous: "2000.00" },
        { workDay: 2, current: null, previous: "3000.00" },
      ],
    },
  },
  attention: [{ kind: "sales_below", value: "-12" }],
  receivables: {
    overdue: "15000.00",
    upTo30: "0.00",
    from31To90: "5000.00",
    over90: "10000.00",
    next30: "20000.00",
    debtors: [{ customerCode: 1, name: "CLIENTE FICTICIO", value: "15000.00", days: 120 }],
    coming: [],
  },
  customers: { entered: 2, newCustomers: 1, reactivated: 1, stopped: 5, active: 30, atRisk: 4, stoppedTotal: 8, atRiskList: [] },
  production: null,
  growth: { month: "2030-02", previous: "2030-01", states: [{ uf: "SP", value: "50000.00", previous: "40000.00", changePercent: "25.0" }] },
  incomplete: null,
  goalGap: null,
  dropped: { total: 0, items: [] },
  dependency: { percent: "33.0", total: "90000.00", customers: [] },
};

const granted: Handlers = {
  "GET /owner-view/access": { body: { granted: true, digestEnabled: false, canGrant: true } },
  "GET /owner-view": { body: view },
};

describe("owner view", () => {
  it("is the Início of a granted person, with missing cards never shown as zero", async () => {
    const { user } = renderApp("/", { handlers: granted });
    expect(await screen.findByRole("heading", { name: "Como estão as vendas hoje" })).toBeInTheDocument();
    expect(await screen.findByText("Quinta, 14 de março de 2030")).toBeInTheDocument();
    const production = screen.getByLabelText("O que produzir primeiro");
    expect(within(production).getByText("Sem dados agora")).toBeInTheDocument();
    expect(screen.getByText("− 12%")).toBeInTheDocument();
    expect(screen.getByText("− 3 no mês")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ver quem deve" }));
    const dialog = await screen.findByRole("dialog", { name: "Quem deve" });
    expect(within(dialog).getByText("Cliente Ficticio")).toBeInTheDocument();
  });

  it("opens the list of states when the person has no access to Gestão", async () => {
    const { user } = renderApp("/", { handlers: granted });
    await user.click(await screen.findByRole("button", { name: "Abrir o mapa" }));
    expect(await screen.findByRole("dialog", { name: "Onde estou crescendo?" })).toBeInTheDocument();
  });

  it("keeps the usual Início and asks for no figures without the grant", async () => {
    const { calls } = renderApp("/", { handlers: { "GET /owner-view/access": { body: { granted: false, digestEnabled: false, canGrant: false } } } });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    expect(callsTo(calls, "GET", "/owner-view")).toHaveLength(0);
  });

  it("shows a popup and a retry when the figures cannot be read", async () => {
    const { user } = renderApp("/", { handlers: { ...granted, "GET /owner-view": apiError(500, "internal_error", "Falha") } });
    const dialog = await screen.findByRole("dialog", { name: "Não foi possível carregar as vendas" });
    await user.click(within(dialog).getByRole("button", { name: "Entendi" }));
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("turns the 7h summary on in the profile", async () => {
    const { user, calls } = renderApp("/perfil", {
      handlers: { ...granted, "PUT /owner-view/digest": { body: { granted: true, digestEnabled: true, canGrant: true } } },
    });
    const toggle = await screen.findByRole("switch", { name: "Resumo do dia às 7h" });
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(callsTo(calls, "PUT", "/owner-view/digest")[0]?.body).toEqual({ enabled: true });
  });

  it("lets the administrator grant the view to a person", async () => {
    const accountId = "00000000-0000-7000-8000-000000000001";
    const person = { accountId, name: "PESSOA FICTICIA", role: "manager", granted: false, email: null, extraEmails: [] };
    const { user, calls } = renderApp("/parametros?aba=visao-dono", {
      role: "admin",
      handlers: {
        "GET /owner-view/accounts": { body: { accounts: [person], recipients: [] } },
        "PUT /owner-view/accounts/:id": { body: { accounts: [{ ...person, granted: true }], recipients: [] } },
      },
    });
    const toggle = await screen.findByRole("switch", { name: "Visão do dono para Pessoa Ficticia" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(callsTo(calls, "PUT", `/owner-view/accounts/${accountId}`)[0]?.body).toEqual({ granted: true });
  });

  it("keeps further addresses of a person and a list of who only receives the summary", async () => {
    const accountId = "00000000-0000-7000-8000-000000000001";
    const person = { accountId, name: "PESSOA FICTICIA", role: "manager", granted: true, email: "dono@example.test", extraEmails: [] as string[] };
    let recipients: string[] = [];
    const { user, calls } = renderApp("/parametros?aba=visao-dono", {
      role: "admin",
      handlers: {
        "GET /owner-view/accounts": () => ({ body: { accounts: [person], recipients } }),
        "PUT /owner-view/accounts/:id": () => ({ body: { accounts: [{ ...person, extraEmails: ["segundo@example.test", "terceiro@example.test"] }], recipients } }),
        "PUT /owner-view/recipients": () => {
          recipients = ["socio@example.test"];
          return { body: { accounts: [person], recipients } };
        },
      },
    });

    // More than one address for the same person, saved together.
    const others = await screen.findByLabelText("Outros e-mails de Pessoa Ficticia");
    await user.type(others, "Segundo@example.test, terceiro@example.test");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(callsTo(calls, "PUT", `/owner-view/accounts/${accountId}`)).toHaveLength(1));
    expect(callsTo(calls, "PUT", `/owner-view/accounts/${accountId}`)[0]?.body).toEqual({
      granted: true,
      email: "dono@example.test",
      extraEmails: ["segundo@example.test", "terceiro@example.test"],
    });

    // Someone with no account at all: only the e-mail.
    expect(await screen.findByText("Nenhum e-mail")).toBeInTheDocument();
    await user.type(screen.getByLabelText("E-mail que só recebe o resumo"), "Socio@example.test");
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    expect(await screen.findByText("socio@example.test")).toBeInTheDocument();
    expect(callsTo(calls, "PUT", "/owner-view/recipients")[0]?.body).toEqual({ emails: ["socio@example.test"] });
  });

  it("offers the grant tab to the administrator and to whoever the server says may grant, and opens the Início from the summary notification", () => {
    expect(parameterTabsFor("admin").map((tab) => tab.value)).toContain("visao-dono");
    expect(parameterTabsFor("manager", true).map((tab) => tab.value)).not.toContain("visao-dono");
    expect(parameterTabsFor("manager", true, true).map((tab) => tab.value)).toContain("visao-dono");
    expect(notificationTarget({ refType: "owner_view", refId: "2030-03-14" })).toEqual({ to: "/" });
  });
});
