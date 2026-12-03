import { Platform } from "react-native";
import { callApi, type ApiClient } from "../data/api";

/**
 * Push registration (RF-NOT-1). `expo-notifications` is a native module: a build that does not include it (an APK older than this
 * feature) simply has no push, and the notification central keeps working. The token is sent to the server only; it is never logged.
 *
 * The device token belongs to the signed-in account: it is registered on sign-in (`register`, only when the system already granted
 * permission, or `enable` after the Force's own explanation) and removed on sign-out (`unregister`).
 */
export interface NotificationResponseLike {
  readonly notification: { readonly request: { readonly identifier?: string; readonly content: { readonly data?: Record<string, unknown> } } };
}

interface NotificationsModule {
  getPermissionsAsync(): Promise<{ status: string; canAskAgain?: boolean }>;
  requestPermissionsAsync(): Promise<{ status: string }>;
  getExpoPushTokenAsync(options?: { projectId?: string }): Promise<{ data: string }>;
  setNotificationHandler(handler: { handleNotification: () => Promise<Record<string, boolean>> }): void;
  addNotificationResponseReceivedListener(listener: (response: NotificationResponseLike) => void): { remove(): void };
  setNotificationChannelAsync?(id: string, channel: Record<string, unknown>): Promise<unknown>;
  /** The notification that opened the app from a closed state (SDK 57: synchronous). */
  getLastNotificationResponse?(): NotificationResponseLike | null | Promise<NotificationResponseLike | null>;
  clearLastNotificationResponse?(): void;
}

function loadModule(): NotificationsModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-notifications") as NotificationsModule;
  } catch {
    return null;
  }
}

export interface PushTarget {
  readonly refType: string;
  readonly refId: string;
}

/** `granted`: registers without asking. `ask`: the system dialog can still be shown. `blocked`: only the device settings can allow it. `unavailable`: no push in this build. */
export type PushPermission = "granted" | "ask" | "blocked" | "unavailable";

export interface PushPort {
  /** Where the permission stands, without asking anything. */
  permission(): Promise<PushPermission>;
  /** Registers the device token for the signed-in account when the system already granted permission. Never opens the system dialog. Returns false otherwise. */
  register(): Promise<boolean>;
  /** Opens the system permission dialog (call it only after the Force's own explanation), then registers. Returns true when push is on. */
  enable(): Promise<boolean>;
  /** Removes the token of this device from the server (sign-out, account change). Best effort; also works after an app restart. */
  unregister(): Promise<void>;
  /** A tap on a push (app open, in the background or closed) opens its target. Returns the unsubscribe function. */
  onOpen(listener: (target: PushTarget) => void): () => void;
}

function targetOf(response: NotificationResponseLike): PushTarget | null {
  const data = response.notification.request.content.data ?? {};
  return typeof data.refType === "string" && typeof data.refId === "string" ? { refType: data.refType, refId: data.refId } : null;
}

export function createPushPort(api: ApiClient, projectId?: string): PushPort {
  const notifications = loadModule();
  let lastToken: string | null = null;
  /** Responses already delivered to a listener: the cold-start response and the live event never open twice. */
  const delivered = new Set<string>();
  notifications?.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });

  async function deviceToken(): Promise<string> {
    if (notifications === null) throw new Error("push unavailable");
    return (await notifications.getExpoPushTokenAsync(projectId === undefined ? undefined : { projectId })).data;
  }

  async function registerToken(): Promise<boolean> {
    if (notifications === null) return false;
    try {
      if (Platform.OS === "android") await notifications.setNotificationChannelAsync?.("default", { name: "Avisos", importance: 4 });
      const token = await deviceToken();
      await callApi(() => api.PUT("/push-devices", { body: { token, platform: Platform.OS === "ios" ? "ios" : "android" } }));
      lastToken = token;
      return true;
    } catch {
      return false;
    }
  }

  return {
    async permission() {
      if (notifications === null) return "unavailable";
      try {
        const current = await notifications.getPermissionsAsync();
        if (current.status === "granted") return "granted";
        return current.status === "denied" && current.canAskAgain === false ? "blocked" : "ask";
      } catch {
        return "unavailable";
      }
    },
    async register() {
      if (notifications === null) return false;
      try {
        if ((await notifications.getPermissionsAsync()).status !== "granted") return false;
      } catch {
        return false;
      }
      return registerToken();
    },
    async enable() {
      if (notifications === null) return false;
      try {
        let status = (await notifications.getPermissionsAsync()).status;
        if (status !== "granted") status = (await notifications.requestPermissionsAsync()).status;
        if (status !== "granted") return false;
      } catch {
        return false;
      }
      return registerToken();
    },
    async unregister() {
      if (notifications === null) return;
      try {
        // After an app restart the in-memory token is gone: read it again (the device token does not change per account).
        const token = lastToken ?? (await deviceToken());
        await callApi(() => api.POST("/push-devices/remove", { body: { token } }));
        lastToken = null;
      } catch {
        // Offline sign-out or no permission: the server stops using the token when it is registered to another account or reported as unregistered.
      }
    },
    onOpen(listener) {
      if (notifications === null) return () => undefined;
      const deliver = (response: NotificationResponseLike | null | undefined) => {
        if (response === null || response === undefined) return;
        const id = response.notification.request.identifier;
        if (id !== undefined) {
          if (delivered.has(id)) return;
          delivered.add(id);
        }
        const target = targetOf(response);
        if (target !== null) listener(target);
      };
      const subscription = notifications.addNotificationResponseReceivedListener(deliver);
      // The notification that opened the app from a closed state arrived before this listener existed.
      try {
        void Promise.resolve(notifications.getLastNotificationResponse?.()).then((last) => {
          deliver(last);
          if (last !== null && last !== undefined) notifications.clearLastNotificationResponse?.();
        }, () => undefined);
      } catch {
        // No cold-start response available in this build.
      }
      return () => subscription.remove();
    },
  };
}
