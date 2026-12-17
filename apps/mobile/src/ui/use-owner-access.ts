import { useCallback, useEffect, useState } from "react";
import type { OwnerViewAccess } from "@salesforce/contracts";
import type { OwnerViewPort } from "../data/owner-view";

export interface OwnerAccessState {
  /** The server's answer for the signed-in account; null until it answered. Kept in memory only. */
  readonly access: OwnerViewAccess | null;
  readonly refresh: () => void;
  readonly update: (next: OwnerViewAccess) => void;
}

/**
 * Asks who sees the owner view, whenever the device is online: at sign-in and each time the Início is entered (`onHome`).
 * A failed question keeps the last answer; without one the usual Início stays.
 */
export function useOwnerAccess(port: OwnerViewPort | undefined, accountId: string | null, online: boolean, onHome: boolean): OwnerAccessState {
  const [answer, setAnswer] = useState<{ readonly accountId: string; readonly access: OwnerViewAccess } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (port === undefined || accountId === null || !online) return undefined;
    let current = true;
    port.access().then(
      (access) => {
        if (current) setAnswer({ accountId, access });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [port, accountId, online, onHome, attempt]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const update = useCallback(
    (access: OwnerViewAccess) => {
      if (accountId !== null) setAnswer({ accountId, access });
    },
    [accountId],
  );
  return { access: answer !== null && answer.accountId === accountId ? answer.access : null, refresh, update };
}
