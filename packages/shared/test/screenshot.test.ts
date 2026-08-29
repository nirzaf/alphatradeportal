import { beforeEach, describe, expect, it, vi } from "vitest";

const html2canvasMock = vi.hoisted(() => vi.fn());
vi.mock("html2canvas-pro", () => ({ default: html2canvasMock }));

import { captureFeedbackScreenshot } from "../src/diagnostics/screenshot";
import {
  getFeedbackDiagnosticsSnapshot,
  resetClientDiagnosticsForTests,
} from "../src/diagnostics/clientDiagnostics";

function makeRoot(): HTMLElement {
  const root = document.createElement("main");
  Object.defineProperty(root, "scrollWidth", { value: 900 });
  Object.defineProperty(root, "scrollHeight", { value: 700 });
  Object.defineProperty(root, "clientWidth", { value: 900 });
  Object.defineProperty(root, "clientHeight", { value: 700 });
  root.getBoundingClientRect = () => ({
    top: -20,
    left: 0,
    right: 900,
    bottom: 680,
    width: 900,
    height: 700,
    x: 0,
    y: -20,
    toJSON: () => ({}),
  });
  return root;
}

function makeCanvas(blob: Blob | null = new Blob(["webp"], { type: "image/webp" })) {
  return { toBlob: (callback: (value: Blob | null) => void) => callback(blob) };
}

function cloneForCapture(
  options: { onclone?: (document: Document) => void },
  includeImages = false,
): void {
  const cloned = document.implementation.createHTMLDocument();
  const excluded = cloned.createElement("div");
  excluded.setAttribute("data-feedback-exclude", "true");
  const sensitive = cloned.createElement("input");
  sensitive.value = "private@example.test";
  cloned.body.append(excluded, sensitive);
  if (includeImages) {
    const external = cloned.createElement("img");
    external.src = "https://cdn.example.test/product.png";
    const malformed = cloned.createElement("img");
    Object.defineProperty(malformed, "currentSrc", {
      configurable: true,
      get: () => {
        throw new Error("malformed image");
      },
    });
    cloned.body.append(external, malformed);
  }
  options.onclone?.(cloned);
  expect(cloned.querySelector("[data-feedback-exclude]")).toBeNull();
  expect(cloned.querySelector("input")).toBeNull();
  if (includeImages) expect(cloned.querySelectorAll("img")).toHaveLength(0);
}

describe("feedback screenshot capture", () => {
  beforeEach(() => {
    html2canvasMock.mockReset();
    resetClientDiagnosticsForTests();
  });

  it("captures the visible viewport and masks excluded or sensitive content", async () => {
    html2canvasMock.mockImplementation(
      async (_root: HTMLElement, options: { onclone?: (document: Document) => void }) => {
        cloneForCapture(options);
        return makeCanvas();
      },
    );

    const result = await captureFeedbackScreenshot(makeRoot());
    expect(result).toBeInstanceOf(Blob);
    expect(result.type).toBe("image/webp");
    expect(html2canvasMock).toHaveBeenCalledOnce();
    expect(html2canvasMock.mock.calls[0][1]).toMatchObject({
      x: 0,
      y: 20,
      width: 900,
      height: 680,
      scale: 1,
      allowTaint: false,
      useCORS: true,
    });
  });

  it("retries with external images replaced and reports stable capture failures", async () => {
    html2canvasMock
      .mockRejectedValueOnce(new Error("cross-origin image"))
      .mockImplementationOnce(
        async (_root: HTMLElement, options: { onclone?: (document: Document) => void }) => {
          cloneForCapture(options, true);
          return makeCanvas();
        },
      );
    await expect(captureFeedbackScreenshot(makeRoot())).resolves.toBeInstanceOf(Blob);
    expect(html2canvasMock).toHaveBeenCalledTimes(2);

    html2canvasMock.mockRejectedValue(new Error("capture unavailable"));
    await expect(captureFeedbackScreenshot(makeRoot())).rejects.toThrow(
      "SCREENSHOT_CAPTURE_FAILED",
    );
    expect(getFeedbackDiagnosticsSnapshot("/catalog", "not_available").events.at(-1)?.message).toBe(
      "SCREENSHOT_CAPTURE_FAILED",
    );
  });
});
