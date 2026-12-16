import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncEventStream } from "./event-stream";
import { SERVER_CODE_HEADER } from "./server-code";
import * as serverCode from "./server-code";

vi.unmock("./event-stream");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SyncEventStream", () => {
  it("sends the server code, delivers the pings and reports the end of the stream", async () => {
    vi.spyOn(serverCode, "storedServerKey").mockReturnValue("test-key");
    const body = new Response(': connected\n\nevent: ping\ndata: {"topic":"orders"}\n\n: keep-alive\n\n').body;
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, body }) as Response);
    vi.stubGlobal("fetch", fetched);
    const stream = new SyncEventStream("/api/v1/sync/events");
    const pings: string[] = [];
    const opened = vi.fn();
    stream.onopen = opened;
    stream.addEventListener("ping", (event) => pings.push(event.data as string));
    await new Promise<void>((resolve) => (stream.onerror = resolve));
    expect(fetched.mock.calls[0]![1].headers).toMatchObject({ [SERVER_CODE_HEADER]: "test-key" });
    expect(opened).toHaveBeenCalledOnce();
    expect(pings).toEqual(['{"topic":"orders"}']);
  });

  it("a refusal is an error and keeps the stored code", async () => {
    const clear = vi.spyOn(serverCode, "clearServerCode");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    const stream = new SyncEventStream("/api/v1/sync/events");
    await new Promise<void>((resolve) => (stream.onerror = resolve));
    expect(clear).not.toHaveBeenCalled();
  });
});
