import { describe, expect, it } from "vitest";
import { RequestError } from "../src/api/request-error";
import {
  resolveErrorPresentation,
  type ErrorPresentationContext,
} from "../src/api/error-presentation";
import { localizeErrorCode, translate, type Language, type TranslationKey } from "../src/i18n";

describe("resolveErrorPresentation", () => {
  it.each(["en", "ta", "si"] as const)("localizes known shared codes in %s", (language) => {
    const error = new RequestError(
      "internal response text",
      409,
      "PRICE_CHANGED",
      null,
      "price-ref-123456",
    );
    const result = resolveErrorPresentation(error, {
      operation: "write",
      outcome: "rejected",
      language,
      fallback: "feedbackSubmitError",
      unknownOutcomeFallback: "orderOutcomeUnknown",
    });

    expect(result).toEqual({
      message: localizeErrorCode(language, "PRICE_CHANGED", "price-ref-123456"),
      requestId: "price-ref-123456",
      translation: { key: "errorPriceChanged", values: { requestId: "price-ref-123456" } },
    });
    expect(error.kind).toBe("validation");
  });

  const validationContexts: Array<{
    label: string;
    context: ErrorPresentationContext;
    expected: TranslationKey;
  }> = [
    {
      label: "read validation uses the caller's read fallback",
      context: {
        operation: "read",
        language: "en",
        fallback: "overviewLoadFailed",
        validationFallback: "overviewLoadFailed",
      },
      expected: "overviewLoadFailed",
    },
    {
      label: "rejected write validation uses the caller's write fallback",
      context: {
        operation: "write",
        outcome: "rejected",
        language: "en",
        fallback: "feedbackSubmitError",
        validationFallback: "feedbackSubmitError",
        unknownOutcomeFallback: "orderOutcomeUnknown",
      },
      expected: "feedbackSubmitError",
    },
  ];

  it.each(validationContexts)("$label", ({ context, expected }) => {
    const error = new RequestError(
      "database details must not appear",
      422,
      "UNMAPPED_VALIDATION",
      null,
      "validation-ref-1234",
    );
    const result = resolveErrorPresentation(error, context);

    expect(result.message).toBe(
      translate(context.language, expected, { requestId: "validation-ref-1234" }),
    );
    expect(result.requestId).toBe("validation-ref-1234");
    expect(result.message).not.toContain("database details");
  });

  it("presents the same unmapped 422 differently for read and write operations", () => {
    const error = new RequestError("internal response text", 422, "UNMAPPED_VALIDATION");
    const read = resolveErrorPresentation(error, validationContexts[0].context);
    const write = resolveErrorPresentation(error, validationContexts[1].context);

    expect(read.message).not.toBe(write.message);
  });

  it("maps only caller-approved field names and suppresses raw field text", () => {
    const error = new RequestError(
      "raw technical message",
      422,
      "UNKNOWN_FIELD_ERROR",
      { errors: [{ field: "quantity", message: "secret=do-not-render" }] },
      "field-ref-123456",
    );
    const result = resolveErrorPresentation(error, {
      operation: "write",
      outcome: "rejected",
      language: "en",
      fallback: "feedbackSubmitError",
      unknownOutcomeFallback: "orderOutcomeUnknown",
      fieldMappings: { quantity: "errorInsufficientStock" },
    });

    expect(result.message).toBe(
      translate("en", "errorInsufficientStock", { requestId: "field-ref-123456" }),
    );
    expect(result.message).not.toContain("secret=");
    expect(error.requestId).toBe("field-ref-123456");
  });

  it("uses the caller's unknown-write outcome and keeps the request reference", () => {
    const error = new RequestError(
      "provider token: must-not-render",
      0,
      "AUTH_TRANSPORT_FAILED",
      null,
      "outcome-ref-12345",
    );
    const result = resolveErrorPresentation(error, {
      operation: "write",
      outcome: "unknown",
      language: "en",
      fallback: "feedbackSubmitError",
      unknownOutcomeFallback: "orderOutcomeUnknown",
    });

    expect(result).toEqual({
      message: translate("en", "orderOutcomeUnknown", { requestId: "outcome-ref-12345" }),
      requestId: "outcome-ref-12345",
      translation: { key: "orderOutcomeUnknown", values: { requestId: "outcome-ref-12345" } },
    });
    expect(result.message).not.toContain("provider token");
  });

  it.each<[Language, TranslationKey]>([
    ["en", "overviewLoadFailed"],
    ["ta", "overviewLoadFailed"],
    ["si", "overviewLoadFailed"],
  ])("falls back safely for unknown technical errors in %s", (language, fallback) => {
    const result = resolveErrorPresentation(new Error("SQL password: do-not-render"), {
      operation: "read",
      language,
      fallback,
    });

    expect(result).toEqual({
      message: translate(language, fallback),
      requestId: null,
      translation: { key: fallback, values: { requestId: "—" } },
    });
    expect(result.message).not.toContain("SQL password");
  });
});
