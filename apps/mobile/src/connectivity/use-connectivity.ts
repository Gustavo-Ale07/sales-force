import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { ConnectivityPort, ConnectivityState } from "./connectivity";

/** Current connectivity state; `unknown` until the first reading. Read again when the app returns to the foreground (the OS may not have pushed the change while the screen was off). */
export function useConnectivity(port: ConnectivityPort): ConnectivityState {
  const [state, setState] = useState<ConnectivityState>("unknown");

  useEffect(() => {
    let active = true;
    const read = () => {
      port
        .getState()
        .then((current) => {
          if (active) setState(current);
        })
        .catch(() => {
          // The subscription keeps working; "unknown" is the honest answer until it reports.
        });
    };
    const unsubscribe = port.subscribe((next) => {
      if (active) setState(next);
    });
    read();
    const wake = AppState.addEventListener("change", (next) => {
      if (next === "active") read();
    });
    return () => {
      active = false;
      unsubscribe();
      wake.remove();
    };
  }, [port]);

  return state;
}
