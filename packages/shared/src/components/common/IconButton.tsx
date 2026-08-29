import { LoaderCircle } from "lucide-react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import Tooltip from "./Tooltip";
import { cn } from "../../utils/cn";

type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "children" | "aria-label"> & {
  label: string;
  icon: ReactNode;
  tooltip?: string;
  pending?: boolean;
  pendingLabel?: string;
  variant?: "default" | "danger" | "success";
};

const variantStyles = {
  default:
    "text-slate-500 hover:text-brand hover:bg-brand-soft hover:border-red-200 border-transparent",
  danger: "text-brand-dark hover:bg-brand-soft hover:border-red-200 border-transparent",
  success: "text-success hover:bg-success-soft hover:border-emerald-200 border-transparent",
};

function IconButton({
  label,
  icon,
  tooltip = label,
  pending = false,
  pendingLabel,
  variant = "default",
  className = "",
  disabled,
  ref,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      {...props}
      ref={ref}
      type={props.type ?? "button"}
      className={cn(
        "size-11 shrink-0 p-0 border rounded-xl bg-transparent inline-grid place-items-center touch-manipulation cursor-pointer select-none transition-[background-color,border-color,color,opacity,box-shadow,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none",
        variantStyles[variant],
        className,
      )}
      aria-label={label}
      aria-busy={pending}
      title={undefined}
      disabled={disabled || pending}
    >
      {pending ? (
        <LoaderCircle className="size-4.5 animate-spin" aria-hidden="true" />
      ) : (
        <span aria-hidden="true">{icon}</span>
      )}
      {pendingLabel && pending && <span className="sr-only">{pendingLabel}</span>}
    </button>
  );

  return (
    <Tooltip label={tooltip} disabled={Boolean(disabled || pending)}>
      {button}
    </Tooltip>
  );
}

IconButton.displayName = "IconButton";

export default IconButton;

export type { IconButtonProps };
