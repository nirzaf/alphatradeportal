import { useEffect, useRef, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { Camera, CameraOff, Check, RefreshCw, RotateCcw } from "lucide-react";

type Props = {
  onCapture: (file: File) => void;
  onClose: () => void;
};

type CameraErrorKey =
  "cameraPermissionDenied" | "cameraNotFound" | "cameraInUse" | "cameraStartFailed";

function cameraErrorKey(error: unknown): CameraErrorKey {
  const name =
    error !== null && typeof error === "object" && "name" in error && typeof error.name === "string"
      ? error.name
      : "";

  if (name === "NotAllowedError" || name === "SecurityError") return "cameraPermissionDenied";
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "OverconstrainedError"
  )
    return "cameraNotFound";
  if (name === "NotReadableError" || name === "TrackStartError") return "cameraInUse";
  return "cameraStartFailed";
}

function stopCamera(streamRef: { current: MediaStream | null }) {
  streamRef.current?.getTracks().forEach((track) => track.stop());
  streamRef.current = null;
}

export default function CameraCaptureModal({ onCapture, onClose }: Props) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const captureGenerationRef = useRef(0);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [capturedBlobUrl, setCapturedBlobUrl] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkDevices() {
      try {
        if (navigator.mediaDevices?.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === "videoinput");
          if (active) setHasMultipleCameras(videoInputs.length > 1);
        }
      } catch {
        // ignore
      }
    }
    void checkDevices();

    async function startCamera() {
      setLoading(true);
      setError(null);

      stopCamera(streamRef);

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setLoading(false);
          setError(t("cameraUnavailable"));
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {
            if (!active) return;
            stopCamera(streamRef);
            setLoading(false);
            setError(t("cameraStartFailed"));
            return;
          }
        }
        setLoading(false);
      } catch (err) {
        if (!active) return;
        stopCamera(streamRef);
        setLoading(false);
        setError(t(cameraErrorKey(err)));
      }
    }

    if (!capturedBlobUrl) {
      void startCamera();
    }

    return () => {
      active = false;
      captureGenerationRef.current += 1;
      stopCamera(streamRef);
    };
  }, [facingMode, capturedBlobUrl, t]);

  function reportCaptureFailure() {
    stopCamera(streamRef);
    setError(t("cameraCaptureFailed"));
  }

  function takeSnapshot() {
    if (!videoRef.current || !canvasRef.current) {
      reportCaptureFailure();
      return;
    }
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const captureGeneration = ++captureGenerationRef.current;

    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reportCaptureFailure();
        return;
      }
      ctx.drawImage(video, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (captureGenerationRef.current !== captureGeneration) return;
          if (!blob) {
            reportCaptureFailure();
            return;
          }
          try {
            const filename = `camera-${Date.now()}.jpg`;
            const file = new File([blob], filename, { type: "image/jpeg" });
            const url = URL.createObjectURL(blob);
            setCapturedFile(file);
            setCapturedBlobUrl(url);
            stopCamera(streamRef);
          } catch {
            reportCaptureFailure();
          }
        },
        "image/jpeg",
        0.92,
      );
    } catch {
      reportCaptureFailure();
    }
  }

  function handleRetake() {
    if (capturedBlobUrl) {
      URL.revokeObjectURL(capturedBlobUrl);
    }
    setCapturedBlobUrl(null);
    setCapturedFile(null);
  }

  function handleAccept() {
    if (capturedFile) {
      onCapture(capturedFile);
      if (capturedBlobUrl) {
        URL.revokeObjectURL(capturedBlobUrl);
      }
      onClose();
    }
  }

  function handleFallbackUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (files && files[0]) {
      onCapture(files[0]);
      onClose();
    }
  }

  function toggleCamera() {
    setFacingMode((current) => (current === "environment" ? "user" : "environment"));
  }

  return (
    <Dialog
      title={t("takePhoto")}
      kicker={t("camera")}
      closeLabel={t("closeCamera")}
      onClose={() => {
        captureGenerationRef.current += 1;
        stopCamera(streamRef);
        if (capturedBlobUrl) URL.revokeObjectURL(capturedBlobUrl);
        onClose();
      }}
    >
      <div className="space-y-4">
        <canvas ref={canvasRef} className="hidden" />

        {error ? (
          <div className="py-8 text-center space-y-4" role="alert">
            <CameraOff size={48} className="mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-xs text-slate-600 font-medium max-w-xs mx-auto">{error}</p>
            <button
              type="button"
              className="inline-flex items-center gap-2 min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              onClick={() => fallbackInputRef.current?.click()}
            >
              <Camera size={16} aria-hidden="true" /> {t("uploadFiles")}
            </button>
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              capture="environment"
              onChange={handleFallbackUpload}
              className="sr-only"
              tabIndex={-1}
            />
          </div>
        ) : capturedBlobUrl ? (
          <div className="space-y-4">
            <div className="relative aspect-4/3 rounded-2xl overflow-hidden bg-black border border-slate-200 shadow-inner flex items-center justify-center">
              <img
                src={capturedBlobUrl}
                alt={t("takePhoto")}
                className="size-full object-contain"
                width={720}
                height={540}
              />
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={handleRetake}
              >
                <RotateCcw size={15} aria-hidden="true" /> {t("retakePhoto")}
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={handleAccept}
              >
                <Check size={15} aria-hidden="true" /> {t("usePhoto")}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative aspect-4/3 rounded-2xl overflow-hidden bg-black border border-slate-200 shadow-inner flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                aria-label={t("camera")}
                className="size-full object-cover"
              />
              {loading && (
                <div
                  className="absolute inset-0 flex items-center justify-center bg-black/60 text-white text-xs font-semibold"
                  role="status"
                  aria-live="polite"
                >
                  {t("loading")}
                </div>
              )}
              <div
                className="absolute inset-6 border-2 border-white/40 border-dashed rounded-xl pointer-events-none"
                aria-hidden="true"
              />
            </div>

            <p className="text-center text-[11px] text-slate-500">{t("cameraCaptureNotice")}</p>

            <div className="flex items-center justify-center gap-6 pt-2">
              {hasMultipleCameras && (
                <button
                  type="button"
                  className="size-11 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={toggleCamera}
                  title={t("switchCamera")}
                  aria-label={t("switchCamera")}
                >
                  <RefreshCw size={18} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className="size-16 rounded-full border-4 border-brand p-1 bg-white hover:bg-slate-50 grid place-items-center cursor-pointer transition-transform active:scale-95 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={takeSnapshot}
                disabled={loading}
                aria-label={t("capturePhoto")}
              >
                <span className="size-full rounded-full bg-brand block" />
              </button>

              <button
                type="button"
                className="size-11 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                title={t("uploadFiles")}
                aria-label={t("uploadFiles")}
                onClick={() => fallbackInputRef.current?.click()}
              >
                <Camera size={18} aria-hidden="true" />
              </button>
              <input
                ref={fallbackInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                capture="environment"
                onChange={handleFallbackUpload}
                className="sr-only"
                tabIndex={-1}
              />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
