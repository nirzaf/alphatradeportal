import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "../../utils/cn";

type AsyncButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  pending?: boolean;
  pendingLabel?: string;
  children: ReactNode;
};

export default function AsyncButton({
  pending = false,
  pendingLabel,
  children,
  disabled,
  className = "",
  ...props
}: AsyncButtonProps) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-xl text-sm font-bold transition-[background-color,border-color,color,opacity,box-shadow,transform] select-none border-0 bg-brand-btn text-white hover:bg-brand-btn-hover active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed disabled:transform-none cursor-pointer",
        pending && "cursor-wait",
        className,
      )}
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending ? (
        <>
          <LoaderCircle className="animate-spin shrink-0" size={16} aria-hidden="true" />
          <span>{pendingLabel || children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}
