import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncManager, SyncStatus } from "@salesforce/mobile-db";
import type { Account } from "../auth/auth-port";
import { createMobileApiClient } from "../data/api";
import { createManagementPort } from "../data/management";
import type { OfflineServices } from "../offline/services";
import { account, draftRecord, fakeAuth, fakeConnectivity, fakeDependencies, fakeLocalOrders } from "../test-doubles";
import { Shell } from "./shell";

const manager: Account = { ...account, id: "0190a0c0-0000-7000-8000-0000000000aa", displayName: "Marta Gerente", role: "manager", sellerCodes: [], managementPanel: true };
const ORDER_ID = "0190a0c0-0000-7000-8000-000000000001";
const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
const answer = {
  available: true,
  outsideForce: false,
  sellerCode: 32,
  sellerName: "Claudio",
  base: "900.00",
  commission: "63.00",
  lines: [{ productCode: 7, productName: "Copo 200", gross: "1000.00", discountPercent: "10.00", base: "900.00", ratePercent: "7.00", commission: "63.00", ruleName: null }],
};

/** The real port over the generated client, with every management request recorded. */
function recordedManagement(status = 200, body: unknown = answer) {
  const urls: string[] = [];
  const port = createManagementPort(
    createMobileApiClient("https://force.test/api/v1", {
      fetch: async (request: Request) => {
        urls.push(request.url);
        // Only the order's commission answers; the panel itself stays unreachable.
        if (!request.url.includes("/management/orders/")) throw new TypeError("network down");
        return new Response(JSON.stringify(status === 200 ? body : { code: "forbidden", message: "no" }), { status, headers: { "content-type": "application/json" } });
      },
    }),
  );
  return { urls, port };
}

function services(signedIn: Account): OfflineServices {
  const draft = draftRecord({ localId: "s1", ownerAccountId: signedIn.id, status: "synced", sendState: "submitted", remoteId: ORDER_ID, customerName: "CASA DAS FESTAS" });
  const sync = { sync: async () => idle, getStatus: () => idle, subscribe: () => () => undefined, refresh: async () => idle } as SyncManager;
  return {
    unsentWork: async () => 0,
    endSession: async () => ({ cleared: true, unsent: 0 }),
    wipeAll: async () => undefined,
    session: { load: async () => ({ account: signedIn, lastOnlineAt: new Date().toISOString() }), remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
    forAccount: () => ({
      repositories: fakeDependencies().repositories,
      localOrders: fakeLocalOrders([draft], { open: async () => ({ draft, lines: [] }) }),
      pendingCustomers: { create: jest.fn(), submit: jest.fn(), assignSeller: jest.fn(), creationAvailable: async () => false, list: async () => [], resend: async () => undefined, discard: async () => undefined },
      sync,
    }),
  };
}

async function openOrder(signedIn: Account, management: ReturnType<typeof recordedManagement>, online = true) {
  const connectivity = fakeConnectivity(online ? "online" : "offline");
  await render(
    <Shell
      dependencies={fakeDependencies({
        auth: fakeAuth({ getSession: async () => signedIn }),
        offline: services(signedIn),
        management: management.port,
        connectivity: connectivity.port,
      })}
    />,
  );
  await fireEvent.press(await screen.findByRole("tab", { name: "Vendas" }));
  await fireEvent.press(await screen.findByText("Casa das Festas"));
  await screen.findByText("Itens (0)");
}

describe("order screen: the commission block", () => {
  it.each([
    ["a seller", account],
    ["a seller even with the flag", { ...account, managementPanel: true }],
    ["a manager without the panel", { ...manager, managementPanel: false }],
  ])("is not requested nor shown for %s", async (_label, signedIn) => {
    const management = recordedManagement();
    await openOrder(signedIn, management);

    expect(screen.queryByTestId("order-commission")).toBeNull();
    expect(screen.queryByText("Comissão")).toBeNull();
    expect(management.urls).toEqual([]);
  });

  it("shows for a manager with the panel, and Simular opens the simulator with the order", async () => {
    const management = recordedManagement();
    await openOrder(manager, management);

    expect(await screen.findByTestId("order-commission")).toBeTruthy();
    expect(screen.getByText("Claudio")).toBeTruthy();
    expect(management.urls).toContain(`https://force.test/api/v1/management/orders/${ORDER_ID}/commission`);

    await fireEvent.press(screen.getByRole("button", { name: "Simular comissão" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Gestão" }).props.accessibilityState.selected).toBe(true));
  });

  it.each([
    ["the rules are not available", 200, { ...answer, available: false }],
    ["the seller is calculated outside the Force", 200, { ...answer, outsideForce: true }],
    ["the server refuses (403)", 403, null],
  ])("shows nothing when %s", async (_label, status, body) => {
    const management = recordedManagement(status, body);
    await openOrder(manager, management);

    await waitFor(() => expect(management.urls.length).toBeGreaterThan(0));
    expect(screen.queryByTestId("order-commission")).toBeNull();
    expect(screen.queryByText("Comissão")).toBeNull();
  });

  it("is hidden and not requested offline", async () => {
    const management = recordedManagement();
    await openOrder(manager, management, false);

    expect(screen.queryByTestId("order-commission")).toBeNull();
    expect(management.urls).toEqual([]);
  });
});
