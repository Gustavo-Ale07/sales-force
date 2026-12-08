import { useEffect, useRef, useState } from "react";
import { describeDataError } from "../data/errors";

interface Settled<T> {
  readonly load: () => Promise<T>;
  readonly attempt: number;
  readonly data: T | null;
  readonly error: string | null;
}

export interface Remote<T> {
  readonly loading: boolean;
  /** The answer to the current request; null while loading or after a failure. */
  readonly data: T | null;
  /** The last successful answer, kept while another one is read (selectors stay on screen). */
  readonly last: T | null;
  readonly error: string | null;
  readonly retry: () => void;
}

/**
 * One online read held only in component state. `load` must be memoized: a new function is a new request. An expired session
 * goes to `onUnauthenticated`.
 */
export function useRemote<T>(load: () => Promise<T>, onUnauthenticated: () => void): Remote<T> {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  // The shell passes a new function on every render; it must not restart the read.
  const expired = useRef(onUnauthenticated);
  useEffect(() => {
    expired.current = onUnauthenticated;
  }, [onUnauthenticated]);

  useEffect(() => {
    let current = true;
    load().then(
      (data) => {
        if (current) setSettled({ load, attempt, data, error: null });
      },
      (failure: unknown) => {
        if (!current) return;
        const info = describeDataError(failure);
        if (info.kind === "unauthenticated") expired.current();
        else setSettled((previous) => ({ load, attempt, data: previous?.data ?? null, error: info.message }));
      },
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const fresh = settled !== null && settled.load === load && settled.attempt === attempt ? settled : null;
  return {
    loading: fresh === null,
    data: fresh !== null && fresh.error === null ? fresh.data : null,
    last: settled?.data ?? null,
    error: fresh?.error ?? null,
    retry: () => setAttempt((n) => n + 1),
  };
}
