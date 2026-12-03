import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { SyncManager } from "@salesforce/mobile-db";

/** RT-1 live follow of the orders area while a screen is open: how often each screen asks again. */
export const ORDER_DETAIL_REFRESH_MS = 15_000;
export const ORDER_LIST_REFRESH_MS = 30_000;

/** What the open Vendas screens need to follow Sankhya without the seller doing anything. Every call resolves `false` when nothing ran or a read failed (offline, server down): the caller stays silent. */
export interface LiveOrdersPort {
  /** Re-reads the account's orders from the server into the local database (merge; orders with pending work are never dropped). */
  refreshOrders(): Promise<boolean>;
  /** Asks the server to re-read ONE order from Sankhya and reads its stage back into the local database. */
  refreshOrder(localId: string): Promise<boolean>;
}

export function createLiveOrders(sync: SyncManager | null | undefined): LiveOrdersPort | undefined {
  if (sync?.backgroundRefresh === undefined) return undefined;
  return {
    refreshOrders: () => sync.backgroundRefresh!({ orders: true }),
    refreshOrder: (localId) => sync.backgroundRefresh!({ order: { localId } }),
  };
}

/** True while the app is in the foreground. */
export function useForeground(): boolean {
  const [foreground, setForeground] = useState(AppState.currentState !== "background" && AppState.currentState !== "inactive");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setForeground(next === "active"));
    return () => subscription.remove();
  }, []);
  return foreground;
}

/**
 * Runs `task` every `ms` while `enabled`, never two at once (a slow run skips the ticks it overlaps). The timer is removed the moment
 * `enabled` turns false or the component unmounts, and a run that ends afterwards is ignored by the caller through `alive`.
 */
export function useInterval(task: (alive: () => boolean) => Promise<void> | void, ms: number, enabled: boolean): void {
  const latest = useRef(task);
  useEffect(() => {
    latest.current = task;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      void Promise.resolve()
        .then(() => latest.current(() => alive))
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    }, ms);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled, ms]);
}
