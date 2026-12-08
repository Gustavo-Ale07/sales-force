import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Linking } from "react-native";
import type { MyPortfolio } from "@salesforce/contracts";
import type { Account } from "../auth/auth-port";
import { createMobileApiClient } from "../data/api";
import { setLastChoiceStore } from "../data/last-choice";
import { createManagementPort } from "../data/management";
import { createPortfolioPort } from "../data/portfolio";
import { account, fakeAuth, fakeDependencies } from "../test-doubles";
import { scriptedFetch } from "../test-support";
import { Shell } from "./shell";

// Every way the app writes outside its database: none of them may be touched by these screens.
const mockWrites: string[] = [];
jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async (key: string) => void mockWrites.push(`secure:${key}`),
  deleteItemAsync: async () => undefined,
}));

const portfolio: MyPortfolio = {
  month: "2026-11",
  syncedAt: "2026-11-30T12:00:00.000Z",
  counts: { active: 81, atRisk: 2, stopped: 1, total: 84 },
  newCustomers: 3,
  reactivated: 4,
  atRisk: [
    { customerCode: 1, name: "PAPELARIA PONTO CERTO", city: "JUNDIAÍ", months: 5, phone: "(11) 4521-0000" },
    { customerCode: 2, name: "DOCE SABOR", city: null, months: 4, phone: null },
  ],
  stopped: [{ customerCode: 3, name: "MERCADO DOCE LAR", city: "LIMEIRA", months: 9, phone: "19 99999-0000" }],
};

function recorded() {
  const script = scriptedFetch((request) =>
    request.url.endsWith("/portfolio/mine") ? { status: 200, body: portfolio } : { status: 403, body: { code: "forbidden", message: "x" } },
  );
  const api = createMobileApiClient("https://force.test/api/v1", { fetch: script.fetch });
  return { requests: script.requests, urls: () => script.requests.map((request) => request.url), ports: { portfolio: createPortfolioPort(api), management: createManagementPort(api) } };
}

const offlineStub = (remembered: unknown[]) =>
  ({
    session: { load: async () => null, remember: async (value: unknown) => void remembered.push(value), rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
    forAccount: () => null,
  }) as never;

const mount = (signedIn: Account, overrides: object) => render(<Shell dependencies={fakeDependencies({ auth: fakeAuth({ getSession: async () => signedIn }), ...overrides })} />);

const openCustomers = async () => fireEvent.press(await screen.findByRole("tab", { name: "Clientes" }));

describe("shell: the seller's Carteira", () => {
  beforeEach(() => {
    mockWrites.length = 0;
  });

  it("shows what /portfolio/mine returns, dials from the row, never touches /management and persists nothing", async () => {
    const dial = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
    const stored: string[] = [];
    setLastChoiceStore({ load: async () => null, save: async (key: string) => void stored.push(key) } as never);
    const remembered: unknown[] = [];
    const server = recorded();
    // Even a flag sent by mistake gives a seller no panel.
    await mount({ ...account, managementPanel: true }, { ...server.ports, offline: offlineStub(remembered) });
    await openCustomers();
    expect(server.urls()).toEqual([]);

    await fireEvent.press(screen.getByRole("button", { name: "Carteira" }));

    expect(await screen.findByText("Papelaria Ponto Certo")).toBeTruthy();
    expect(screen.getByText("Jundiaí · há 5 meses")).toBeTruthy();
    expect(screen.getByLabelText("Meus clientes: 81 ativos, 2 em risco, 1 parados")).toBeTruthy();
    expect(screen.getAllByText("em novembro")).toHaveLength(2);
    expect(screen.getByText("há 4 meses")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ligar para Doce Sabor" })).toBeNull();
    expect(screen.queryByText("Mercado Doce Lar")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Ligar para Papelaria Ponto Certo" }));
    expect(dial).toHaveBeenCalledWith("tel:1145210000");
    await fireEvent.press(screen.getByRole("button", { name: "Parados 1" }));
    expect(screen.getByText("Mercado Doce Lar")).toBeTruthy();

    expect(screen.queryByRole("tab", { name: "Gestão" })).toBeNull();
    expect(server.urls()).toEqual(["https://force.test/api/v1/portfolio/mine"]);
    expect(mockWrites).toEqual([]);
    expect(stored).toEqual([]);
    expect(JSON.stringify(remembered)).not.toMatch(/PAPELARIA|MERCADO|4521/);
    dial.mockRestore();
  });

  it("Android Back and a tap on the bar close it, and reopening reads again", async () => {
    let back: (() => void) | undefined;
    const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
      back = () => void handler({} as never);
      return { remove: () => undefined };
    });
    const server = recorded();
    await mount(account, server.ports);
    await openCustomers();
    await fireEvent.press(screen.getByRole("button", { name: "Carteira" }));
    await screen.findByText("Papelaria Ponto Certo");

    await act(async () => back?.());
    await waitFor(() => expect(screen.queryByText("Papelaria Ponto Certo")).toBeNull());
    expect(screen.getByRole("tab", { name: "Clientes" }).props.accessibilityState.selected).toBe(true);

    await fireEvent.press(screen.getByRole("button", { name: "Carteira" }));
    await screen.findByText("Papelaria Ponto Certo");
    await fireEvent.press(screen.getByRole("tab", { name: "Início" }));
    expect(screen.queryByText("Papelaria Ponto Certo")).toBeNull();
    expect(server.urls()).toHaveLength(2);
    spy.mockRestore();
  });

  it.each(["manager", "admin"] as const)("does not exist for the %s, who never requests it", async (role) => {
    const server = recorded();
    await mount({ ...account, role, sellerCodes: [7] }, server.ports);
    await openCustomers();

    expect(screen.queryByRole("button", { name: "Carteira" })).toBeNull();
    expect(server.urls()).toEqual([]);
  });
});
