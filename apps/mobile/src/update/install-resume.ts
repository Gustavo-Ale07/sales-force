/** The slice of React Native's AppState this needs (injectable for tests). */
export interface AppStatePort {
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
}

/**
 * The first time Android may only show "install unknown apps": the seller goes to the settings and comes back to the app with
 * nothing on screen. This calls `reopen` ONCE, the next time the app returns to the foreground after having left it, and then
 * stops listening. Returns the cancel function ("Agora não").
 */
export function reopenOnReturn(appState: AppStatePort, reopen: () => void): () => void {
  let left = false;
  let done = false;
  const subscription = appState.addEventListener("change", (state) => {
    if (done) return;
    if (state !== "active") {
      left = true;
      return;
    }
    if (!left) return;
    done = true;
    subscription.remove();
    reopen();
  });
  return () => {
    if (done) return;
    done = true;
    subscription.remove();
  };
}
