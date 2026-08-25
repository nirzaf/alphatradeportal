import { recordCaptureFailure } from "./clientDiagnostics";

export async function captureFeedbackScreenshot(root: HTMLElement): Promise<Blob> {
  const { default: html2canvas } = await import("html2canvas-pro");
  const rect = root.getBoundingClientRect();
  const cropY = Math.max(0, -rect.top);
  const width = Math.max(1, Math.min(root.scrollWidth || root.clientWidth || window.innerWidth, window.innerWidth));
  const height = Math.max(1, Math.min((root.scrollHeight || root.clientHeight || window.innerHeight) - cropY, window.innerHeight));

  const capture = async (replaceExternalImages: boolean): Promise<Blob> => {
    const canvas = await html2canvas(root, {
      allowTaint: false,
      useCORS: true,
      x: 0,
      y: cropY,
      width,
      height,
      scale: 1,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      onclone: (clonedDocument) => {
        clonedDocument.querySelectorAll("[data-feedback-exclude]").forEach((node) => node.remove());
        clonedDocument.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select,[data-feedback-sensitive]").forEach((node) => {
          const mask = clonedDocument.createElement("span");
          mask.textContent = "••••••";
          mask.setAttribute("style", "display:inline-block;background:#d7dbe2;color:#d7dbe2;min-width:120px;min-height:1.2em;border-radius:3px;");
          node.replaceWith(mask);
        });
        if (replaceExternalImages) {
          clonedDocument.querySelectorAll<HTMLImageElement>("img").forEach((image) => {
            try {
              if (new URL(image.currentSrc || image.src, window.location.href).origin !== window.location.origin) {
                const placeholder = clonedDocument.createElement("span");
                placeholder.setAttribute("style", "display:inline-block;background:#e5e7eb;min-width:48px;min-height:48px;");
                image.replaceWith(placeholder);
              }
            } catch {
              image.remove();
            }
          });
        }
      },
    });
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("SCREENSHOT_CAPTURE_FAILED")), "image/webp", 0.84));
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
