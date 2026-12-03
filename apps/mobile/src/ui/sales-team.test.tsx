import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import { customer, draftRecord, fakeLocalOrders, fakeProducts, pageOf } from "../test-doubles";
import { SalesScreen, type SalesScreenProps } from "./sales-screen";
import { renderWithModal } from "./test-modal-wrapper";

/** Owner 2026-12-03: a manager's device lists every seller's orders; the seller shows under each one and "Vendedor" filters the list. */
const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
const noop = () => undefined;

const sent = { status: "synced" as const, sendState: "submitted" as const, sendCode: "sent", remoteVersion: 1, erpNumber: 900 };
const ana = draftRecord({ localId: "a", remoteId: "r-a", customerCode: 1, customerName: "Ana Mercearia", sellerCode: 103, ...sent });
const bia = draftRecord({ localId: "b", remoteId: "r-b", customerCode: 2, customerName: "Bia Padaria", sellerCode: 107, ...sent });

const sellers = [
  { code: 103, name: "Carlos Vendedor", count: 4 },
  { code: 107, name: "Dora Vendedora", count: 2 },
];

async function renderTeam(sellerOptions: SalesScreenProps["customers"]["sellers"]) {
  const localOrders = fakeLocalOrders([ana, bia]);
  const props: SalesScreenProps = {
    localOrders,
    customers: { list: async () => pageOf([customer(1, { name: "Ana Mercearia" })]), ...(sellerOptions === undefined ? {} : { sellers: sellerOptions }) },
    products: fakeProducts({}),
    syncStatus: idle,
    connectivity: "online",
    onUnauthenticated: noop,
    onNewSale: jest.fn(),
    onContinue: jest.fn(),
    onDuplicate: jest.fn(),
    onSyncNow: jest.fn(),
  };
  await renderWithModal(<SalesScreen {...props} />);
}

afterEach(async () => {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
  });
});

describe("Vendas no aparelho do gerente", () => {
  it("shows the seller under each order and filters the list by seller", async () => {
    await renderTeam(async () => sellers);
    expect(await screen.findByText("Ana Mercearia")).toBeTruthy();
    expect(screen.getByText("Bia Padaria")).toBeTruthy();
    expect(await screen.findByText("Vendedor: Carlos Vendedor")).toBeTruthy();
    expect(screen.getByText("Vendedor: Dora Vendedora")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: /Filtro/ }));
    // Seller is a searchable multi-select inside the Filtro: open it, type (case/accent blind), tick, conclude.
    await fireEvent.press(await screen.findByRole("button", { name: "Vendedor" }));
    await fireEvent.changeText(await screen.findByLabelText("Pesquisar vendedor"), "DÓRA");
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Vendedor Carlos Vendedor" })).toBeNull());
    await fireEvent.press(await screen.findByRole("checkbox", { name: "Vendedor Dora Vendedora" }));
    await fireEvent.press(screen.getByRole("button", { name: "Concluir" }));
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByText("Ana Mercearia")).toBeNull());
    expect(screen.getByText("Bia Padaria")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /Filtro/ })).queryByText(/1/)).toBeTruthy();
  });

  it("a seller's device (one seller) shows no seller line and offers no seller filter", async () => {
    await renderTeam(async () => [sellers[0]!]);
    expect(await screen.findByText("Ana Mercearia")).toBeTruthy();
    expect(screen.queryByText(/^Vendedor:/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: /Filtro/ }));
    await screen.findByRole("button", { name: "Aplicar" });
    expect(screen.queryByRole("button", { name: "Vendedor" })).toBeNull();
  });
});
