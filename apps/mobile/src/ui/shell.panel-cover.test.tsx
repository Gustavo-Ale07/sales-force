import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncManager, SyncStatus } from "@salesforce/mobile-db";
import { account, customer, draftRecord, fakeAuth, fakeDependencies, fakeLocalOrders, pageOf } from "../test-doubles";
import type { OfflineServices } from "../offline/services";
import { Shell } from "./shell";

// The mobile package carries no @types/node (same approach as no-hand-drawn-icons.test.ts).
declare const __dirname: string;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readdirSync, readFileSync } = require("fs") as { readdirSync(dir: string): string[]; readFileSync(path: string, encoding: "utf8"): string };

const status: SyncStatus = { phase: "error", pending: 0, needsAttention: 1, lastSyncedAt: null, lastError: null };
const sale = draftRecord({ localId: "a", customerName: "Ana Mercearia", status: "synced", remoteId: "r-a", sendState: "submitted", sendCode: "sent" });

function offlineServices(): OfflineServices {
  const sync: SyncManager = {
    sync: jest.fn(async () => status) as unknown as SyncManager["sync"],
    getStatus: () => status,
    subscribe: () => () => undefined,
    refresh: async () => status,
  };
  return {
    unsentWork: async () => 0,
    endSession: async () => ({ cleared: true, unsent: 0 }),
    wipeAll: async () => undefined,
    session: { load: async () => ({ account, lastOnlineAt: new Date().toISOString() }), remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
    forAccount: () => ({
      repositories: { ...fakeDependencies().repositories, customers: { list: async () => pageOf([customer(1)]) } },
      localOrders: fakeLocalOrders([sale], { countQuarantined: async () => 1 }),
      pendingCustomers: { create: jest.fn(), submit: jest.fn(), assignSeller: jest.fn(), creationAvailable: async () => true, list: async () => [], resend: async () => undefined, discard: async () => undefined },
      sync,
      goals: { cached: async () => null, load: async () => null },
      notifications: { list: async () => [], refresh: async () => undefined, markRead: async () => undefined, unreadCount: async () => 0 },
    }),
  };
}

async function mount() {
  await render(<Shell dependencies={fakeDependencies({ auth: fakeAuth({ getSession: async () => account }), offline: offlineServices() })} />);
  await screen.findByText("Olá, Ana Vendedora");
}

const openTab = (name: string) => fireEvent.press(screen.getByRole("tab", { name }));
const openNotifications = () => fireEvent.press(screen.getByRole("button", { name: /^Abrir notificações/ }));
const openQuarantine = async () => {
  await fireEvent(screen.getByRole("button", { name: /Status de sincronização/ }), "longPress");
  await fireEvent.press(await screen.findByRole("button", { name: "Ver detalhes" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Ver pedidos antigos retidos" }));
};

/** The screens with a search box: tab and the search field's accessible name. */
const SEARCH_SCREENS = [
  ["Catálogo", "Buscar produto por descrição ou código"],
  ["Vendas", "Buscar venda"],
  ["Clientes", "Buscar cliente"],
] as const;

/** Queries skip what the screen reader and the eye cannot reach (opacity 0, display none, hidden from accessibility). */
function expectCovered(searchLabel: string) {
  expect(screen.queryByTestId("search-lens")).toBeNull();
  expect(screen.queryByLabelText(searchLabel)).toBeNull();
}

describe("a panel opened over a screen with search covers all of it", () => {
  it.each(SEARCH_SCREENS)("Notificações over %s hides the lens and the field; closing keeps what was typed", async (tab, searchLabel) => {
    await mount();
    await openTab(tab);
    await fireEvent.changeText(await screen.findByLabelText(searchLabel), "abc");
    expect(screen.getByTestId("search-lens")).toBeTruthy();

    await openNotifications();
    await screen.findByText("Notificações");
    expectCovered(searchLabel);
    // Still mounted (nothing of the screen underneath is thrown away) and out of reach of touches.
    expect(screen.getByTestId("search-lens", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("shell-body", { includeHiddenElements: true }).props).toMatchObject({
      pointerEvents: "none",
      importantForAccessibility: "no-hide-descendants",
      accessibilityElementsHidden: true,
      collapsable: false,
    });

    await fireEvent.press(screen.getByRole("button", { name: "Voltar" }));
    expect((await screen.findByLabelText(searchLabel)).props.value).toBe("abc");
    expect(screen.getByTestId("search-lens")).toBeTruthy();
  });

  it.each(SEARCH_SCREENS)("Pedidos retidos over %s hides the lens and the field", async (tab, searchLabel) => {
    await mount();
    await openTab(tab);
    await screen.findByLabelText(searchLabel);
    await openQuarantine();
    await waitFor(() => expectCovered(searchLabel));
  });

  it("Metas hides the whole screen underneath", async () => {
    await mount();
    await fireEvent.press(screen.getByRole("button", { name: "Abrir metas" }));
    await screen.findByLabelText("Voltar para Início");
    expect(screen.queryByText("Olá, Ana Vendedora")).toBeNull();
  });

  it("Notificações over Pedidos retidos hides it too; Voltar returns to it", async () => {
    await mount();
    await openTab("Catálogo");
    await openQuarantine();
    await openNotifications();
    await screen.findByText("Notificações");
    expect(screen.queryByTestId("shell-quarantine")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Voltar" }));
    expect(await screen.findByTestId("shell-quarantine")).toBeTruthy();
  });

  it.each(SEARCH_SCREENS)("Perfil opened by the avatar over %s leaves no search behind", async (tab, searchLabel) => {
    await mount();
    await openTab(tab);
    await screen.findByLabelText(searchLabel);
    await fireEvent.press(screen.getByTestId("header-avatar"));
    expectCovered(searchLabel);
  });

  it.each(SEARCH_SCREENS)("the header logo goes to the Início from %s, also over an open panel", async (tab, searchLabel) => {
    await mount();
    await openTab(tab);
    await screen.findByLabelText(searchLabel);
    await openNotifications();
    await fireEvent.press(screen.getByRole("button", { name: "Ir para o Início" }));
    expect(await screen.findByText("Olá, Ana Vendedora")).toBeTruthy();
    expectCovered(searchLabel);
  });

  it("the ficha do cliente leaves no search behind", async () => {
    await mount();
    await openTab("Clientes");
    await fireEvent.press(await screen.findByRole("button", { name: /Abrir ficha$/ }));
    expectCovered("Buscar cliente");
  });

  it("the open sale hides the list, its lens and the Novo pedido button", async () => {
    await mount();
    await openTab("Vendas");
    await fireEvent.press(await screen.findByRole("button", { name: /^Venda de Ana Mercearia/ }));
    expectCovered("Buscar venda");
    expect(screen.queryByRole("button", { name: "Novo pedido" })).toBeNull();
  });
});

describe("nothing in the app raises itself over a panel", () => {
  // On the New Architecture a zIndex inside a flattened view is sorted among the ancestors' siblings: it paints over later panels.
  it("no src/ui style uses zIndex", () => {
    const sources = readdirSync(__dirname).filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file));
    expect(sources.filter((file) => /\bzIndex\s*:/.test(readFileSync(`${__dirname}/${file}`, "utf8")))).toEqual([]);
  });
});
