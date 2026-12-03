import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { SyncManager, SyncStatus } from "@salesforce/mobile-db";
import { account, draftRecord, fakeAuth, fakeDependencies, fakeLocalOrders } from "../test-doubles";
import type { LocalOrdersPort } from "../offline/local-orders";
import type { OfflineServices } from "../offline/services";
import type { PushPort, PushTarget } from "../push/push-registration";
import { Shell } from "./shell";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };

function fakeOffline(localOrders: LocalOrdersPort, backgroundRefresh?: SyncManager["backgroundRefresh"]) {
  const sync: SyncManager = { sync: jest.fn(async () => idle), getStatus: () => idle, subscribe: () => () => undefined, refresh: async () => idle, ...(backgroundRefresh === undefined ? {} : { backgroundRefresh }) };
  const offline: OfflineServices = {
    unsentWork: async () => 0,
    endSession: async () => ({ cleared: true, unsent: 0 }),
    wipeAll: async () => undefined,
    session: { load: async () => null, remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
    forAccount: () => ({
      repositories: fakeDependencies().repositories,
      localOrders,
      pendingCustomers: { create: jest.fn(), submit: jest.fn(), assignSeller: jest.fn(), creationAvailable: async () => true, list: async () => [], resend: async () => undefined, discard: async () => undefined },
      sync,
    }),
  };
  return offline;
}

function fakePush(permission: Awaited<ReturnType<PushPort["permission"]>> = "granted") {
  const opened: { listener: ((target: PushTarget) => void) | null } = { listener: null };
  const push: PushPort = {
    permission: jest.fn(async () => permission),
    register: jest.fn(async () => true),
    enable: jest.fn(async () => true),
    unregister: jest.fn(async () => undefined),
    onOpen: (listener) => {
      opened.listener = listener;
      return () => undefined;
    },
  };
  return { push, opened };
}

const signedIn = () => fakeAuth({ getSession: async () => account });

async function pressInModal(label: string) {
  const dialog = await screen.findByTestId("app-modal");
  await fireEvent.press(within(dialog).getByRole("button", { name: label }));
}

describe("Shell and push (owner 2026-12-03)", () => {
  it("registers the device for the signed-in account and removes it on sign-out", async () => {
    const { push } = fakePush();
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), offline: fakeOffline(fakeLocalOrders()), push })} />);
    await waitFor(() => expect(push.register).toHaveBeenCalled());
    await fireEvent.press(await screen.findByRole("tab", { name: "Perfil" }));
    await fireEvent.press(screen.getByRole("button", { name: "Sair" }));
    await pressInModal("Sair");
    await waitFor(() => expect(push.unregister).toHaveBeenCalled());
  });

  it("asks with the Force dialog before the system request", async () => {
    const { push } = fakePush("ask");
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), offline: fakeOffline(fakeLocalOrders()), push })} />);
    expect(await screen.findByText("Avisos de pedido")).toBeTruthy();
    expect(push.enable).not.toHaveBeenCalled();
    await pressInModal("Ativar");
    expect(push.enable).toHaveBeenCalledTimes(1);
  });

  it("a tap on an order push opens that order (server id resolved to the local row)", async () => {
    const draft = draftRecord({ localId: "local-77", remoteId: "srv-77", status: "synced", sendState: "submitted", customerName: "Padaria Central" });
    const findByRemoteId = jest.fn(async (id: string) => (id === "srv-77" ? "local-77" : null));
    const localOrders = fakeLocalOrders([draft], { findByRemoteId });
    const open = jest.spyOn(localOrders, "open");
    const { push, opened } = fakePush();
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), offline: fakeOffline(localOrders), push })} />);
    await screen.findByRole("tab", { name: "Perfil" });
    await act(async () => opened.listener?.({ refType: "order", refId: "srv-77" }));
    await waitFor(() => expect(findByRemoteId).toHaveBeenCalledWith("srv-77"));
    await waitFor(() => expect(open).toHaveBeenCalledWith("local-77"));
  });

  it("an order not on the device is read from the server first; still unknown falls back to the Vendas list", async () => {
    const findByRemoteId = jest.fn(async () => null);
    const backgroundRefresh = jest.fn(async () => true);
    const localOrders = fakeLocalOrders([], { findByRemoteId });
    const { push, opened } = fakePush();
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), offline: fakeOffline(localOrders, backgroundRefresh), push })} />);
    await screen.findByRole("tab", { name: "Perfil" });
    await act(async () => opened.listener?.({ refType: "order", refId: "srv-1" }));
    await waitFor(() => expect(backgroundRefresh).toHaveBeenCalledWith({ orders: true }));
    expect(findByRemoteId).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("button", { name: "Novo pedido" })).toBeTruthy();
  });
});
