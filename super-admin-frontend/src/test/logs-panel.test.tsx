import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import LogsPanel from "@/components/LogsPanel";
import * as api from "@/api/superAdmin";
import * as hooks from "@/hooks/useSuperAdminData";

const queryState = vi.hoisted(() => ({
  sources: null as unknown,
  logs: null as unknown,
  trace: null as unknown,
}));

vi.mock("@/hooks/useSuperAdminData", () => ({
  useSuperAdminLogSources: vi.fn(() => queryState.sources),
  useSuperAdminLogs: vi.fn(() => queryState.logs),
  useSuperAdminLogTrace: vi.fn(() => queryState.trace),
}));

vi.mock("@/api/superAdmin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/superAdmin")>();
  return { ...actual, exportLogs: vi.fn() };
});

const entry = {
  ts: "1780000000000000000",
  service: "backend",
  level: "error",
  message: "authorization: [REDACTED]",
  labels: { correlation_id: "trace-123", authorization: "[REDACTED]" },
};
const page = (results: (typeof entry)[], cursor: string | null = null) => ({
  results,
  cursor,
});
let sourceRefetch: ReturnType<typeof vi.fn>;
let logsRefetch: ReturnType<typeof vi.fn>;
let traceRefetch: ReturnType<typeof vi.fn>;

function renderPanel(search = "?section=logs") {
  window.history.replaceState(null, "", `/${search}`);
  return render(
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <LogsPanel />
      </LanguageProvider>
    </BrowserRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sourceRefetch = vi.fn().mockResolvedValue({ data: { sources: ["backend"] }, error: null });
  logsRefetch = vi.fn().mockResolvedValue({ data: page([]), error: null });
  traceRefetch = vi.fn().mockResolvedValue({ data: undefined, error: null });
  queryState.sources = {
    data: { sources: ["backend"] },
    error: null,
    isFetching: false,
    refetch: sourceRefetch,
  };
  queryState.logs = {
    data: undefined,
    error: null,
    isFetching: false,
    refetch: logsRefetch,
  };
  queryState.trace = {
    data: undefined,
    error: null,
    isFetching: false,
    refetch: traceRefetch,
  };
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("LogsPanel safe read feedback", () => {
  it("shows no matching events only after an empty successful read", async () => {
    renderPanel();

    expect(await screen.findByText("No logs match these filters.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [
      "INVALID_LOG_WINDOW",
      "The time range is invalid. Set the start before the end and narrow the range.",
    ],
    [
      "TIME_WINDOW_TOO_WIDE",
      "The time range is invalid. Set the start before the end and narrow the range.",
    ],
    ["INVALID_LOG_SERVICE", "The service or level filter is invalid. Choose an available option."],
    ["LOG_SERVICE_UNAVAILABLE", "The log service is temporarily unavailable. Retry this read."],
  ])("maps %s to safe read guidance", async (code, message) => {
    logsRefetch.mockResolvedValueOnce({
      data: undefined,
      error: new RequestError("Raw Loki query and credentials", 422, code, null, "logs-ref-123"),
    });

    renderPanel();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(message);
    expect(alert.textContent).toContain("Reference: logs-ref-123");
    expect(alert.textContent).not.toContain("Raw Loki query and credentials");
    expect(screen.queryByText("No logs match these filters.")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry read" })).toBeTruthy();
  });

  it("maps field validation to search and time controls without exposing details", async () => {
    logsRefetch.mockResolvedValueOnce({
      data: undefined,
      error: new RequestError("Internal validation", 422, null, {
        errors: [{ field: "q", message: "secret query detail" }],
      }),
    });

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The log search is invalid. Shorten or clear the search text.",
    );
    expect(screen.queryByText("secret query detail")).toBeNull();
  });

  it("preserves authorized redacted events when the source read is unavailable", async () => {
    queryState.sources = {
      data: undefined,
      error: new RequestError(
        "Raw source endpoint detail",
        503,
        "LOG_SERVICE_TIMEOUT",
        null,
        "src-ref-1",
      ),
      isFetching: false,
      refetch: sourceRefetch,
    };
    logsRefetch.mockResolvedValueOnce({ data: page([entry]), error: null });

    renderPanel();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The log service is temporarily unavailable.");
    expect(alert.textContent).toContain("Reference: src-ref-1");
    expect(screen.getByText("authorization: [REDACTED]")).toBeTruthy();
    expect(screen.queryByText("Raw source endpoint detail")).toBeNull();
  });

  it("keeps an authorized log read visible when only source discovery is forbidden", async () => {
    queryState.sources = {
      data: undefined,
      error: new RequestError("Forbidden source detail", 403, "INSUFFICIENT_PERMISSION"),
      isFetching: false,
      refetch: sourceRefetch,
    };
    logsRefetch.mockResolvedValueOnce({ data: page([entry]), error: null });

    renderPanel();

    expect(await screen.findByText("authorization: [REDACTED]")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "You do not have access to this section.",
    );
  });

  it("removes cached events after access is denied", async () => {
    logsRefetch.mockResolvedValueOnce({ data: page([entry]), error: null }).mockResolvedValueOnce({
      data: undefined,
      error: new RequestError("Forbidden backend detail", 403, "INSUFFICIENT_PERMISSION"),
    });
    renderPanel("?section=logs&logLive=false");

    expect(await screen.findByText("authorization: [REDACTED]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You do not have access to this section.");
    expect(screen.queryByText("authorization: [REDACTED]")).toBeNull();
    expect(screen.queryByText("Forbidden backend detail")).toBeNull();
  });

  it("reports invalid trace IDs and provides a read-only retry", async () => {
    queryState.trace = {
      data: undefined,
      error: new RequestError(
        "Raw trace query",
        422,
        "INVALID_CORRELATION_ID",
        null,
        "trace-ref-2",
      ),
      isFetching: false,
      refetch: traceRefetch,
    };

    renderPanel("?section=logs&logTrace=invalid");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("That correlation ID is invalid.");
    expect(alert.textContent).toContain("Reference: trace-ref-2");
    expect(alert.textContent).not.toContain("Raw trace query");
    fireEvent.click(screen.getByRole("button", { name: "Retry read" }));
    await waitFor(() => expect(traceRefetch).toHaveBeenCalledTimes(1));
  });

  it("shows a real empty trace as no events rather than a lookup failure", async () => {
    queryState.trace = {
      data: { correlation_id: "trace-123", count: 0, duration_ms: 0, events: [] },
      error: null,
      isFetching: false,
      refetch: traceRefetch,
    };

    renderPanel("?section=logs&logTrace=trace-123");

    expect(await screen.findByText("No events were found for this correlation ID.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps cursor-based live reads and coalesces repeated refresh failures", async () => {
    vi.useFakeTimers();
    logsRefetch
      .mockResolvedValueOnce({ data: page([entry], "1780000000000000000"), error: null })
      .mockResolvedValue({
        data: undefined,
        error: new RequestError("Raw Loki failure", 503, "LOG_QUERY_FAILED", null, "live-ref-1"),
      });

    renderPanel();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("authorization: [REDACTED]")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    const firstAlert = screen.getByRole("alert");
    expect(firstAlert.textContent).toContain("The log service is temporarily unavailable.");
    expect(screen.getByText("authorization: [REDACTED]")).toBeTruthy();
    expect(vi.mocked(hooks.useSuperAdminLogs)).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "1780000000000000000" }),
      false,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByRole("alert")).toBe(firstAlert);
    expect(screen.queryByText("No logs match these filters.")).toBeNull();
  });

  it("redacts export failures instead of rendering raw exception messages", async () => {
    vi.mocked(api.exportLogs).mockRejectedValueOnce(new Error("secret export transport data"));
    renderPanel("?section=logs&logLive=false");

    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Unable to export system logs.");
    expect(alert.textContent).not.toContain("secret export transport data");
  });
});
