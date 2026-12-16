import { act, fireEvent, screen } from "@testing-library/react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import type { ApiClient } from "../data/api";
import { createServerFiltersPort, purchaseFilterOf, type ServerFiltersPort } from "../data/server-filters";
import type { CustomerRepository } from "../data/ports";
import { DEFAULT_SALES_FILTERS, passesDeviceFilters, type SalesRow } from "../offline/sales";
import { customer, draftRecord, fakeLocalOrders, fakeProducts, pageOf } from "../test-doubles";
import { CustomersScreen } from "./customers-screen";
import { SalesScreen } from "./sales-screen";
import { renderWithModal } from "./test-modal-wrapper";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
const customers: CustomerRepository = { list: async () => pageOf([customer(1, { name: "Ana" }), customer(2, { name: "Bia" })]) };
const port = (): ServerFiltersPort => ({
  customerOptions: jest.fn(async () => ({ groups: [{ code: 3, name: "Sul" }], showsOverdue: false })),
  orderOptions: jest.fn(async () => ({ companies: [{ code: 1, name: "Matriz" }, { code: 2, name: "Filial" }] })),
  customerCodes: jest.fn(async () => new Set([2])),
  orderIds: jest.fn(async () => new Set<string>()),
});
const settle = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(() => resolve(), 100))));
const press = async (element: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => void fireEvent.press(element));
  await settle();
};

const sales = (connectivity: "online" | "offline", serverFilters: ServerFiltersPort) => (
  <SalesScreen
    localOrders={fakeLocalOrders([draftRecord({ localId: "a", customerCode: 1, customerName: "Ana" })])}
    customers={customers}
    products={fakeProducts({})}
    syncStatus={idle}
    connectivity={connectivity}
    serverFilters={serverFilters}
    onUnauthenticated={jest.fn()}
    onNewSale={jest.fn()}
    onContinue={jest.fn()}
    onDuplicate={jest.fn()}
    onSyncNow={jest.fn()}
  />
);

describe("server-only filters on the app", () => {
  it("Clientes: online offers Situação, Vendas and Grupo; choosing a purchase mode lists only the server's customers", async () => {
    const serverFilters = port();
    await renderWithModal(<CustomersScreen customers={customers} onUnauthenticated={jest.fn()} serverFilters={serverFilters} />);
    await settle();
    await press(screen.getByRole("button", { name: /^Filtro/ }));
    expect(screen.getAllByText("Situação").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Grupo").length).toBeGreaterThan(0);
    await press(screen.getByRole("button", { name: /^Vendas/ }));
    await press(screen.getByText("Sem compra há mais de 6 meses"));
    await press(screen.getByRole("button", { name: "Aplicar filtros" }));
    expect(serverFilters.customerCodes).toHaveBeenCalledWith(expect.objectContaining({ purchase: "idle_6m" }));
    expect(screen.queryByText("Ana")).toBeNull();
    expect(screen.getByText("Bia")).toBeTruthy();
  });

  it("Clientes: offline hides them", async () => {
    const serverFilters = port();
    await renderWithModal(<CustomersScreen customers={customers} connectivity="offline" onUnauthenticated={jest.fn()} serverFilters={serverFilters} />);
    await settle();
    await press(screen.getByRole("button", { name: /^Filtro/ }));
    expect(screen.queryByText("Grupo")).toBeNull();
    expect(screen.queryByText("Situação")).toBeNull();
    expect(serverFilters.customerOptions).not.toHaveBeenCalled();
  });

  it("Vendas: Empresa and Ordem de carga only online", async () => {
    await renderWithModal(sales("online", port()));
    await settle();
    await press(screen.getByRole("button", { name: /^Filtro/ }));
    expect(screen.getAllByText("Empresa").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Ordem de carga, de")).toBeTruthy();
  });

  it("Vendas: offline hides both", async () => {
    await renderWithModal(sales("offline", port()));
    await settle();
    await press(screen.getByRole("button", { name: /^Filtro/ }));
    expect(screen.queryByText("Empresa")).toBeNull();
    expect(screen.queryByLabelText("Ordem de carga, de")).toBeNull();
  });

  it("only orders the server returned pass; an order never sent does not", () => {
    const row = (remoteId: string | null): SalesRow => ({ draft: draftRecord({ localId: "x", remoteId }), value: { amount: null, partial: true } }) as SalesRow;
    const filters = { group: "all" as const, ...DEFAULT_SALES_FILTERS, serverIds: new Set(["r1"]) };
    expect(passesDeviceFilters(row("r1"), filters, null)).toBe(true);
    expect(passesDeviceFilters(row("r2"), filters, null)).toBe(false);
    expect(passesDeviceFilters(row(null), filters, null)).toBe(false);
  });

  it("the port reads every page and drops a purchase period that is incomplete", async () => {
    const GET = jest.fn(async (_path: string, init: { params: { query: { page: number } } }) => ({
      data: { items: [{ code: init.params.query.page }], total: 2 },
      response: { ok: true, status: 200, headers: { get: () => null } },
    }));
    const codes = await createServerFiltersPort({ GET } as unknown as ApiClient).customerCodes({ groupCodes: [3], purchase: "bought" });
    expect([...codes]).toEqual([1, 2]);
    expect(GET.mock.calls[0]?.[1]).toEqual({ params: { query: { page: 1, pageSize: 100, groupCodes: "3" } } });
    expect(purchaseFilterOf({ purchase: "bought", purchaseFrom: "2026-01-02", purchaseTo: "2026-01-01" })).toEqual({});
  });
});
