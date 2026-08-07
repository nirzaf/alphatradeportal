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
      className={`${className} asyncButton${pending ? " isPending" : ""}`.trim()}
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending && <LoaderCircle className="asyncSpinner" size={16} aria-hidden="true" />}
      <span>{pending && pendingLabel ? pendingLabel : children}</span>
    </button>
  );
}
