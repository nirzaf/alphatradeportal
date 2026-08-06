import { Check } from "lucide-react";

export default function Toast({ message }: { message: string }) {
  return (
    <div className="toast" role="status" aria-live="polite">
      <Check size={16} aria-hidden="true" /> {message}
    </div>
  );
}
