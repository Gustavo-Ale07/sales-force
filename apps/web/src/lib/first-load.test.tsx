import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppServicesProvider } from "./app-context";
import { resetFirstLoad, useFirstLoad } from "./first-load";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return (
    <AppServicesProvider value={{ config: {} as never, authClient: {} as never, api: {} as never }}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </AppServicesProvider>
  );
}

describe("useFirstLoad", () => {
  beforeEach(() => resetFirstLoad());

  it("derives percent and step states from the finished loaders, then ends done", async () => {
    const loaders = Array.from({ length: 6 }, () => vi.fn(async () => undefined));
    const { result } = renderHook(() => useFirstLoad(true, loaders), { wrapper });
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(result.current.percent).toBe(100);
    expect(result.current.steps.every((step) => step.state === "done")).toBe(true);
    expect(result.current.steps[0]!.label).toBe("Seus clientes");
    expect(loaders.every((loader) => loader.mock.calls.length === 1)).toBe(true);
  });

  it("stops on an error, reports it and resumes at the failed stage on retry", async () => {
    const second = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const first = vi.fn(async () => undefined);
    const loaders = [first, second];
    const { result } = renderHook(() => useFirstLoad(true, loaders), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.percent).toBe(50);
    expect(result.current.steps.map((step) => step.state)).toEqual(["done", "pending"]);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });
});
