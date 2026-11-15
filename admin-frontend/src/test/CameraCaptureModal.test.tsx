import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import CameraCaptureModal from "@/components/dashboard/CameraCaptureModal";

function Providers({
  children,
  language = "en",
}: {
  children: ReactNode;
  language?: "en" | "ta" | "si";
}) {
  return (
    <LanguageProvider fixedLanguage={language}>
      <QueryProvider>{children}</QueryProvider>
    </LanguageProvider>
  );
}

const originalMediaDevices = navigator.mediaDevices;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: originalMediaDevices,
  });
  vi.restoreAllMocks();
});

describe("CameraCaptureModal", () => {
  it("shows a recoverable upload action when camera access fails", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi
          .fn()
          .mockRejectedValue(
            Object.assign(new Error("private device detail"), { name: "NotAllowedError" }),
          ),
      },
    });

    const file = new File(["image"], "fallback.jpg", { type: "image/jpeg" });
    const { container } = render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Camera permission is denied or blocked for this site.");
    expect(alert.textContent).not.toContain("private device detail");
    expect(screen.getByRole("button", { name: "Upload Files" })).toBeTruthy();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input!, { target: { files: [file] } });

    expect(onCapture).toHaveBeenCalledWith(file);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ["NotFoundError", "No compatible camera was found."],
    ["NotReadableError", "The camera is already in use or could not start."],
    ["UnknownError", "The camera could not start."],
  ])("shows safe, actionable guidance for %s", async (name, message) => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error("private device detail"), { name })),
      },
    });

    render(
      <Providers>
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(message);
    expect(alert.textContent).not.toContain("private device detail");
    expect(screen.getByRole("button", { name: "Upload Files" })).toBeTruthy();
  });

  it("offers upload when the browser does not expose camera capture", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: undefined,
    });

    render(
      <Providers>
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Camera capture is not available in this browser or page.",
    );
    expect(screen.getByRole("button", { name: "Upload Files" })).toBeTruthy();
  });

  it("reports a capture failure and releases the camera stream", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockResolvedValue(stream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(null),
    );

    render(
      <Providers>
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Capture Photo" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The photo could not be captured.");
    expect(screen.getByRole("button", { name: "Upload Files" })).toBeTruthy();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("reports a capture failure when the browser cannot provide a canvas context", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockResolvedValue(stream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    render(
      <Providers>
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Capture Photo" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The photo could not be captured.",
    );
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("previews and accepts a captured photo", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    const createObjectURL = vi.fn(() => "blob:camera-preview");
    const revokeObjectURL = vi.fn();
    const mockURL = Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL });
    vi.stubGlobal("URL", mockURL);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockResolvedValue(stream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(new Blob(["image"], { type: "image/jpeg" })),
    );

    render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Capture Photo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use Photo" }));

    const captured = onCapture.mock.calls[0][0];
    expect(captured).toBeInstanceOf(File);
    expect(captured.name).toMatch(/^camera-\d+\.jpg$/);
    expect(onClose).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:camera-preview");
  });

  it("does not mislabel blocked video playback as denied camera permission", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockResolvedValue(stream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(
      Object.assign(new Error("private playback detail"), { name: "NotAllowedError" }),
    );

    render(
      <Providers>
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The camera could not start.");
    expect(alert.textContent).not.toContain("permission is denied");
    expect(alert.textContent).not.toContain("private playback detail");
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("ignores a delayed capture after closing and stops the camera without an error alert", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    let finishCapture!: BlobCallback;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockResolvedValue(stream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      finishCapture = callback;
    });

    render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Capture Photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Camera" }));
    finishCapture(new Blob(["image"], { type: "image/jpeg" }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onCapture).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("localizes camera permission guidance for Admin", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi
          .fn()
          .mockRejectedValue(
            Object.assign(new Error("private device detail"), { name: "NotAllowedError" }),
          ),
      },
    });

    render(
      <Providers language="ta">
        <CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />
      </Providers>,
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "இந்த தளத்தில் கேமரா அனுமதி மறுக்கப்பட்டுள்ளது அல்லது தடுக்கப்பட்டுள்ளது.",
    );
  });

  it("keeps the loading state accessible and exposes keyboard camera fallback controls", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    let resolveStream!: (value: MediaStream) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveStream = resolve;
        }),
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi
          .fn()
          .mockResolvedValue([{ kind: "videoinput" }, { kind: "videoinput" }]),
        getUserMedia,
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    const { container } = render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );

    expect(screen.getByRole("status").textContent).toContain("Loading");
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    const inputClick = vi.spyOn(input!, "click");
    fireEvent.click(screen.getByRole("button", { name: "Upload Files" }));
    expect(inputClick).toHaveBeenCalledOnce();

    resolveStream(stream);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("button", { name: "Switch Camera" })).toBeTruthy();
  });
});
