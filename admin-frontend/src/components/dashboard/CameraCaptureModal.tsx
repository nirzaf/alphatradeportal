import { useEffect, useRef, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { Camera, CameraOff, Check, RefreshCw, RotateCcw, X } from "lucide-react";

type Props = {
  onCapture: (file: File) => void;
  onClose: () => void;
};

export default function CameraCaptureModal({ onCapture, onClose }: Props) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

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
          const videoInputs = devices.filter(d => d.kind === "videoinput");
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

      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("getUserMedia not supported");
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
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setLoading(false);
        setError(t("cameraPermissionDenied"));
      }
    }

    if (!capturedBlobUrl) {
      void startCamera();
    }

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode, capturedBlobUrl, t]);

  function takeSnapshot() {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const filename = `camera-${Date.now()}.jpg`;
      const file = new File([blob], filename, { type: "image/jpeg" });
      const url = URL.createObjectURL(blob);
      setCapturedFile(file);
      setCapturedBlobUrl(url);

      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    }, "image/jpeg", 0.92);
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
    setFacingMode(current => current === "environment" ? "user" : "environment");
  }

  return (
    <Dialog
      className="cameraCaptureModal"
      title={t("takePhoto")}
      kicker={t("camera")}
      closeLabel={t("closeCamera")}
      onClose={() => {
        if (capturedBlobUrl) URL.revokeObjectURL(capturedBlobUrl);
        onClose();
      }}
    >
      <div className="cameraModalBody">
        <canvas ref={canvasRef} style={{ display: "none" }} />

        {error ? (
          <div className="cameraErrorState" role="alert">
            <CameraOff size={48} className="cameraErrorIcon" aria-hidden="true" />
            <p>{error}</p>
            <label className="primaryButton cameraFallbackUploadButton">
              <Camera size={16} aria-hidden="true" /> {t("takePhoto")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                capture="environment"
                onChange={handleFallbackUpload}
                style={{ display: "none" }}
              />
            </label>
          </div>
        ) : capturedBlobUrl ? (
          <div className="cameraPreviewState">
            <div className="cameraFreezeFrame">
              <img src={capturedBlobUrl} alt={t("takePhoto")} />
            </div>
            <div className="cameraPreviewActions">
              <button type="button" className="secondaryAction" onClick={handleRetake}>
                <RotateCcw size={16} aria-hidden="true" /> {t("retakePhoto")}
              </button>
              <button type="button" className="primaryButton" onClick={handleAccept}>
                <Check size={16} aria-hidden="true" /> {t("usePhoto")}
              </button>
            </div>
          </div>
        ) : (
          <div className="cameraLiveState">
            <div className="cameraViewfinder">
              <video ref={videoRef} playsInline autoPlay muted className="cameraVideoFeed" />
              {loading && <div className="cameraLoadingOverlay">{t("loading")}…</div>}
              <div className="cameraGuideOverlay" aria-hidden="true">
                <div className="cameraGuideCorners" />
              </div>
            </div>

            <p className="cameraGuideNotice">{t("cameraCaptureNotice")}</p>

            <div className="cameraControlsRow">
              {hasMultipleCameras && (
                <button
                  type="button"
                  className="cameraFlipButton"
                  onClick={toggleCamera}
                  title={t("switchCamera")}
                  aria-label={t("switchCamera")}
                >
                  <RefreshCw size={20} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className="cameraShutterButton"
                onClick={takeSnapshot}
                disabled={loading}
                aria-label={t("capturePhoto")}
              >
                <span className="shutterRing" />
                <span className="shutterCore" />
              </button>

              <label className="cameraFallbackFileBtn" title={t("uploadFiles")}>
                <Camera size={18} aria-hidden="true" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  capture="environment"
                  onChange={handleFallbackUpload}
                  style={{ display: "none" }}
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
