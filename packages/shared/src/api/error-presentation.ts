import { errorCodeTranslationKey, translate, type Language, type TranslationKey } from "../i18n";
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

export type ErrorTranslation = {
  key: TranslationKey;
  values: Record<string, string | number>;
};

export type ErrorPresentation = {
  message: string;
  requestId: string | null;
  translation: ErrorTranslation;
};

export function resolveErrorPresentation(
  cause: unknown,
  context: ErrorPresentationContext,
): ErrorPresentation {
  const error = cause instanceof RequestError ? cause : null;
  const requestId = error?.requestId ?? null;
  const values = { requestId: requestId || "—" };
  const translateKey = (key: TranslationKey) => translate(context.language, key, values);
  const present = (key: TranslationKey): ErrorPresentation => ({
    message: translateKey(key),
    requestId,
    translation: { key, values },
  });

  if (context.operation === "write" && context.outcome === "unknown") {
    return present(context.unknownOutcomeFallback);
  }

  const fieldKey = error?.fieldErrors
    .map(({ field }) => context.fieldMappings?.[field])
    .find((key): key is TranslationKey => key !== undefined);
  if (fieldKey) return present(fieldKey);

  const errorCodeKey = errorCodeTranslationKey(error?.code);
  if (errorCodeKey) return present(errorCodeKey);

  if (error?.status === 422 && context.validationFallback) {
    return present(context.validationFallback);
  }

  return present(context.fallback);
}
