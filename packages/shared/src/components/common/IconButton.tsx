import { LoaderCircle } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import Tooltip from "./Tooltip";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
  label: string;
  icon: ReactNode;
  tooltip?: string;
  pending?: boolean;
  pendingLabel?: string;
  variant?: "default" | "danger" | "success";
};

const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  label,
  icon,
  tooltip = label,
  pending = false,
  pendingLabel,
  variant = "default",
  className = "",
  disabled,
  ...props
}: IconButtonProps, ref) {
  const button = (
    <button
      {...props}
      ref={ref}
      type={props.type ?? "button"}
      className={`iconButtonControl iconButtonControl-${variant}${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-busy={pending}
      title={undefined}
      disabled={disabled || pending}
    >
      {pending ? <LoaderCircle className="asyncSpinner" size={18} aria-hidden="true" /> : <span aria-hidden="true">{icon}</span>}
      {pendingLabel && pending && <span className="srOnly">{pendingLabel}</span>}
    </button>
  );

  return <Tooltip label={tooltip} disabled={Boolean(disabled || pending)}>{button}</Tooltip>;
});

export default IconButton;

export type { IconButtonProps };
