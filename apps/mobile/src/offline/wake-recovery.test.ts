
import { RECOVERY_DELAYS_MS, startRecovery } from "./wake-recovery";

function fakeTimers() {
  const queue: { run: () => void; ms: number; id: number }[] = [];
  let next = 0;
  return {
    setTimer: (run: () => void, ms: number) => {
      const id = (next += 1);
      queue.push({ run, ms, id });
      return id;
    },
    clearTimer: (id: unknown) => {
      const at = queue.findIndex((t) => t.id === id);
      if (at >= 0) queue.splice(at, 1);
    },
    queue,
    async fire() {
      const t = queue.shift();
      t?.run();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe("wake recovery", () => {
  it("tries at once and stops after the first success", async () => {
    const timers = fakeTimers();
    const attempt = jest.fn(async () => true);
    startRecovery({ attempt, ...timers });
    await Promise.resolve();
    await Promise.resolve();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(timers.queue).toHaveLength(0);
  });

  it("retries on the short delays until an attempt works (the radio was not ready at first)", async () => {
    const timers = fakeTimers();
    const results = [false, false, true];
    const attempt = jest.fn(async () => results.shift() ?? true);
    startRecovery({ attempt, ...timers });
    await Promise.resolve();
    await Promise.resolve();
    expect(timers.queue[0]?.ms).toBe(RECOVERY_DELAYS_MS[0]);
    await timers.fire();
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(timers.queue[0]?.ms).toBe(RECOVERY_DELAYS_MS[1]);
    await timers.fire();
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(timers.queue).toHaveLength(0);
  });

  it("a throwing attempt counts as a failure and is retried", async () => {
    const timers = fakeTimers();
    const attempt = jest.fn().mockRejectedValueOnce(new Error("net")).mockResolvedValue(true);
    startRecovery({ attempt, ...timers });
    await Promise.resolve();
    await Promise.resolve();
    await timers.fire();
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last delay (the slow timers take over) and cancel stops it", async () => {
    const timers = fakeTimers();
    const attempt = jest.fn(async () => false);
    const stop = startRecovery({ attempt, delaysMs: [10, 20], ...timers });
    await Promise.resolve();
    await Promise.resolve();
    await timers.fire();
    await timers.fire();
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(timers.queue).toHaveLength(0);

    const timers2 = fakeTimers();
    const attempt2 = jest.fn(async () => false);
    const stop2 = startRecovery({ attempt: attempt2, ...timers2 });
    await Promise.resolve();
    await Promise.resolve();
    stop2();
    expect(timers2.queue).toHaveLength(0);
    stop();
  });
});
