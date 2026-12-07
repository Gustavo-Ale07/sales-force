import { reopenOnReturn, type AppStatePort } from "./install-resume";

function fakeAppState() {
  let listener: ((state: string) => void) | null = null;
  const port: AppStatePort = {
    addEventListener: (_type, next) => {
      listener = next;
      return { remove: () => { listener = null; } };
    },
  };
  return { port, emit: (state: string) => listener?.(state), listening: () => listener !== null };
}

describe("reopenOnReturn", () => {
  it("reopens the installer once when the seller comes back from the settings", () => {
    const state = fakeAppState();
    const reopen = jest.fn();
    reopenOnReturn(state.port, reopen);
    state.emit("active"); // still on the app: nothing
    expect(reopen).not.toHaveBeenCalled();
    state.emit("background");
    state.emit("active");
    state.emit("background");
    state.emit("active");
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(state.listening()).toBe(false);
  });

  it("does nothing after being cancelled", () => {
    const state = fakeAppState();
    const reopen = jest.fn();
    const cancel = reopenOnReturn(state.port, reopen);
    state.emit("background");
    cancel();
    state.emit("active");
    expect(reopen).not.toHaveBeenCalled();
    expect(state.listening()).toBe(false);
  });
});
