import { Check } from "lucide-react";

export default function Toast({ message }: { message: string }) {
  return (
    <div className="fixed bottom-6 right-6 left-6 md:left-auto z-[100] flex items-center justify-center md:justify-start gap-3 rounded-[10px] border border-border bg-white px-5 py-3.5 text-xs font-bold text-ink shadow-lg animate-[toastSlideUp_220ms_cubic-bezier(0.16,1,0.3,1),toastFadeOut_300ms_ease_2700ms_forwards]" role="status" aria-live="polite">
      <Check size={16} aria-hidden="true" className="text-success" /> {message}
    </div>
  );
}
