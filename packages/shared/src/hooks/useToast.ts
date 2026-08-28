import { useCallback, useEffect, useState } from "react";

export type ToastVariant = "success" | "error";

type ToastState = {
  message: string;
  variant: ToastVariant;
};

export function useToast() {
  const [toastState, setToastState] = useState<ToastState | null>(null);

  useEffect(() => {
    if (!toastState) return;
    const timer = setTimeout(() => setToastState(null), 2700);
    return () => clearTimeout(timer);
  }, [toastState]);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "success") =>
      setToastState({ message, variant }),
    [],
  );

  return {
    toast: toastState?.message ?? "",
    toastVariant: toastState?.variant ?? "success",
    showToast,
  };
}
