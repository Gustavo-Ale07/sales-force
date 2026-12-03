import type { ApiClient } from "../data/api";

type Listener = (response: unknown) => void;
const mockModule = {
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: "ExponentPushToken[abc]" })),
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  addNotificationResponseReceivedListener: jest.fn((listener: Listener) => {
    mockListeners.push(listener);
    return { remove: jest.fn() };
  }),
  getLastNotificationResponse: jest.fn(() => null as unknown),
  clearLastNotificationResponse: jest.fn(),
};
const mockListeners: Listener[] = [];
jest.mock("expo-notifications", () => mockModule);

import { createPushPort } from "./push-registration";

function fakeApi() {
  const ok = { response: { ok: true, status: 204 }, data: undefined, error: undefined };
  const put = jest.fn(async (..._args: unknown[]) => ok);
  const post = jest.fn(async (..._args: unknown[]) => ok);
  return { api: { PUT: put, POST: post } as unknown as ApiClient, put, post };
}

function response(id: string, data: Record<string, unknown>) {
  return { notification: { request: { identifier: id, content: { data } } } };
}

beforeEach(() => {
  mockListeners.length = 0;
  mockModule.getPermissionsAsync.mockReset().mockResolvedValue({ status: "granted" });
  mockModule.requestPermissionsAsync.mockReset().mockResolvedValue({ status: "granted" });
  mockModule.getLastNotificationResponse.mockReset().mockReturnValue(null);
  mockModule.clearLastNotificationResponse.mockReset();
});

describe("push port: device token per account", () => {
  it("registers the token on sign-in when the system already granted permission, without asking", async () => {
    const { api, put } = fakeApi();
    await expect(createPushPort(api).register()).resolves.toBe(true);
    expect(put).toHaveBeenCalledWith("/push-devices", { body: expect.objectContaining({ token: "ExponentPushToken[abc]" }) });
    expect(mockModule.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("register never opens the system dialog and registers nothing without permission", async () => {
    mockModule.getPermissionsAsync.mockResolvedValue({ status: "undetermined", canAskAgain: true });
    const { api, put } = fakeApi();
    await expect(createPushPort(api).register()).resolves.toBe(false);
    expect(mockModule.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("enable opens the system dialog, then registers; a refusal registers nothing", async () => {
    mockModule.getPermissionsAsync.mockResolvedValue({ status: "undetermined", canAskAgain: true });
    const { api, put } = fakeApi();
    await expect(createPushPort(api).enable()).resolves.toBe(true);
    expect(mockModule.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    mockModule.requestPermissionsAsync.mockResolvedValue({ status: "denied" });
    put.mockClear();
    await expect(createPushPort(api).enable()).resolves.toBe(false);
    expect(put).not.toHaveBeenCalled();
  });

  it("reports the permission state", async () => {
    const { api } = fakeApi();
    const port = createPushPort(api);
    await expect(port.permission()).resolves.toBe("granted");
    mockModule.getPermissionsAsync.mockResolvedValue({ status: "undetermined", canAskAgain: true });
    await expect(port.permission()).resolves.toBe("ask");
    mockModule.getPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
    await expect(port.permission()).resolves.toBe("blocked");
  });

  it("removes the token on sign-out", async () => {
    const { api, post } = fakeApi();
    const port = createPushPort(api);
    await port.register();
    await port.unregister();
    expect(post).toHaveBeenCalledWith("/push-devices/remove", { body: { token: "ExponentPushToken[abc]" } });
  });

  it("removes the token even after an app restart (nothing registered in this process)", async () => {
    const { api, post } = fakeApi();
    await createPushPort(api).unregister();
    expect(post).toHaveBeenCalledWith("/push-devices/remove", { body: { token: "ExponentPushToken[abc]" } });
  });

  it("an offline sign-out does not throw", async () => {
    const { api, post } = fakeApi();
    post.mockRejectedValue(new Error("network"));
    await expect(createPushPort(api).unregister()).resolves.toBeUndefined();
  });
});

describe("push port: tap on a notification", () => {
  it("delivers the target of a tap while the app runs", () => {
    const listener = jest.fn();
    createPushPort(fakeApi().api).onOpen(listener);
    mockListeners[0]?.(response("n1", { refType: "order", refId: "ord-1" }));
    expect(listener).toHaveBeenCalledWith({ refType: "order", refId: "ord-1" });
  });

  it("ignores a notification without a target", () => {
    const listener = jest.fn();
    createPushPort(fakeApi().api).onOpen(listener);
    mockListeners[0]?.(response("n2", {}));
    expect(listener).not.toHaveBeenCalled();
  });

  it("delivers the notification that opened the app from a closed state, once", async () => {
    mockModule.getLastNotificationResponse.mockReturnValue(response("cold-1", { refType: "order", refId: "ord-9" }));
    const listener = jest.fn();
    createPushPort(fakeApi().api).onOpen(listener);
    await Promise.resolve();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledWith({ refType: "order", refId: "ord-9" });
    // The same response arriving again through the live listener never opens twice.
    mockListeners[0]?.(response("cold-1", { refType: "order", refId: "ord-9" }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mockModule.clearLastNotificationResponse).toHaveBeenCalled();
  });
});
