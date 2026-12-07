import { act, renderHook } from "@testing-library/react-native";
import { notifyOrdersPing, useOrdersPing } from "./orders-ping";

describe("orders ping", () => {
  it("grows on every ping while mounted and stops after unmount", async () => {
    const view = await renderHook(() => useOrdersPing());
    expect(view.result.current).toBe(0);
    await act(async () => notifyOrdersPing());
    await act(async () => notifyOrdersPing());
    expect(view.result.current).toBe(2);
    await view.unmount();
    expect(() => notifyOrdersPing()).not.toThrow();
  });
});
