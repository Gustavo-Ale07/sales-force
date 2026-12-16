import { SERVER_CODE_HEADER, storedServerKey } from "./server-code";

/**
 * The part of `EventSource` the site uses, over `fetch`. The browser's `EventSource` cannot send headers, so the server-code guard
 * refused every `GET /sync/events` of the site with 401. A refusal here never drops the stored code (the ordinary calls decide that).
 * Reconnection belongs to the caller.
 */
export class SyncEventStream {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  private readonly listeners: ((event: MessageEvent) => void)[] = [];
  private readonly controller = new AbortController();

  constructor(url: string) {
    void this.read(url);
  }

  addEventListener(_name: "ping", listener: (event: MessageEvent) => void): void {
    this.listeners.push(listener);
  }

  close(): void {
    this.controller.abort();
  }

  private async read(url: string): Promise<void> {
    try {
      const key = storedServerKey();
      const response = await globalThis.fetch(new URL(url, window.location.origin).toString(), {
        headers: { Accept: "text/event-stream", ...(key === null ? {} : { [SERVER_CODE_HEADER]: key }) },
        credentials: "same-origin",
        signal: this.controller.signal,
      });
      if (!response.ok || response.body === null) throw new Error("stream refused");
      this.onopen?.();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, "\n");
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          this.dispatch(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
      }
    } catch {
      // Refused, dropped or aborted: reported below unless we closed it ourselves.
    }
    if (!this.controller.signal.aborted) this.onerror?.();
  }

  private dispatch(frame: string): void {
    let name = "message";
    let data = "";
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (data === "") return;
    const event = new MessageEvent(name, { data });
    if (name === "ping") for (const listener of this.listeners) listener(event);
    else this.onmessage?.(event);
  }
}
