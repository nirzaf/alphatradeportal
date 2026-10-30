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

// Exact, field- and language-specific public defaults from
// backend/app/modules/administration/runtime_settings.py. Public endpoint text
// is editable, so neither its origin nor a pattern filter makes it safe to store.
// This finite set still requires business review before release; additional
// wording must be reviewed and deliberately added before it can be stored.
const ALLOWED_DEFAULT_TEXT: Record<TextKey, { base: string; localized: Record<Language, string> }> =
  {
    delivery_headline: {
      base: "Islandwide wholesale delivery",
      localized: {
        en: "Islandwide wholesale delivery",
        si: "දිවයින පුරා තොග බෙදාහැරීම",
        ta: "இலங்கை முழுவதும் மொத்த விநியோகம்",
      },
    },
    delivery_coverage: {
      base: "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
      localized: {
        en: "We deliver to all 25 districts in Sri Lanka with reliable wholesale delivery service.",
        si: "ශ්‍රී ලංකාවේ දිස්ත්‍රික්ක 25ටම විශ්වාසදායක තොග බෙදාහැරීමේ සේවාවක් ලබා දෙමු.",
        ta: "இலங்கையின் 25 மாவட்டங்களுக்கும் நம்பகமான மொத்த விநியோக சேவையை வழங்குகிறோம்.",
      },
    },
    delivery_metro_dispatch: {
      base: "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
      localized: {
        en: "Metro dispatch: 24 to 48 hours for Western and Central provinces.",
        si: "ප්‍රධාන නගර වෙත බෙදාහැරීම: බස්නාහිර සහ මධ්‍යම පළාත්වලට පැය 24–48ක්.",
        ta: "முக்கிய நகரங்களுக்கு விநியோகம்: மேல் மற்றும் மத்திய மாகாணங்களுக்கு 24–48 மணி நேரம்.",
      },
    },
    delivery_outstation_dispatch: {
      base: "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
      localized: {
        en: "Outstation dispatch: 48 to 72 hours for Northern, Eastern and Southern provinces.",
        si: "පිට පළාත් වෙත බෙදාහැරීම: උතුරු, නැගෙනහිර සහ දකුණු පළාත්වලට පැය 48–72ක්.",
        ta: "வெளிமாவட்டங்களுக்கு விநியோகம்: வடக்கு, கிழக்கு மற்றும் தென் மாகாணங்களுக்கு 48–72 மணி நேரம்.",
      },
    },
    delivery_self_pickup: {
      base: "Self-pickup: Central Warehouse pickup available on weekdays.",
      localized: {
        en: "Self-pickup: Central Warehouse pickup is available on weekdays.",
        si: "ස්වයං ලබාගැනීම: මධ්‍යම ගබඩාවෙන් වැඩ කරන දිනවල භාණ්ඩ ලබාගත හැක.",
        ta: "சுயமாகப் பெறுதல்: மத்திய கிடங்கிலிருந்து வேலை நாட்களில் பொருட்களைப் பெறலாம்.",
      },
    },
  };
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

export function sanitizePublicGuide(value: unknown): PublicGuideContent | null {
  if (
    !object(value) ||
    typeof value.delivery_enabled !== "boolean" ||
    typeof value.pickup_enabled !== "boolean"
  )
    return null;
  const fields = {} as Record<TextKey, string>;
  for (const key of TEXT_KEYS) {
    if (value[key] !== ALLOWED_DEFAULT_TEXT[key].base) return null;
    fields[key] = ALLOWED_DEFAULT_TEXT[key].base;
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
        const text = candidate[language];
        // Legacy backend rows use the base text for English and an empty
        // translation for other locales. Empty text falls back in the view.
        if (text === "") translations[language] = "";
        else if (text === ALLOWED_DEFAULT_TEXT[key].localized[language])
          translations[language] = ALLOWED_DEFAULT_TEXT[key].localized[language];
        else if (language === "en" && text === ALLOWED_DEFAULT_TEXT[key].base)
          translations[language] = ALLOWED_DEFAULT_TEXT[key].base;
        else return null;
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
    if (raw === null) return null;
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
    const snapshot: PublicOfflineGuideV1 = {
      schema_version: 1,
      fetched_at_utc: parsed.fetched_at_utc,
      content,
    };
    // Older v1 snapshots may contain text or extra fields accepted by the old
    // sanitizer. Remove extras from storage, not just from the returned value.
    const clean = JSON.stringify(snapshot);
    if (raw !== clean) {
      try {
        target.setItem(STORAGE_KEY, clean);
      } catch {
        target.removeItem(STORAGE_KEY);
        return null;
      }
    }
    return snapshot;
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
    // Scrub legacy snapshots even when the incoming response cannot be saved.
    const current = readPublicGuide(storage, now);
    if (!Number.isFinite(sourceUpdatedAtMs) || sourceUpdatedAtMs <= 0) return false;
    const fetchedAt = new Date(sourceUpdatedAtMs).toISOString();
    if (!validTimestamp(fetchedAt, now)) return false;
    const content = sanitizePublicGuide(sourceContent);
    if (!content) return false;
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
