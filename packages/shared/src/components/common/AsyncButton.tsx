import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

type AsyncButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  pending?: boolean;
  pendingLabel?: string;
  children: ReactNode;
};

export default function AsyncButton({ pending = false, pendingLabel, children, disabled, className = "", ...props }: AsyncButtonProps) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 min-h-[34px] whitespace-nowrap border-0 bg-brand text-white ${className}${pending ? " cursor-wait" : ""}`.trim()}
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending && <LoaderCircle className="animate-spin" size={16} aria-hidden="true" />}
      <span>{pending && pendingLabel ? pendingLabel : children}</span>
    </button>
  );
}
