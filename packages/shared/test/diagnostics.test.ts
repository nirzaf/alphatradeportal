import { describe, expect, it } from "vitest";
import { redactDiagnosticText, safeDiagnosticPath } from "../src/diagnostics/redaction";
import {
  getFeedbackDiagnosticsSnapshot,
  installClientDiagnostics,
  recordClientError,
  resetClientDiagnosticsForTests,
} from "../src/diagnostics/clientDiagnostics";

describe("client diagnostics privacy boundaries", () => {
  it("redacts credential, contact, and URL query values while preserving error context", () => {
    const text = redactDiagnosticText(
      "TypeError at https://app.example.test/catalog?token=secret-value:12:4 bearer eyJaaaaaaaaaaa.bbbbbbbbbbb.ccccccccccc buyer@example.test",
    );
    expect(text).not.toContain("secret-value");
    expect(text).not.toContain("eyJaaaaaaaaaaa");
    expect(text).not.toContain("buyer@example.test");
    expect(text).toContain("TypeError");
    expect(text).toContain("/catalog");
  });

  it("keeps real error stacks and does not persist the ring buffer in browser storage", () => {
    resetClientDiagnosticsForTests();
    recordClientError({
      kind: "react_error",
      level: "error",
      message: "render failed",
      stack: "Error: render failed\n at App (App.tsx:4:2)",
    });
    const snapshot = getFeedbackDiagnosticsSnapshot("/catalog");
    expect(snapshot.events[0]?.stack).toContain("App.tsx:4:2");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("captures window errors and unhandled rejections, then removes its listeners", () => {
    resetClientDiagnosticsForTests();
    const dispose = installClientDiagnostics({
      portal: "buyer",
      releaseSha: "release-1",
      appVersion: "1.0.0",
      language: "en",
    });
    const errorEvent = new ErrorEvent("error", { message: "window failure" });
    Object.defineProperty(errorEvent, "error", { value: new Error("window failure") });
    window.dispatchEvent(errorEvent);
    const rejection = new Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", { value: new Error("promise failure") });
    window.dispatchEvent(rejection);

    const snapshot = getFeedbackDiagnosticsSnapshot(
      "https://external.example.test/private",
      "not_available",
    );
    expect(snapshot.client.releaseSha).toBe("release-1");
    expect(snapshot.pagePath).toBe("/");
    expect(snapshot.capture.screenshotStatus).toBe("not_available");
    expect(snapshot.events.map((event) => event.kind)).toEqual([
      "window_error",
      "unhandled_rejection",
    ]);
    const secondInstall = installClientDiagnostics({ portal: "buyer" });
    dispose();
    secondInstall();
    resetClientDiagnosticsForTests();
  });

  it("redacts malformed URLs and keeps unsafe diagnostic paths local", () => {
    expect(redactDiagnosticText("https://[invalid")).toContain("[REDACTED_URL]");
    expect(safeDiagnosticPath("%%%" as string)).toBe("/%%%");
  });
});
