import { Check } from "lucide-react";

export default function Toast({ message }: { message: string }) {
  return (
    <div className="toast">
      <Check size={16} /> {message}
    </div>
  );
}
