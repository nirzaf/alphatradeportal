export * from "./types";
export type { paths, components, operations } from "./api/generated";

export {
  LanguageProvider,
  LanguageSwitcher,
  localizeCategory,
  localizeStatus,
  localizeErrorCode,
  localeForLanguage,
  isTranslationKey,
  formatTimeForLanguage,
  useLanguage,
  type Language,
  type TranslationKey,
} from "./i18n";

export { useToast, type ToastVariant } from "./hooks/useToast";
export { default as QueryProvider, createAppQueryClient } from "./query/QueryProvider";
export { queryKeys } from "./query/keys";
export {
  useCatalogData,
  useCatalogProduct,
  useCatalogProductsByIds,
  type CatalogPageParam,
  type CatalogProductsByIdResult,
  type CatalogReadFilters,
  type CatalogReadOptions,
} from "./hooks/useCatalogData";
export {
  useNotifications,
  useNotificationRealtime,
  type UseNotificationsOptions,
} from "./hooks/useNotifications";
export {
  useAsyncAction,
  type AsyncActionStatus,
  type AsyncActionState,
} from "./hooks/useAsyncAction";

export { NavigationSearch, matchesSection } from "./components/common/NavigationSearch";
export { default as Toast } from "./components/common/Toast";
export { default as BrandLogo } from "./components/common/BrandLogo";
export { default as PortalSupportAccessGate } from "./components/common/PortalSupportAccessGate";
export { default as AuthReadBoundaryScreen } from "./components/common/AuthReadBoundaryScreen";
export { default as SupportSessionBoundary } from "./components/common/SupportSessionBoundary";
export { default as NotificationIntentPrompt } from "./components/common/NotificationIntentPrompt";
export { default as PasswordField } from "./components/common/PasswordField";
export { default as Dialog, useModalFocus } from "./components/common/Dialog";
export {
  default as ResponsiveTable,
  type ResponsiveTableColumn,
} from "./components/common/ResponsiveTable";
export { default as AsyncButton } from "./components/common/AsyncButton";
export { default as AsyncState } from "./components/common/AsyncState";
export { default as ErrorBoundary } from "./components/common/ErrorBoundary";
export {
  default as RecoveryGuidance,
  type RecoveryGuidanceAction,
  type RecoveryGuidanceProps,
  type RecoveryGuidanceStep,
} from "./components/common/RecoveryGuidance";
export * from "./diagnostics";
export { default as Pagination } from "./components/common/Pagination";
export { default as IconButton, type IconButtonProps } from "./components/common/IconButton";
export { default as Tooltip, type TooltipProps } from "./components/common/Tooltip";
export { isAbortError } from "./api/client";
export { cn } from "./utils/cn";
export { resolvePortalUrl, type PortalName } from "./portal-urls";
export { Button, type ButtonProps } from "./components/ui/Button";
export { TextInput, type TextInputProps } from "./components/ui/TextInput";
export { Select, type SelectProps } from "./components/ui/Select";
export {
  StatusBadge,
  Badge,
  type StatusBadgeProps,
  type BadgeProps,
  type StatusVariant,
} from "./components/ui/StatusBadge";
export { FilterChip, type FilterChipProps } from "./components/ui/FilterChip";
export { QuantityStepper, type QuantityStepperProps } from "./components/ui/QuantityStepper";
export { Skeleton, type SkeletonProps } from "./components/ui/Skeleton";
export { EmptyState, type EmptyStateProps } from "./components/ui/EmptyState";
export { default as FeedbackDialog } from "./components/common/FeedbackDialog";
export * from "./data/srilankaLocations";

export { categoryPathLabel } from "./utils/categoryHierarchy";
export { useEffectiveAccess } from "./hooks/useEffectiveAccess";
export { useUpdateBlocker } from "./pwa";
export { default as LogoutNotice } from "./components/common/LogoutNotice";
export { default as AccessState } from "./components/common/AccessState";
export {
  default as AccountSecurityPanel,
  securityErrorKey,
} from "./components/common/AccountSecurityPanel";
export { default as SecurityStepUp } from "./components/common/SecurityStepUp";
export { default as UserSecurityDetails } from "./components/common/UserSecurityDetails";
export { default as UserAccessEditor, permissionLabel } from "./components/common/UserAccessEditor";
export { default as PermissionGate } from "./components/common/PermissionGate";
