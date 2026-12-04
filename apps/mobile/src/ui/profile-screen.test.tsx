import { screen, within } from "@testing-library/react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import { APP_VERSION } from "../app-info";
import { account } from "../test-doubles";
import { ProfileScreen } from "./profile-screen";
import { renderWithModal } from "./test-modal-wrapper";

const idle: SyncStatus = { phase: "idle", pending: 0, needsAttention: 0, lastSyncedAt: null, lastError: null };

describe("ProfileScreen identity and sync", () => {
  it("shows the name and the role once, and a single sync line with the real time of the last sync", async () => {
    const synced: SyncStatus = { ...idle, lastSyncedAt: "2026-12-04T14:35:00.000Z" };
    await renderWithModal(<ProfileScreen account={account} status={synced} connectivity="online" onSyncNow={() => undefined} onSignOut={() => undefined} />);
    expect(screen.getAllByText(account.displayName)).toHaveLength(1);
    expect(screen.queryByText("Nome")).toBeNull();
    expect(screen.queryByText("Perfil")).toBeNull();
    expect(screen.getAllByText("Última sincronização")).toHaveLength(1);
    expect(screen.queryByText(/^Sincronizado às/)).toBeNull();
    const time = new Date("2026-12-04T14:35:00.000Z");
    const two = (n: number) => String(n).padStart(2, "0");
    expect(screen.getByText(`${two(time.getDate())}/${two(time.getMonth() + 1)}/${time.getFullYear()} ${two(time.getHours())}:${two(time.getMinutes())}`)).toBeTruthy();
  });
});

describe("ProfileScreen version row", () => {
  it("shows only the version number (no update hash, no APK/OTA origin) next to 'Versão'", async () => {
    await renderWithModal(<ProfileScreen account={account} status={idle} connectivity="online" onSyncNow={() => undefined} onSignOut={() => undefined} />);
    expect(screen.getByText("Versão")).toBeTruthy();
    expect(screen.getByText(APP_VERSION)).toBeTruthy();
    expect(screen.queryByText(/atualização|pacote do APK/)).toBeNull();
  });

  it("keeps the label and the row in the same line of the card", async () => {
    await renderWithModal(<ProfileScreen account={account} status={idle} connectivity="online" onSyncNow={() => undefined} onSignOut={() => undefined} />);
    const label = screen.getByText("Versão");
    const row = label.parent;
    expect(row).toBeTruthy();
    expect(within(row as never).getByText(APP_VERSION)).toBeTruthy();
  });
});
