import { apiConfig } from "../config";
import { getServerConnection } from "../server/server-connection";
import { checkUpdateNeed } from "./apk-update";
import { cancelPendingInstall, createDeviceIo, installedVersionCode, runApkUpdate } from "./apk-update-io";
import { runStartupCheck, type StartupCheck } from "./startup-check";
import { checkOtaUpdate, downloadOtaAndReload, runOtaUpdate, type OtaCheck, type UpdatesPort } from "./ota-update";
import { updateResultMessage, updateStepMessage } from "./update-messages";

// Update channel = build profile; only distributable builds (staging, production) have one. Inlined by Expo at bundle time.
const channel: string | undefined = process.env.EXPO_PUBLIC_BUILD_PROFILE === "staging" ? "staging" : process.env.EXPO_PUBLIC_BUILD_PROFILE === "production" ? "production" : undefined;
/** The API origin comes from the server code (set before the app opens); the build-time address only backs development. */
function currentOrigin(): string | undefined {
  return getServerConnection()?.origin ?? (apiConfig.ok ? new URL(apiConfig.baseUrl).origin : undefined);
}

/** True when this build can update itself (Android, staging channel, https API origin). */
export function updateAvailable(): boolean {
  return channel !== undefined && currentOrigin() !== undefined && installedVersionCode() !== null;
}

/** Stable reference (the gate runs it once per mount). Undefined when this build has no update channel. */
export const startupUpdateCheck: (() => Promise<StartupCheck>) | undefined = channel !== undefined
  ? () => {
      const origin = currentOrigin();
      const versionCode = installedVersionCode();
      if (versionCode === null || origin === undefined) return Promise.resolve<StartupCheck>({ kind: "open" });
      return runStartupCheck({ io: createDeviceIo(), apiOrigin: origin, channel, installedVersionCode: versionCode });
    }
  : undefined;

let launchOtaStarted = false;

/**
 * On open: check, download and apply a new OTA at once (one reload, no message). Any failure or "no update" leaves the
 * app running on the current version. Runs once per process; after the reload the new bundle finds nothing newer.
 */
export function applyOtaOnLaunch(updates: UpdatesPort = loadUpdates()): Promise<void> {
  if (launchOtaStarted || channel === undefined) return Promise.resolve();
  launchOtaStarted = true;
  return runOtaUpdate(updates).then(() => undefined, () => undefined);
}

/** Downloads, verifies and opens the installer; resolves with the pt-BR message to show. */
export async function installUpdate(onStatus: (text: string) => void, cancelled?: () => boolean): Promise<string> {
  // OTA first (JS bundle): check, download, save local work, restart on the new bundle. No OTA -> the APK check below.
  onStatus(updateStepMessage("checking"));
  const ota = await runOtaUpdate(loadUpdates());
  if (ota === "reloading") return "";
  if (ota === "offline") return updateResultMessage({ kind: "unavailable", reason: "network" });
  if (ota === "failed") return "Não foi possível baixar a atualização. Tente novamente.";
  const origin = currentOrigin();
  if (origin === undefined) return updateResultMessage({ kind: "unavailable", reason: "no-channel" });
  return updateResultMessage(await runApkUpdate({ apiOrigin: origin, channel, onStep: (step, progress) => onStatus(updateStepMessage(step, progress)), ...(cancelled ? { cancelled } : {}) }));
}

export { cancelPendingInstall };

/** Manual flow behind the Profile button: ask first, download only when the user agrees. */
export interface AppUpdateFlow {
  /** "apk" = no OTA, but the channel manifest has a newer APK than the installed versionCode (needs the installer). */
  check(): Promise<OtaCheck | "apk">;
  /** Downloads and restarts the app on the new version; resolves only when it did not restart. */
  download(): Promise<"reloading" | "offline" | "failed">;
  /** Downloads the newer APK, verifies it and opens the Android installer. */
  downloadApk(): Promise<"installer" | "offline" | "failed">;
}

/** Manual check: OTA first; when there is none, the APK manifest (an OTA never replaces a native/APK release). */
export async function checkUpdates(updates: UpdatesPort, apkNeed: () => Promise<"apk" | "none" | "failed" | "offline">): Promise<OtaCheck | "apk"> {
  const ota = await checkOtaUpdate(updates);
  if (ota !== "none") return ota;
  const apk = await apkNeed();
  return apk === "none" ? "none" : apk;
}

async function apkNeed(): Promise<"apk" | "none" | "failed" | "offline"> {
  const origin = currentOrigin();
  const versionCode = installedVersionCode();
  if (channel === undefined || origin === undefined || versionCode === null) return "none";
  const need = await checkUpdateNeed({ io: createDeviceIo(), apiOrigin: origin, channel, installedVersionCode: versionCode });
  if (need.kind === "available" || need.kind === "required") return "apk";
  if (need.kind === "unavailable") return need.reason === "network" ? "offline" : "failed";
  return "none";
}

export const appUpdateFlow: AppUpdateFlow = {
  check: () => checkUpdates(loadUpdates(), apkNeed),
  download: () => downloadOtaAndReload(loadUpdates()),
  downloadApk: async () => {
    const origin = currentOrigin();
    if (origin === undefined) return "failed";
    const result = await runApkUpdate({ apiOrigin: origin, channel });
    if (result.kind === "installer-opened") return "installer";
    return result.kind === "unavailable" && result.reason === "network" ? "offline" : "failed";
  },
};

/** The real expo-updates module; a missing native module behaves as disabled. */
function loadUpdates(): UpdatesPort {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-updates") as UpdatesPort;
  } catch {
    return { isEnabled: false, checkForUpdateAsync: async () => ({ isAvailable: false }), fetchUpdateAsync: async () => ({}), reloadAsync: async () => undefined };
  }
}
