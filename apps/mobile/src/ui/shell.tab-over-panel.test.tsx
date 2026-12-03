import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncManager, SyncStatus } from "@salesforce/mobile-db";
import { account, fakeAuth, fakeDependencies, fakeLocalOrders } from "../test-doubles";
import type { OfflineServices } from "../offline/services";
import { Shell } from "./shell";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };

function offlineWithGoals(): OfflineServices {
  const sync: SyncManager = {
    sync: jest.fn(async () => idle) as unknown as SyncManager["sync"],
    getStatus: () => idle,
    subscribe: () => () => undefined,
    refresh: async () => idle,
  };
  return {
    unsentWork: async () => 0,
    endSession: async () => ({ cleared: true, unsent: 0 }),
    wipeAll: async () => undefined,
    session: { load: async () => ({ account, lastOnlineAt: new Date().toISOString() }), remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
    forAccount: () => ({
      repositories: fakeDependencies().repositories,
      localOrders: fakeLocalOrders(),
      pendingCustomers: { create: jest.fn(), submit: jest.fn(), assignSeller: jest.fn(), creationAvailable: async () => true, list: async () => [], resend: async () => undefined, discard: async () => undefined },
      sync,
      goals: { cached: async () => null, load: async () => null },
    }),
  };
}

const mount = () => render(<Shell dependencies={fakeDependencies({ auth: fakeAuth({ getSession: async () => account }), offline: offlineWithGoals() })} />);

describe("a tap on the bottom bar always lands on that tab", () => {
  it.each(["Clientes", "Vendas", "Catálogo", "Perfil"])("Metas opened from Início is closed by a tap on %s", async (label) => {
    await mount();
    await screen.findByText("Olá, Ana Vendedora");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir metas" }));
    expect(await screen.findByLabelText("Voltar para Início")).toBeTruthy();

    await fireEvent.press(screen.getByRole("tab", { name: label }));

    await waitFor(() => expect(screen.queryByLabelText("Voltar para Início")).toBeNull());
    expect(screen.getByRole("tab", { name: label }).props.accessibilityState.selected).toBe(true);
  });

  it("a tap on Início while Metas is open returns to the Início itself", async () => {
    await mount();
    await screen.findByText("Olá, Ana Vendedora");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir metas" }));
    expect(await screen.findByLabelText("Voltar para Início")).toBeTruthy();

    await fireEvent.press(screen.getByRole("tab", { name: "Início" }));

    await waitFor(() => expect(screen.queryByLabelText("Voltar para Início")).toBeNull());
    expect(screen.getByText("Olá, Ana Vendedora")).toBeTruthy();
  });
});
