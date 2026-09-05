import { AlertCircle, Check } from "lucide-react";

import type { ToastVariant } from "../../hooks/useToast";

export default function Toast({
  message,
  variant = "success",
  aboveMobileNavigation = false,
}: {
  message: string;
  variant?: ToastVariant;
  aboveMobileNavigation?: boolean;
}) {
  const isError = variant === "error";

  return (
    <div
      className={`fixed ${aboveMobileNavigation ? "bottom-[calc(84px+env(safe-area-inset-bottom,0px))] md:bottom-6" : "bottom-6"} right-6 left-6 md:left-auto z-[100] flex items-center justify-center md:justify-start gap-3 rounded-[10px] border px-5 py-3.5 text-xs font-bold shadow-lg animate-[toastSlideUp_220ms_cubic-bezier(0.16,1,0.3,1),toastFadeOut_300ms_ease_2700ms_forwards] ${
        isError ? "border-red-200 bg-red-50 text-red-800" : "border-border bg-white text-ink"
      }`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
    >
      {isError ? (
        <AlertCircle size={16} aria-hidden="true" className="text-red-600" />
      ) : (
        <Check size={16} aria-hidden="true" className="text-success" />
      )}
      {message}
    </div>
  );
}
