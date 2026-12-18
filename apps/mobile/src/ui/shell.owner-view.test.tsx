import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { OwnerView } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import type { OwnerViewPort } from "../data/owner-view";
import { account, fakeAuth, fakeConnectivity, fakeDependencies, fakeLocalOrders } from "../test-doubles";
import { Shell } from "./shell";

// Synthetic figures only.
const view: OwnerView = {
  today: "2030-03-14",
  syncedAt: "2030-03-14T11:00:00.000Z",
  forecast: null,
  attention: [{ kind: "overdue_customers", value: "1", customers: [{ customerCode: 10, name: "CLIENTE EXEMPLO", value: "100.00" }] }],
  receivables: { overdue: "0.00", upTo30: "0.00", from31To90: "0.00", over90: "0.00", next30: "2000.00", debtors: [], coming: [{ customerCode: 11, name: "OUTRO EXEMPLO", value: "2000.00", dueDate: "2030-03-20" }] },
  customers: { entered: 1, newCustomers: 1, reactivated: 0, stopped: 3, active: 5, atRisk: 2, stoppedTotal: 4, atRiskList: [] },
  production: null,
  growth: null,
  incomplete: null,
  goalGap: null,
  dropped: null,
  dependency: null,
};

function fakeOwnerView(overrides: Partial<OwnerViewPort> = {}): OwnerViewPort {
  return {
    access: jest.fn(async () => ({ granted: true, digestEnabled: false, canGrant: false })),
    view: jest.fn(async () => view),
    setDigest: jest.fn(async (enabled: boolean) => ({ granted: true, digestEnabled: enabled, canGrant: false })),
    ...overrides,
  };
}

const signedIn = () => fakeAuth({ getSession: async () => account });
const TITLE = "Como estão as vendas hoje";

describe("Shell and the owner view", () => {
  it("is the Início of who was granted it, with the lists behind the numbers", async () => {
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView: fakeOwnerView() })} />);
    expect(await screen.findByText("Estão me pagando?")).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText("Quinta, 14 de março de 2030")).toBeTruthy();
    expect(screen.getByText("R$ 0 vencidos")).toBeTruthy();
    expect(screen.getByText("− 2 no mês")).toBeTruthy();
    // A block the server could not read never shows a zero.
    expect(screen.getByRole("button", { name: "Tentar de novo: O mês vai fechar bem?" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Já deviam ter comprado 1" }));
    expect(screen.getByText("Cliente Exemplo")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para o Início" }));
    await fireEvent.press(screen.getByRole("button", { name: "A receber em 30 dias R$ 2,0K" }));
    expect(screen.getByText("Vencimento 20/03/2030")).toBeTruthy();
  });

  it("leaves the Início unchanged for everyone else and reads no figure", async () => {
    const ownerView = fakeOwnerView({ access: jest.fn(async () => ({ granted: false, digestEnabled: false, canGrant: false })) });
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView })} />);
    await waitFor(() => expect(ownerView.access).toHaveBeenCalled());
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(ownerView.view).not.toHaveBeenCalled();
  });

  it("asks for internet when the connection drops, and reads again when it returns", async () => {
    const ownerView = fakeOwnerView();
    const connectivity = fakeConnectivity();
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView, connectivity: connectivity.port })} />);
    await screen.findByText("Estão me pagando?");
    await act(async () => connectivity.emit("offline"));
    expect(screen.getByText("Precisa de internet")).toBeTruthy();
    expect(screen.queryByText("Estão me pagando?")).toBeNull();
    await act(async () => connectivity.emit("online"));
    expect(await screen.findByText("Estão me pagando?")).toBeTruthy();
    expect(ownerView.view).toHaveBeenCalledTimes(2);
  });

  it("shows a failure in the popup with a retry", async () => {
    const read = jest.fn<Promise<OwnerView>, []>().mockRejectedValueOnce(new ApiRequestError({ status: 0, message: "x" })).mockResolvedValue(view);
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView: fakeOwnerView({ view: read }) })} />);
    const dialog = await screen.findByTestId("app-modal");
    expect(within(dialog).getByText("Não foi possível carregar as vendas")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Tentar de novo: Vendas" }));
    expect(await screen.findByText("Estão me pagando?")).toBeTruthy();
  });

  it("a tap on the 7h summary push opens the Início", async () => {
    let open: ((target: { refType: string; refId: string }) => void) | undefined;
    const push = {
      permission: async () => "granted" as const,
      register: async () => true,
      enable: async () => true,
      unregister: async () => undefined,
      onOpen: (listener: (target: { refType: string; refId: string }) => void) => {
        open = listener;
        return () => undefined;
      },
    };
    // The push is handled once the account's offline services exist.
    const offline = {
      unsentWork: async () => 0,
      endSession: async () => ({ cleared: true, unsent: 0 }),
      wipeAll: async () => undefined,
      session: { load: async () => null, remember: async () => undefined, rememberOfflineMaxDays: async () => undefined, forget: async () => undefined },
      forAccount: () => {
        const status = { phase: "idle" as const, pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };
        return {
          repositories: fakeDependencies().repositories,
          localOrders: fakeLocalOrders(),
          pendingCustomers: { create: jest.fn(), submit: jest.fn(), assignSeller: jest.fn(), creationAvailable: async () => false, list: async () => [], resend: async () => undefined, discard: async () => undefined },
          sync: { sync: async () => status, getStatus: () => status, subscribe: () => () => undefined, refresh: async () => status },
        };
      },
    };
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView: fakeOwnerView(), offline, push })} />);
    await screen.findByText("Estão me pagando?");
    await fireEvent.press(screen.getByRole("tab", { name: "Perfil" }));
    expect(screen.queryByText("Estão me pagando?")).toBeNull();
    await act(async () => open?.({ refType: "owner_view", refId: "2030-03-14" }));
    expect(await screen.findByText("Estão me pagando?")).toBeTruthy();
  });

  it("turns the 7h summary on in Perfil", async () => {
    const ownerView = fakeOwnerView();
    await render(<Shell dependencies={fakeDependencies({ auth: signedIn(), ownerView })} />);
    await screen.findByText("Estão me pagando?");
    await fireEvent.press(screen.getByRole("tab", { name: "Perfil" }));
    await fireEvent(screen.getByLabelText("Resumo do dia às 7h"), "valueChange", true);
    expect(ownerView.setDigest).toHaveBeenCalledWith(true);
  });
});
