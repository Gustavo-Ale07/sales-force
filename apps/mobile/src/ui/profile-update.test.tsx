import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import { account } from "../test-doubles";
import type { AppUpdateFlow } from "../update/device-update";
import type { OtaCheck } from "../update/ota-update";
import { ProfileScreen } from "./profile-screen";
import { renderWithModal } from "./test-modal-wrapper";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };

function flow(checks: (OtaCheck | "apk")[], download: AppUpdateFlow["download"] = async () => "reloading", downloadApk: AppUpdateFlow["downloadApk"] = async () => "installer") {
  const check = jest.fn<Promise<OtaCheck | "apk">, []>(async () => checks.shift() ?? "none");
  const port = { check, download: jest.fn(download), downloadApk: jest.fn(downloadApk) };
  return port;
}

async function open(updateFlow: AppUpdateFlow) {
  await renderWithModal(<ProfileScreen account={account} status={idle} connectivity="online" onSyncNow={() => undefined} onSignOut={() => undefined} updateFlow={updateFlow} />);
  fireEvent.press(screen.getByLabelText("Verificar atualização do aplicativo"));
}

describe("ProfileScreen manual update", () => {
  it("offers Baixar / Agora não when an update exists, and Agora não closes without downloading", async () => {
    const port = flow(["available"]);
    await open(port);
    expect(await screen.findByText("Nova versão disponível")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Agora não"));
    await waitFor(() => expect(screen.queryByText("Nova versão disponível")).toBeNull());
    expect(port.download).not.toHaveBeenCalled();
  });

  it("Baixar shows progress while downloading and restarts through the flow", async () => {
    let finish: (value: "reloading") => void = () => undefined;
    const port = flow(["available"], () => new Promise((resolve) => { finish = resolve; }));
    await open(port);
    fireEvent.press(await screen.findByLabelText("Baixar"));
    expect(await screen.findByText("Baixando…")).toBeTruthy();
    expect(screen.getByTestId("app-modal-busy")).toBeTruthy();
    expect(port.download).toHaveBeenCalledTimes(1);
    finish("reloading");
  });

  it("a newer APK (no OTA) is offered and never reported as 'versão mais recente'; Baixar APK opens the installer flow", async () => {
    const port = flow(["apk"]);
    await open(port);
    expect(await screen.findByText("Nova versão do aplicativo disponível")).toBeTruthy();
    expect(screen.queryByText("O app está na versão mais recente")).toBeNull();
    fireEvent.press(screen.getByLabelText("Baixar APK"));
    await waitFor(() => expect(port.downloadApk).toHaveBeenCalledTimes(1));
    expect(port.download).not.toHaveBeenCalled();
  });

  it("says the app is up to date when there is no update", async () => {
    await open(flow(["none"]));
    expect(await screen.findByText("O app está na versão mais recente")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Ok"));
    await waitFor(() => expect(screen.queryByText("O app está na versão mais recente")).toBeNull());
  });

  it("offline: explains and Tentar de novo checks again", async () => {
    const port = flow(["offline", "none"]);
    await open(port);
    expect(await screen.findByText("Não foi possível verificar")).toBeTruthy();
    expect(screen.getByText("Sem conexão com a internet.")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Tentar de novo"));
    expect(await screen.findByText("O app está na versão mais recente")).toBeTruthy();
    expect(port.check).toHaveBeenCalledTimes(2);
  });

  it("other failures show a short actionable message", async () => {
    await open(flow(["failed"]));
    expect(await screen.findByText("Tente de novo em instantes.")).toBeTruthy();
  });

  it("download failure offers Tentar de novo", async () => {
    const port = flow(["available"], async () => "failed");
    await open(port);
    fireEvent.press(await screen.findByLabelText("Baixar"));
    expect(await screen.findByText("Não foi possível baixar")).toBeTruthy();
  });

  it("disables the button while checking", async () => {
    let resolve: (value: OtaCheck) => void = () => undefined;
    const port = { check: jest.fn(() => new Promise<OtaCheck>((r) => { resolve = r; })), download: jest.fn(), downloadApk: jest.fn() };
    await open(port);
    await waitFor(() => expect(screen.getByLabelText("Verificar atualização do aplicativo")).toBeDisabled());
    expect(screen.getByText("Verificando…")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Verificar atualização do aplicativo"));
    expect(port.check).toHaveBeenCalledTimes(1);
    resolve("none");
    await screen.findByText("O app está na versão mais recente");
  });
});
