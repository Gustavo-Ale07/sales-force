import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import { customer, draftRecord, fakeLocalOrders, fakeProducts, pageOf } from "../test-doubles";
import { SalesScreen } from "./sales-screen";
import { renderWithModal } from "./test-modal-wrapper";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
const NOW = new Date("2026-12-14T15:00:00.000Z"); // 14/12/2026 12:00 in São Paulo (UTC−3), whatever the process zone
const at = (day: number, hour: number, minute: number) => new Date(Date.UTC(2026, 11, day, hour + 3, minute)).toISOString(); // São Paulo wall-clock

const hoje = draftRecord({ localId: "h", customerCode: 1, customerName: "Hoje Mercado", createdAt: at(14, 9, 0), updatedAt: at(14, 9, 0) });
const ontemNoite = draftRecord({ localId: "o", customerCode: 2, customerName: "Treze Noite", createdAt: at(13, 23, 59), updatedAt: at(13, 23, 59) });
const meiaNoite = draftRecord({ localId: "m", customerCode: 3, customerName: "Doze Madrugada", createdAt: at(12, 0, 0), updatedAt: at(12, 0, 0) });
const antes = draftRecord({ localId: "a", customerCode: 4, customerName: "Onze Noite", createdAt: at(11, 23, 59), updatedAt: at(11, 23, 59) });

async function renderSales() {
  const localOrders = fakeLocalOrders([hoje, ontemNoite, meiaNoite, antes], {}, () => NOW);
  return renderWithModal(
    <SalesScreen
      localOrders={localOrders}
      customers={{ list: async () => pageOf([customer(1, { name: "Hoje Mercado" })]) }}
      products={fakeProducts({})}
      syncStatus={idle}
      connectivity="online"
      onUnauthenticated={() => undefined}
      onNewSale={jest.fn()}
      onContinue={jest.fn()}
      onDuplicate={jest.fn()}
      onSyncNow={jest.fn()}
    />,
  );
}

const PERIOD = "Período (data de criação neste aparelho)";
async function pickPeriod(label: string) {
  await fireEvent.press(await screen.findByRole("button", { name: new RegExp(`^${PERIOD.replace(/[()]/g, "\\$&")}`) }));
  await fireEvent.press(await screen.findByRole("button", { name: `${PERIOD}: ${label}` }));
}

beforeEach(() => {
  // Only the clock is faked (Date); timers stay real so the screen's async loading is not frozen.
  jest.useFakeTimers({ now: NOW, doNotFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "performance", "hrtime"] });
});

afterEach(async () => {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
  });
  jest.useRealTimers();
});

describe("SalesScreen — period opens on Hoje", () => {
  it("opens with Hoje for everyone: only today's orders, and 'Filtro · 1' counts the period", async () => {
    await renderSales();
    expect(await screen.findByText("Hoje Mercado")).toBeTruthy();
    expect(screen.queryByText("Treze Noite")).toBeNull();
    expect(screen.queryByText("Doze Madrugada")).toBeNull();
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeTruthy();
  });

  it("'Limpar' goes back to Hoje (not to no period); 'Todo o período' shows everything and is respected", async () => {
    await renderSales();
    await screen.findByText("Hoje Mercado");
    await fireEvent.press(screen.getByRole("button", { name: /^Filtro/ }));
    await pickPeriod("Todo o período");
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText("Onze Noite")).toBeTruthy();
    expect(screen.getByText("Treze Noite")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filtro" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Limpar" }));
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByText("Onze Noite")).toBeNull());
    expect(screen.getByText("Hoje Mercado")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeTruthy();
  });

  it("'Escolher datas' (no longer 'Personalizado') shows De and Até; Até blocks the days before De; the range includes both days", async () => {
    await renderSales();
    await screen.findByText("Hoje Mercado");
    await fireEvent.press(screen.getByRole("button", { name: /^Filtro/ }));
    await pickPeriod("Escolher datas");
    expect(screen.queryByText("Personalizado")).toBeNull();
    expect(screen.getByText("De")).toBeTruthy();
    expect(screen.getByText("Até")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Data inicial: não escolhida" }));
    await fireEvent.press(await screen.findByRole("button", { name: "12 de dezembro de 2026" }));
    expect(await screen.findByRole("button", { name: "Data inicial: 12/12/2026" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Data final: não escolhida" }));
    expect(await screen.findByRole("button", { name: "11 de dezembro de 2026", disabled: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "13 de dezembro de 2026" }));
    expect(await screen.findByRole("button", { name: "Data final: 13/12/2026" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText("Treze Noite")).toBeTruthy();
    expect(screen.getByText("Doze Madrugada")).toBeTruthy();
    expect(screen.queryByText("Hoje Mercado")).toBeNull();
    expect(screen.queryByText("Onze Noite")).toBeNull();
  });

  it("'Escolher datas' with no date chosen applies Hoje (not an unbounded period)", async () => {
    await renderSales();
    await screen.findByText("Hoje Mercado");
    await fireEvent.press(screen.getByRole("button", { name: /^Filtro/ }));
    await pickPeriod("Todo o período");
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText("Onze Noite")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
    await pickPeriod("Escolher datas");
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByText("Onze Noite")).toBeNull());
    expect(screen.getByText("Hoje Mercado")).toBeTruthy();
    expect(screen.queryByText("Treze Noite")).toBeNull();
  });

  it("a later 'De' drags 'Até' to the same day", async () => {
    await renderSales();
    await screen.findByText("Hoje Mercado");
    await fireEvent.press(screen.getByRole("button", { name: /^Filtro/ }));
    await pickPeriod("Escolher datas");
    await fireEvent.press(screen.getByRole("button", { name: "Data inicial: não escolhida" }));
    await fireEvent.press(await screen.findByRole("button", { name: "10 de dezembro de 2026" }));
    await fireEvent.press(screen.getByRole("button", { name: "Data final: não escolhida" }));
    await fireEvent.press(await screen.findByRole("button", { name: "11 de dezembro de 2026" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Data inicial: 10/12/2026" }));
    await fireEvent.press(await screen.findByRole("button", { name: "20 de dezembro de 2026" }));
    expect(await screen.findByRole("button", { name: "Data final: 20/12/2026" })).toBeTruthy();
  });
});
