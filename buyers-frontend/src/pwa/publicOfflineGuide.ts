/** A deliberately small, public-only snapshot. No authenticated data belongs here. */
const STORAGE_KEY = "atc:public-offline-guide:v1";
const MAX_BYTES = 32 * 1024;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;
const TEXT_KEYS = [
  "delivery_headline",
  "delivery_coverage",
  "delivery_metro_dispatch",
  "delivery_outstation_dispatch",
  "delivery_self_pickup",
] as const;
const LANGUAGES = ["en", "ta", "si"] as const;
type TextKey = (typeof TEXT_KEYS)[number];
type Language = (typeof LANGUAGES)[number];
export type PublicGuideContent = Record<TextKey, string> & {
  delivery_enabled: boolean;
  pickup_enabled: boolean;
  localized: Partial<Record<TextKey, Partial<Record<Language, string>>>>;
};
export type PublicOfflineGuideV1 = {
  schema_version: 1;
  fetched_at_utc: string;
  content: PublicGuideContent;
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function publicText(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500 || value.includes("\0")) return false;
  // Public delivery copy is editable. Refuse embedded contact details as well as
  // dropping contact fields, so a misconfigured text field is never persisted.
  if (
    /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u.test(value) ||
    /(?:https?:\/\/|www\.)/i.test(value) ||
    /(?:\b(?:lkr|usd|rs)\.?\s*\d|\d\s*(?:lkr|usd)\b|[₨$€£]\s*\d)/i.test(value)
  )
    return false;
  return !/(?:\+?\p{Nd}[\p{Nd}\s().-]{6,}\p{Nd})/u.test(value);
}

export function sanitizePublicGuide(value: unknown): PublicGuideContent | null {
  if (
    !object(value) ||
    typeof value.delivery_enabled !== "boolean" ||
    typeof value.pickup_enabled !== "boolean"
  )
    return null;
  const fields = {} as Record<TextKey, string>;
  for (const key of TEXT_KEYS) {
    if (!publicText(value[key])) return null;
    fields[key] = value[key];
  }
  const localized: PublicGuideContent["localized"] = {};
  if (value.localized !== undefined && value.localized !== null) {
    if (!object(value.localized)) return null;
    for (const key of TEXT_KEYS) {
      const candidate = value.localized[key];
      if (candidate === undefined || candidate === null) continue;
      if (!object(candidate)) return null;
      const translations: Partial<Record<Language, string>> = {};
      for (const language of LANGUAGES) {
        if (candidate[language] === undefined) continue;
        if (!publicText(candidate[language])) return null;
        translations[language] = candidate[language];
      }
      localized[key] = translations;
    }
  }
  return {
    delivery_enabled: value.delivery_enabled,
    pickup_enabled: value.pickup_enabled,
    ...fields,
    localized,
  };
}

function validTimestamp(value: unknown, now: number): value is string {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString() === value &&
    parsed <= now + MAX_FUTURE_MS &&
    parsed >= now - TTL_MS
  );
}

function readStorage(storage?: Storage): Storage {
  return storage ?? window.localStorage;
}

export function readPublicGuide(storage?: Storage, now = Date.now()): PublicOfflineGuideV1 | null {
  try {
    const target = readStorage(storage);
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return null;
    if (new TextEncoder().encode(raw).byteLength > MAX_BYTES) {
      target.removeItem(STORAGE_KEY);
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      target.removeItem(STORAGE_KEY);
      return null;
    }
    if (
      !object(parsed) ||
      parsed.schema_version !== 1 ||
      !validTimestamp(parsed.fetched_at_utc, now)
    ) {
      target.removeItem(STORAGE_KEY);
      return null;
    }
    const content = sanitizePublicGuide(parsed.content);
    if (!content) {
      target.removeItem(STORAGE_KEY);
      return null;
    }
    return { schema_version: 1, fetched_at_utc: parsed.fetched_at_utc, content };
  } catch {
    return null;
  }
}

export function savePublicGuide(
  sourceContent: unknown,
  sourceUpdatedAtMs: number,
  storage?: Storage,
  now = Date.now(),
): boolean {
  try {
    if (!Number.isFinite(sourceUpdatedAtMs) || sourceUpdatedAtMs <= 0) return false;
    const fetchedAt = new Date(sourceUpdatedAtMs).toISOString();
    if (!validTimestamp(fetchedAt, now)) return false;
    const content = sanitizePublicGuide(sourceContent);
    if (!content) return false;
    const current = readPublicGuide(storage, now);
    if (current && Date.parse(current.fetched_at_utc) > sourceUpdatedAtMs) return false;
    const snapshot: PublicOfflineGuideV1 = {
      schema_version: 1,
      fetched_at_utc: fetchedAt,
      content,
    };
    const json = JSON.stringify(snapshot);
    if (new TextEncoder().encode(json).byteLength > MAX_BYTES) return false;
    readStorage(storage).setItem(STORAGE_KEY, json);
    return true;
  } catch {
    return false;
  }
}
