import { describe, expect, it, vi } from "vitest";
import {
  consumeNotificationStream,
  NOTIFICATION_STREAM_MAX_BUFFER_CHARS,
  NOTIFICATION_CHANGED_EVENT,
  STOCK_CHANGED_EVENT,
  SseParser,
} from "../src/api/notification-stream";

describe("notification SSE parser", () => {
  it("handles comments, split CRLF boundaries, and multiple events", () => {
    const events: Array<{ event: string; data: string }> = [];
    const parser = new SseParser((event) => events.push(event));

    parser.push(": keepalive\r\nevent: notification.changed\r");
    parser.push("\ndata: first\r\n\r\nevent: other\n");
    parser.push("data: ignored\n\n");
    parser.end();

    expect(events).toEqual([
      { event: NOTIFICATION_CHANGED_EVENT, data: "first" },
      { event: "other", data: "ignored" },
    ]);
  });

  it("ignores malformed or unknown fields without crashing", () => {
    const onEvent = vi.fn();
    const parser = new SseParser(onEvent);

    expect(() => {
      parser.push("unknown-field\n:event comment\ndata: ok\n\n");
      parser.push("event: notification.changed\ndata: line one\ndata: line two\n\n");
      parser.end();
    }).not.toThrow();

    expect(onEvent).toHaveBeenCalledWith({ event: "message", data: "ok" });
    expect(onEvent).toHaveBeenCalledWith({
      event: NOTIFICATION_CHANGED_EVENT,
      data: "line one\nline two",
    });
  });

  it("routes notification and stock invalidations without interpreting payloads", async () => {
    const changed = vi.fn();
    const stockChanged = vi.fn();
    const chunks = [
      `event: other\ndata: ignored\n\nevent: ${NOTIFICATION_CHANGED_EVENT}\ndata: {}\n\n`,
      `event: ${STOCK_CHANGED_EVENT}\ndata: product=123\n\n`,
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });

    await consumeNotificationStream(
      new Response(stream, { headers: { "content-type": "text/event-stream" } }),
      new AbortController().signal,
      changed,
      stockChanged,
    );

    expect(changed).toHaveBeenCalledOnce();
    expect(stockChanged).toHaveBeenCalledOnce();
  });

  it("cancels a pending reader when the stream signal is aborted", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const controller = new AbortController();
    const consuming = consumeNotificationStream(
      new Response(stream, { headers: { "content-type": "text/event-stream" } }),
      controller.signal,
      vi.fn(),
    );

    controller.abort();

    await expect(consuming).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

  it("rejects unexpected content types and oversized unterminated frames", async () => {
    await expect(
      consumeNotificationStream(
        new Response("not an event stream", { headers: { "content-type": "text/html" } }),
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toThrow(/content type/i);
    const parser = new SseParser(vi.fn());
    expect(() => parser.push("data: " + "x".repeat(NOTIFICATION_STREAM_MAX_BUFFER_CHARS))).toThrow(
      /size limit/i,
    );
  });
});
