export const NOTIFICATION_STREAM_PATH = "/notifications/stream";
export const NOTIFICATION_CHANGED_EVENT = "notification.changed";
export const STOCK_CHANGED_EVENT = "stock.changed";
export const APP_UPDATE_REQUESTED_EVENT = "app.update.requested";
export const NOTIFICATION_STREAM_MAX_BUFFER_CHARS = 64 * 1024;
export const NOTIFICATION_STREAM_IDLE_TIMEOUT_MS = 90_000;

export type SseEvent = {
  event: string;
  data: string;
};

type SseEventHandler = (event: SseEvent) => void;

/** Small WHATWG SSE parser that is safe to feed arbitrary fetch chunks. */
export class SseParser {
  private buffer = "";
  private eventName = "";
  private dataLines: string[] = [];

  constructor(private readonly onEvent: SseEventHandler) {}

  push(chunk: string): void {
    this.buffer += chunk;
    if (
      this.buffer.length + this.dataLines.reduce((length, line) => length + line.length, 0) >
      NOTIFICATION_STREAM_MAX_BUFFER_CHARS
    ) {
      throw new Error("Notification stream frame exceeds the size limit");
    }
    this.consumeLines(false);
  }

  end(): void {
    this.consumeLines(true);
    this.dispatch();
  }

  private consumeLines(finalChunk: boolean): void {
    while (true) {
      const lineBreakIndex = this.buffer.search(/[\r\n]/);
      if (lineBreakIndex < 0) break;
      const lineBreak = this.buffer[lineBreakIndex];
      if (lineBreak === "\r" && lineBreakIndex === this.buffer.length - 1 && !finalChunk) {
        // Keep a trailing CR until the next chunk so a split CRLF is one line
        // ending rather than an empty line followed by a second ending.
        break;
      }
      const lineEnd =
        lineBreak === "\r" && this.buffer[lineBreakIndex + 1] === "\n"
          ? lineBreakIndex + 2
          : lineBreakIndex + 1;
      const line = this.buffer.slice(0, lineBreakIndex);
      this.buffer = this.buffer.slice(lineEnd);
      this.consumeLine(line);
    }

    if (finalChunk && this.buffer) {
      const line = this.buffer;
      this.buffer = "";
      this.consumeLine(line);
    }
  }

  private consumeLine(line: string): void {
    if (line === "") {
      this.dispatch();
      return;
    }
    if (line.startsWith(":")) return;

    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    let value = separator < 0 ? "" : line.slice(separator + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") {
      this.eventName = value;
    } else if (field === "data") {
      this.dataLines.push(value);
      if (
        this.dataLines.reduce((length, line) => length + line.length, 0) >
        NOTIFICATION_STREAM_MAX_BUFFER_CHARS
      ) {
        throw new Error("Notification stream event exceeds the size limit");
      }
    }
    // id/retry and unknown fields are intentionally ignored.  They are valid
    // SSE input but have no role in this transient invalidation stream.
  }

  private dispatch(): void {
    if (!this.eventName && this.dataLines.length === 0) return;
    const event = {
      event: this.eventName || "message",
      data: this.dataLines.join("\n"),
    };
    this.eventName = "";
    this.dataLines = [];
    this.onEvent(event);
  }
}

export async function consumeNotificationStream(
  response: Response,
  signal: AbortSignal,
  onChanged: () => void,
  onStockChanged?: () => void,
  onAppUpdateRequested?: () => void,
): Promise<void> {
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "text/event-stream")
    throw new Error("Notification stream returned an unexpected content type");
  if (!response.body) throw new Error("Notification stream has no response body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser((event) => {
    if (event.event === NOTIFICATION_CHANGED_EVENT) onChanged();
    else if (event.event === STOCK_CHANGED_EVENT) onStockChanged?.();
    else if (event.event === APP_UPDATE_REQUESTED_EVENT) onAppUpdateRequested?.();
  });
  let completed = false;
  const cancelReaderOnAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancelReaderOnAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) {
        throw new DOMException("The user aborted a request.", "AbortError");
      }
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            idleTimer = setTimeout(
              () => reject(new Error("Notification stream idle timeout")),
              NOTIFICATION_STREAM_IDLE_TIMEOUT_MS,
            );
          }),
        ]);
      } finally {
        if (idleTimer !== undefined) clearTimeout(idleTimer);
      }
      const { done, value } = result;
      if (signal.aborted) {
        throw new DOMException("The user aborted a request.", "AbortError");
      }
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.end();
    completed = true;
  } finally {
    signal.removeEventListener("abort", cancelReaderOnAbort);
    if (!completed) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
