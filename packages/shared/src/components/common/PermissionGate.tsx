import type { ReactNode } from "react";
import { useEffectiveAccess } from "../../hooks/useEffectiveAccess";
export default function PermissionGate({
  permission,
  anyOf,
  allOf,
  children,
}: {
  permission?: string;
  anyOf?: string[];
  allOf?: string[];
  children: ReactNode;
}) {
  const access = useEffectiveAccess();
  const allowed = permission
    ? access.can(permission)
    : allOf
      ? access.canAll(...allOf)
      : Boolean(anyOf?.some(access.can));
  return allowed ? children : null;
}
