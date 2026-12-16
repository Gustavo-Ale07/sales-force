/**
 * Playing a downloaded lesson. `expo-video` is native and the installed APKs that receive this code by OTA do not have it:
 * it is only loaded after asking for the module, and without it the phone's own video player opens the file.
 */
import { requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import * as IntentLauncher from "expo-intent-launcher";
import type * as ExpoVideo from "expo-video";

const FLAG_GRANT_READ_URI_PERMISSION = 1;

declare const require: (id: string) => unknown;

/** `expo-video`, or `null` when this APK was built without it. */
export function inAppVideo(): typeof ExpoVideo | null {
  if (requireOptionalNativeModule("ExpoVideo") === null) return null;
  return require("expo-video") as typeof ExpoVideo;
}

export async function openInPhonePlayer(uri: string): Promise<void> {
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: new File(uri).contentUri,
    type: "video/mp4",
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  });
}
