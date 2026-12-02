/**
 * Wake recovery: after the screen comes back on, the app returns from the background or the network returns, the radio is often
 * not ready for a few seconds. One attempt that fails then must not leave the app waiting for the slow timers (30-60 s): it tries
 * again at short, growing intervals until one attempt works, and then stops. Pure policy; the caller supplies the attempt.
 */
export const RECOVERY_DELAYS_MS: readonly number[] = [1500, 3000, 5000, 8000, 12000, 20000];

export interface RecoveryOptions {
  /** Resolves `true` when everything it did worked (network and server answered); `false` or a throw means "try again". */
  readonly attempt: () => Promise<boolean>;
  readonly delaysMs?: readonly number[];
  /** Test seams. */
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** Runs the first attempt now and the retries on the delays. Returns the function that stops it (background, unmount, new wake). */
export function startRecovery(options: RecoveryOptions): () => void {
  const delays = options.delaysMs ?? RECOVERY_DELAYS_MS;
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let stopped = false;
  let handle: unknown = null;

  const tryOnce = async (index: number): Promise<void> => {
    if (stopped) return;
    let ok = false;
    try {
      ok = await options.attempt();
    } catch {
      ok = false;
    }
    if (stopped || ok || index >= delays.length) return;
    handle = setTimer(() => void tryOnce(index + 1), delays[index] as number);
  };

  void tryOnce(0);
  return () => {
    stopped = true;
    if (handle !== null) clearTimer(handle);
  };
}
