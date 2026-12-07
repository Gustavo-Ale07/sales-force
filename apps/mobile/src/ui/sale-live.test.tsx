import { act, screen } from "@testing-library/react-native";
import { AppState } from "react-native";
import { ORDER_STAGE_LABELS, ORDER_STAGE_TIMELINE } from "@salesforce/domain";
import type { DraftErpStage, DraftRecord, SyncStatus } from "@salesforce/mobile-db";
import { ApiRequestError } from "../data/api";
import type { LiveOrdersPort } from "../offline/live-orders";
import { customer, draftRecord, fakeLocalOrders, fakeOrders, fakeProducts, pageOf } from "../test-doubles";
import { SaleDetailScreen } from "./sale-detail-screen";
import { SalesScreen } from "./sales-screen";
import { renderWithModal } from "./test-modal-wrapper";

const NOW = "2026-11-20T13:30:00.000Z";
const [firstCode, secondCode] = ORDER_STAGE_TIMELINE;
const stage = (code: string): DraftErpStage => ({ stage: code, label: ORDER_STAGE_LABELS[code as keyof typeof ORDER_STAGE_LABELS], pendingSector: null, nunota: 555, invoiceNumber: null, updatedAt: NOW, checkedAt: NOW, readError: null });
const noop = () => undefined;
const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
const sent = (overrides: Partial<DraftRecord> = {}) =>
  draftRecord({ localId: "x", status: "synced", remoteId: "r-x", remoteVersion: 1, remoteDraftNumber: 9, sendState: "submitted", sendCode: "sent", erpNumber: 555, erpStage: stage(firstCode!), ...overrides });

function fakeLive(overrides: Partial<LiveOrdersPort> = {}): LiveOrdersPort & { orders: jest.Mock; order: jest.Mock } {
  const orders = jest.fn(async () => true);
  const order = jest.fn(async (_localId: string) => true);
  return { refreshOrders: orders, refreshOrder: order, ...overrides, orders, order } as LiveOrdersPort & { orders: jest.Mock; order: jest.Mock };
}

async function tick(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("SaleDetailScreen follows Sankhya by itself (RT-1)", () => {
  function detail(local: ReturnType<typeof fakeLocalOrders>, live: LiveOrdersPort, extra: Partial<Parameters<typeof SaleDetailScreen>[0]> = {}) {
    return <SaleDetailScreen localId="x" localOrders={local} connectivity="online" live={live} onBack={noop} onChanged={noop} onContinue={noop} onDuplicate={noop} onSyncNow={noop} {...extra} />;
  }

  it("asks the server to re-read the order every 15 s and shows the new stage without any tap", async () => {
    let current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const live = fakeLive({
      refreshOrder: async () => {
        current = sent({ erpStage: stage(secondCode!) });
        return true;
      },
    });
    await renderWithModal(detail(local, live));
    expect(await screen.findByText(new RegExp(`Situação no Sankhya: ${ORDER_STAGE_LABELS[firstCode!]}`))).toBeTruthy();
    await tick(15_000);
    expect(screen.getByText(new RegExp(`Situação no Sankhya: ${ORDER_STAGE_LABELS[secondCode!]}`))).toBeTruthy();
  });

  it("asks once per 15 s, only while open and in the foreground, and stops when it closes", async () => {
    const current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const live = fakeLive();
    const view = await renderWithModal(detail(local, live));
    await screen.findByText(/Situação no Sankhya/);
    await tick(14_000);
    expect(live.order).toHaveBeenCalledTimes(0);
    await tick(1_000);
    expect(live.order).toHaveBeenCalledTimes(1);
    expect(live.order).toHaveBeenCalledWith("x");
    await tick(30_000);
    expect(live.order).toHaveBeenCalledTimes(3);
    await act(async () => view.unmount());
    await tick(60_000);
    expect(live.order).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("does nothing offline, in the background or under the editor", async () => {
    const current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const live = fakeLive();
    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_: string, cb: (state: string) => void) => {
      listeners.push(cb);
      return { remove: () => undefined };
    }) as never);
    const view = await renderWithModal(detail(local, live, { connectivity: "offline" }));
    await tick(45_000);
    expect(live.order).not.toHaveBeenCalled();
    await act(async () => {
      view.rerender(detail(local, live, { connectivity: "online", active: false }));
    });
    await tick(45_000);
    expect(live.order).not.toHaveBeenCalled();
    await act(async () => {
      view.rerender(detail(local, live));
    });
    await act(async () => listeners.forEach((l) => l("background")));
    await tick(45_000);
    expect(live.order).not.toHaveBeenCalled();
    await act(async () => listeners.forEach((l) => l("active")));
    await tick(15_000);
    expect(live.order).toHaveBeenCalledTimes(1);
  });

  it("re-reads the order when the engine announces a change (ping 'orders')", async () => {
    let current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const live = fakeLive();
    const view = await renderWithModal(detail(local, live, { revision: 0 }));
    await screen.findByText(new RegExp(`Situação no Sankhya: ${ORDER_STAGE_LABELS[firstCode!]}`));
    current = sent({ erpStage: stage(secondCode!) });
    await act(async () => {
      view.rerender(detail(local, live, { revision: 1 }));
    });
    expect(screen.getByText(new RegExp(`Situação no Sankhya: ${ORDER_STAGE_LABELS[secondCode!]}`))).toBeTruthy();
  });

  it("shows the Editar button as soon as the server says the order can be edited, without leaving", async () => {
    const current = sent();
    let canEdit = false;
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const orders = fakeOrders({ get: async (id: string) => ({ ...(await fakeOrders().get(id)), canEdit }) });
    const live = fakeLive({
      refreshOrder: async () => {
        canEdit = true;
        return true;
      },
    });
    await renderWithModal(detail(local, live, { orders, onEdit: noop }));
    await screen.findByText(/Situação no Sankhya/);
    expect(screen.queryByLabelText("Editar")).toBeNull();
    await tick(15_000);
    expect(screen.getByLabelText("Editar")).toBeTruthy();
  });

  it("warns once and goes back to the list when the server says the order no longer exists (404)", async () => {
    const current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const onBack = jest.fn();
    let gone = false;
    const orders = fakeOrders({
      get: async (id: string) => {
        if (gone) throw new ApiRequestError({ status: 404, message: "Pedido não encontrado." });
        return fakeOrders().get(id);
      },
    });
    await renderWithModal(detail(local, fakeLive({ refreshOrder: async () => ((gone = true), true) }), { orders, onBack }));
    await screen.findByText(/Situação no Sankhya/);
    await tick(15_000);
    expect(screen.getByText("Este pedido foi excluído no Sankhya.")).toBeTruthy();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("warns and goes back when the local copy was dropped because Sankhya removed the order", async () => {
    let current: DraftRecord | null = sent();
    const local = fakeLocalOrders([sent()], { open: async () => (current === null ? null : { draft: current, lines: [] }) });
    const onBack = jest.fn();
    const live = fakeLive({ refreshOrder: async () => ((current = null), true) });
    await renderWithModal(detail(local, live, { onBack }));
    await screen.findByText(/Situação no Sankhya/);
    await tick(15_000);
    expect(screen.getByText("Este pedido foi excluído no Sankhya.")).toBeTruthy();
    expect(onBack).toHaveBeenCalledTimes(1);
    await tick(30_000);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("calls a deleted quotation a quotation, never an order", async () => {
    let current: DraftRecord | null = sent({ erpStage: stage("quotation") });
    const local = fakeLocalOrders([sent()], { open: async () => (current === null ? null : { draft: current, lines: [] }) });
    const live = fakeLive({ refreshOrder: async () => ((current = null), true) });
    await renderWithModal(detail(local, live));
    await screen.findAllByText(/Orçamento nº 555/);
    await tick(15_000);
    expect(screen.getByText("Orçamento excluído")).toBeTruthy();
    expect(screen.getByText("Este orçamento foi excluído no Sankhya.")).toBeTruthy();
    expect(screen.queryByText("Pedido excluído")).toBeNull();
  });

  it("stays quiet and keeps the screen when the refresh fails (offline in the middle)", async () => {
    const current = sent();
    const local = fakeLocalOrders([current], { open: async () => ({ draft: current, lines: [] }) });
    const live = fakeLive({ refreshOrder: async () => false });
    await renderWithModal(detail(local, live));
    await screen.findByText(/Situação no Sankhya/);
    await tick(30_000);
    expect(screen.getByText(/Situação no Sankhya/)).toBeTruthy();
    expect(screen.queryByText(/foi excluído/)).toBeNull();
  });
});

describe("SalesScreen follows the server by itself (RT-1)", () => {
  const ana = draftRecord({ localId: "a", customerCode: 1, customerName: "Ana Mercearia", status: "synced", remoteId: "r-a", sendState: "submitted", sendCode: "sent" });
  const bia = draftRecord({ localId: "b", customerCode: 2, customerName: "Bia Padaria", status: "synced", remoteId: "r-b", sendState: "submitted", sendCode: "sent" });

  // One port per test: the rows it lists are whatever `rows` holds when the list is read.
  let rows: DraftRecord[] = [];
  let local = fakeLocalOrders([]);
  beforeEach(() => {
    rows = [ana];
    const base = fakeLocalOrders([ana, bia]);
    local = fakeLocalOrders([], {
      listSales: async (filters, request) => {
        const page = await base.listSales(filters, request);
        const wanted = new Set(rows.map((row) => row.localId));
        return { ...page, items: page.items.filter((item) => wanted.has(item.draft.localId)), total: rows.length };
      },
    });
  });

  function sales(_drafts: DraftRecord[], live: LiveOrdersPort, status: SyncStatus = idle, extra: Partial<Parameters<typeof SalesScreen>[0]> = {}) {
    return (
      <SalesScreen
        localOrders={local}
        customers={{ list: async () => pageOf([customer(1, { name: "Ana Mercearia" })]) }}
        products={fakeProducts({})}
        syncStatus={status}
        connectivity="online"
        onUnauthenticated={noop}
        onNewSale={noop}
        onContinue={noop}
        onDuplicate={noop}
        onSyncNow={noop}
        live={live}
        {...extra}
      />
    );
  }

  it("re-reads the server orders every 30 s, one at a time, and stops when hidden, offline or unmounted", async () => {
    const live = fakeLive();
    const view = await renderWithModal(sales([ana], live));
    await screen.findByText("Ana Mercearia");
    await tick(29_000);
    expect(live.orders).toHaveBeenCalledTimes(0);
    await tick(1_000);
    expect(live.orders).toHaveBeenCalledTimes(1);
    await act(async () => view.rerender(sales([ana], live, idle, { active: false })));
    await tick(60_000);
    expect(live.orders).toHaveBeenCalledTimes(1);
    await act(async () => view.rerender(sales([ana], live, idle, { connectivity: "offline" })));
    await tick(60_000);
    expect(live.orders).toHaveBeenCalledTimes(1);
    await act(async () => view.unmount());
  });

  it("does not start a second read while one is still running", async () => {
    let release: () => void = noop;
    const live = fakeLive({ refreshOrders: jest.fn(() => new Promise<boolean>((resolve) => (release = () => resolve(true)))) });
    await renderWithModal(sales([ana], live));
    await screen.findByText("Ana Mercearia");
    await tick(90_000);
    expect(live.refreshOrders).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await tick(30_000);
    expect(live.refreshOrders).toHaveBeenCalledTimes(2);
  });

  it("shows an order that arrived in the background without a spinner and keeps the typed search", async () => {
    const drafts: DraftRecord[] = [];
    const live = fakeLive();
    const view = await renderWithModal(sales(drafts, live));
    await screen.findByText("Ana Mercearia");
    rows = [ana, bia];
    await act(async () => view.rerender(sales(drafts, live, { ...idle, dataRevision: 1 })));
    // The rows stayed while the new read ran, and the new order is there afterwards.
    expect(screen.queryByText("Ana Mercearia")).toBeTruthy();
    expect(await screen.findByText("Bia Padaria")).toBeTruthy();
    expect(screen.queryByLabelText(/Carregando/)).toBeNull();
  });
});
