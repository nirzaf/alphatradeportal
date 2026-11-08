import { localizeErrorCode, translate, type Language, type TranslationKey } from "../i18n";
import { RequestError } from "./request-error";

type SharedPresentationContext = {
  language: Language;
  fallback: TranslationKey;
  validationFallback?: TranslationKey;
  fieldMappings?: Readonly<Record<string, TranslationKey>>;
};

export type ErrorPresentationContext =
  | (SharedPresentationContext & { operation: "read" })
  | (SharedPresentationContext & {
      operation: "write";
      outcome: "rejected" | "unknown";
      unknownOutcomeFallback: TranslationKey;
    });

export type ErrorPresentation = { message: string; requestId: string | null };

export function resolveErrorPresentation(
  cause: unknown,
  context: ErrorPresentationContext,
): ErrorPresentation {
  const error = cause instanceof RequestError ? cause : null;
  const requestId = error?.requestId ?? null;
  const values = { requestId: requestId || "—" };
  const translateKey = (key: TranslationKey) => translate(context.language, key, values);

  if (context.operation === "write" && context.outcome === "unknown") {
    return { message: translateKey(context.unknownOutcomeFallback), requestId };
  }

  const fieldKey = error?.fieldErrors
    .map(({ field }) => context.fieldMappings?.[field])
    .find((key): key is TranslationKey => key !== undefined);
  if (fieldKey) return { message: translateKey(fieldKey), requestId };

  const localizedCode = error && localizeErrorCode(context.language, error.code, requestId);
  if (localizedCode) return { message: localizedCode, requestId };

  if (error?.status === 422 && context.validationFallback) {
    return { message: translateKey(context.validationFallback), requestId };
  }

  return { message: translateKey(context.fallback), requestId };
}
