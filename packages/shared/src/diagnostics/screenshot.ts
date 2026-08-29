import { recordCaptureFailure } from "./clientDiagnostics";

const CAPTURE_IMAGE_TIMEOUT_MS = 2_000;

function waitForNextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timeout = window.setTimeout(finish, 250);
    if (typeof window.requestAnimationFrame !== "function") {
      window.clearTimeout(timeout);
      finish();
      return;
    }
    window.requestAnimationFrame(() => {
      window.clearTimeout(timeout);
      finish();
    });
  });
}

async function waitForCaptureReadiness(): Promise<void> {
  await waitForNextFrame();
  await waitForNextFrame();
  if (typeof document.fonts?.ready?.then === "function") {
    await Promise.race([
      document.fonts.ready.then(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1_000)),
    ]);
  }
}

function replaceExternalResources(clonedDocument: Document, replaceAllImages = false): void {
  const clonedWindow = clonedDocument.defaultView;
  clonedDocument.querySelectorAll<HTMLImageElement>("img").forEach((image) => {
    try {
      const source = image.currentSrc || image.getAttribute("src") || "";
      if (!source) throw new Error("missing image source");
      const url = new URL(source, window.location.href);
      if (
        !replaceAllImages &&
        (url.origin === window.location.origin ||
          url.protocol === "data:" ||
          url.protocol === "blob:")
      )
        return;
    } catch {
      // An invalid image URL cannot be made safe for canvas rendering.
    }

    const placeholder = clonedDocument.createElement("span");
    const width = image.getAttribute("width") || image.style.width || "48px";
    const height = image.getAttribute("height") || image.style.height || "48px";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.setAttribute(
      "style",
      `display:inline-block;max-width:100%;width:${width};height:${height};min-width:24px;min-height:24px;border-radius:4px;background:#e5e7eb;`,
    );
    image.replaceWith(placeholder);
  });

  clonedDocument.querySelectorAll<HTMLElement>("*").forEach((element) => {
    const backgroundImage = clonedWindow?.getComputedStyle(element).backgroundImage || "";
    if (backgroundImage.includes("url(")) element.style.backgroundImage = "none";
  });
  clonedDocument
    .querySelectorAll("svg image, video, iframe")
    .forEach((element) => element.remove());
}

export async function captureFeedbackScreenshot(root: HTMLElement): Promise<Blob> {
  const { default: html2canvas } = await import("html2canvas-pro");
  await waitForCaptureReadiness();
  const rect = root.getBoundingClientRect();
  const cropY = Math.max(0, -rect.top);
  const width = Math.max(
    1,
    Math.min(root.scrollWidth || root.clientWidth || window.innerWidth, window.innerWidth),
  );
  const height = Math.max(
    1,
    Math.min(
      (root.scrollHeight || root.clientHeight || window.innerHeight) - cropY,
      window.innerHeight,
    ),
  );

  const capture = async (replaceAllImages: boolean): Promise<Blob> => {
    const canvas = await html2canvas(root, {
      allowTaint: false,
      useCORS: true,
      imageTimeout: CAPTURE_IMAGE_TIMEOUT_MS,
      logging: false,
      x: 0,
      y: cropY,
      width,
      height,
      scale: 1,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      onclone: (clonedDocument) => {
        clonedDocument.querySelectorAll("[data-feedback-exclude]").forEach((node) => node.remove());
        clonedDocument
          .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
            "input,textarea,select,[data-feedback-sensitive]",
          )
          .forEach((node) => {
            const mask = clonedDocument.createElement("span");
            mask.textContent = "••••••";
            mask.setAttribute(
              "style",
              "display:inline-block;background:#d7dbe2;color:#d7dbe2;min-width:120px;min-height:1.2em;border-radius:3px;",
            );
            node.replaceWith(mask);
          });
        replaceExternalResources(clonedDocument, replaceAllImages);
      },
    });
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("SCREENSHOT_CAPTURE_FAILED"))),
        "image/webp",
        0.84,
      ),
    );
  };

  try {
    try {
      return await capture(false);
    } catch {
      return await capture(true);
    }
  } catch {
    recordCaptureFailure("SCREENSHOT_CAPTURE_FAILED");
    throw new Error("SCREENSHOT_CAPTURE_FAILED");
  }
}
