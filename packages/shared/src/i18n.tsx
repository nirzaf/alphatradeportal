import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { updateProfile } from "./api/auth";
import { useOptionalAuth } from "./contexts/AuthContext";
import { translations } from "./i18n/translations";

export type Language = "en" | "ta" | "si";

const languageLocales: Record<Language, string> = {
  en: "en-LK",
  ta: "ta-LK",
  si: "si-LK",
};

export function localeForLanguage(language: Language): string {
  return languageLocales[language];
}

const languageLabels: Record<Language, string> = {
  en: "English",
  ta: "தமிழ்",
  si: "සිංහල",
};

const compactLanguageLabels: Record<Language, string> = {
  en: "EN",
  ta: "த",
  si: "සි",
};

export type TranslationKey = keyof typeof translations.en;
type TranslationValues = Record<string, string | number>;

const SINHALA_ORTHOGRAPHY_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ["ප්ර", "ප්‍ර"],
  ["ක්ර", "ක්‍ර"],
  ["ව්යා", "ව්‍යා"],
  ["විද්ය", "විද්‍ය"],
  ["සත්යා", "සත්‍යා"],
  ["ශ්රී", "ශ්‍රී"],
  ["මූල්ය", "මූල්‍ය"],
  ["ද්ර", "ද්‍ර"],
  ["අවශ්ය", "අවශ්‍ය"],
  ["ශුන්ය", "ශුන්‍ය"],
  ["සක්රීය", "සක්‍රීය"],
  ["ක්රියා", "ක්‍රියා"],
  ["ප්රති", "ප්‍රති"],
  ["ප්රව", "ප්‍රව"],
  ["ප්රධාන", "ප්‍රධාන"],
  ["අත්යවශ්ය", "අත්‍යවශ්‍ය"],
];

export function normalizeSinhalaText(value: string): string {
  return SINHALA_ORTHOGRAPHY_REPLACEMENTS.reduce(
    (text, [malformed, corrected]) => text.replaceAll(malformed, corrected),
    value,
  );
}

const LOCALIZED_CRITICAL_OVERRIDES: Readonly<
  Partial<Record<Language, Partial<Record<TranslationKey, string>>>>
> = {
  si: {
    signOut: "ගිණුමෙන් පිටවන්න",
    addToCart: "කාට් එකට එක් කරන්න",
    removeCartItemAction: "කාට් එකෙන් ඉවත් කරන්න: {name}",
    shoppingCart: "කාට් එක",
    cart: "කාට් එක",
    removeFromCart: "කාට් එකෙන් ඉවත් කරන්න",
    cartEmpty: "ඔබේ කාට් එක හිස්ය",
    submitOrder: "ඇණවුම ඉදිරිපත් කරන්න",
    discountPercentage: "{percent}% වට්ටම",
    shipment: "බෙදාහැරීමේ පිටත් කිරීම",
    cockpitViewed: "මෙහෙයුම් පුවරුව බැලුවා",
    campaignType: "ප්‍රචාරණ වර්ගය",
    broadcastToAllBuyers: "සියලු ගැනුම්කරුවන්ට දැනුම්දීම යවන්න",
    paymentDisclaimer: "ගෙවීම් පිළිබඳ දැනුම්දීම",
    emailOutbox: "යැවීමට නියමිත ඊමේල් පෝලිම",
    databaseEmailOutbox: "යැවීමට නියමිත ඊමේල් පෝලිම",
    registrationOtpSent:
      "ඔබගේ ජංගම අංකයට සහ ලබා දී ඇති ඊමේල් ලිපිනයට (තිබේ නම්) සත්‍යාපන කේතයක් යවා ඇත.",
    accountAlreadyExistsSignIn:
      "මෙම ගිණුම දැනටමත් ලියාපදිංචි කර ඇත. පිවිසෙන්න හෝ මුරපදය නැවත සකසන්න.",
    accessUnavailableDesc:
      "ඔබගේ පෝර්ටල් ප්‍රවේශය දැනට ලබාගත නොහැක. මෙය වැරදි යැයි සිතන්නේ නම් පරිපාලකයෙකු අමතන්න.",
    confirmCancelOrderDesc:
      "#{id} ඇණවුම අවලංගු කිරීමට ඔබට විශ්වාසද? මෙම ක්‍රියාවෙන් අදාළ තොගය නිදහස් වන අතර එය නැවත හැරවිය නොහැක.",
    secureSessionNotice: "සංකේතනය කළ, මෙම සැසියට පමණක් සම්බන්ධ සත්‍යාපනය",
    resetLinkInvalid: "මෙම මුරපද නැවත සැකසුම් සබැඳිය වලංගු නැත හෝ කල් ඉකුත් වී ඇත.",
    allCaughtUp: "නව දැනුම්දීම් නොමැත",
    broadcastConfirmTitle: "ප්‍රචාරණ දැනුම්දීම තහවුරු කරන්න",
    broadcastSuccess:
      "දැනුම්දීම යවා ඇත: යෙදුම් දැනුම්දීම් {notifications}ක් සාදා, SMS {sms}ක් සහ ඊමේල් පණිවිඩ {email}ක් පෝලිමට එක් කර ඇත.",
    broadcastInactiveBanner: "දැනුම්දීම යැවීමට පෙර බැනරය සක්‍රිය කරන්න.",
  },
  ta: {
    signOut: "கணக்கிலிருந்து வெளியேறவும்",
    addToCart: "கார்ட்டில் சேர்க்கவும்",
    removeCartItemAction: "கார்ட்டிலிருந்து அகற்றவும்: {name}",
    shoppingCart: "கார்ட்",
    cart: "கார்ட்",
    removeFromCart: "கார்ட்டிலிருந்து அகற்றவும்",
    cartEmpty: "உங்கள் கார்ட் காலியாக உள்ளது",
    submitOrder: "ஆர்டரை சமர்ப்பிக்கவும்",
    discountPercentage: "{percent}% தள்ளுபடி",
    shipment: "விநியோகத்திற்காக அனுப்புதல்",
    emailOutbox: "அனுப்ப வேண்டிய மின்னஞ்சல் வரிசை",
    databaseEmailOutbox: "அனுப்ப வேண்டிய மின்னஞ்சல் வரிசை",
    campaignType: "பிரச்சார வகை",
    broadcastToAllBuyers: "அனைத்து வாங்குபவர்களுக்கும் அறிவிப்பை அனுப்பவும்",
    paymentDisclaimer: "கட்டணம் தொடர்பான அறிவிப்பு",
    registrationOtpSent:
      "உங்கள் கைபேசி எண்ணுக்கும் (மின்னஞ்சல் வழங்கப்பட்டிருந்தால்) அந்த மின்னஞ்சலுக்கும் சரிபார்ப்புக் குறியீடு அனுப்பப்பட்டுள்ளது.",
    accountAlreadyExistsSignIn:
      "இந்தக் கணக்கு ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது. உள்நுழையவும் அல்லது கடவுச்சொல்லை மீட்டமைக்கவும்.",
    accessUnavailableDesc:
      "உங்கள் போர்டல் அணுகல் தற்போது கிடைக்கவில்லை. இது தவறு என நினைத்தால் நிர்வாகியைத் தொடர்பு கொள்ளவும்.",
    confirmCancelOrderDesc:
      "ஆர்டர் #{id} ஐ ரத்து செய்ய உறுதியாக உள்ளீர்களா? இந்தச் செயல் தொடர்புடைய கையிருப்பை விடுவிக்கும்; இதை மாற்ற முடியாது.",
    secureSessionNotice: "குறியாக்கப்பட்ட, இந்த அமர்வுக்கே உரிய சரிபார்ப்பு",
    resetLinkInvalid:
      "இந்தக் கடவுச்சொல் மீட்டமைப்பு இணைப்பு செல்லுபடியாகாது அல்லது காலாவதியாகிவிட்டது.",
    allCaughtUp: "புதிய அறிவிப்புகள் எதுவும் இல்லை",
    broadcastConfirmTitle: "பிரச்சார அறிவிப்பை உறுதிப்படுத்தவும்",
    broadcastSuccess:
      "அறிவிப்பு அனுப்பப்பட்டது: {notifications} செயலி அறிவிப்புகள் உருவாக்கப்பட்டன; {sms} SMS மற்றும் {email} மின்னஞ்சல்கள் வரிசைப்படுத்தப்பட்டன.",
    broadcastInactiveBanner: "அறிவிப்பை அனுப்புவதற்கு முன் பேனரைச் செயல்படுத்தவும்.",
  },
};

function resolvedDictionary(language: Language): Record<string, string> {
  const source = translations[language] as Record<string, string>;
  const overrides = LOCALIZED_CRITICAL_OVERRIDES[language] ?? {};
  const resolved = Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      language === "si"
        ? normalizeSinhalaText(overrides[key as TranslationKey] ?? value)
        : (overrides[key as TranslationKey] ?? value),
    ]),
  );
  return resolved;
}

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey, values?: TranslationValues) => string;
  formatCurrency: (value: number) => string;
  formatNumber: (value: number) => string;
  formatDate: (value: string | Date) => string;
  formatDateTime: (value: string | Date) => string;
  languageLabels: Record<Language, string>;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

type TranslationDictionary = Readonly<Record<TranslationKey, string>>;

export const translationDictionaries: Readonly<Record<Language, TranslationDictionary>> = {
  en: Object.freeze(translations.en) as TranslationDictionary,
  ta: Object.freeze(resolvedDictionary("ta")) as TranslationDictionary,
  si: Object.freeze(resolvedDictionary("si")) as TranslationDictionary,
};

const missingTranslationWarnings = new Set<string>();

export function translate(
  language: Language,
  key: TranslationKey,
  values?: TranslationValues,
): string {
  const source = translationDictionaries[language][key];
  if (!source) {
    const warningKey = `${language}:${key}`;
    const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } })?.env?.DEV);
    if (isDev && !missingTranslationWarnings.has(warningKey)) {
      missingTranslationWarnings.add(warningKey);
      console.warn(`[i18n] Missing ${language} translation for "${key}".`);
    }
    return `[missing:${key}]`;
  }
  const rendered = values
    ? source.replace(/\{(\w+)\}/g, (_match: string, name: string) => String(values[name] ?? ""))
    : source;
  return normalizeBrandName(rendered);
}

const ERROR_TRANSLATION_KEYS: Readonly<Record<string, TranslationKey>> = {
  INVALID_CREDENTIALS: "errorInvalidCredentials",
  PRICE_CHANGED: "errorPriceChanged",
  BUYER_MAINTENANCE_MODE: "errorMaintenanceMode",
  IDEMPOTENCY_KEY_CONFLICT: "errorIdempotencyConflict",
  ORDER_NOT_CANCELLABLE: "errorOrderNotCancellable",
  INSUFFICIENT_STOCK: "errorInsufficientStock",
  INSUFFICIENT_STOCK_FOR_OVERRIDE: "errorInsufficientStock",
  PRODUCT_NOT_FOUND: "errorProductNotFound",
  ACCOUNT_SUSPENDED: "errorAccountSuspended",
  ACCOUNT_DISABLED: "errorAccountDisabled",
  ACCOUNT_REJECTED: "errorAccountRejected",
  ACCOUNT_PENDING: "errorAccountPending",
  ACCOUNT_PENDING_APPROVAL: "errorAccountPending",
  OTP_INVALID: "errorOtpInvalid",
  OTP_EXPIRED: "errorOtpExpired",
  SESSION_ESTABLISHMENT_FAILED: "sessionEstablishmentFailed",
  SCREENSHOT_REQUIRED: "feedbackScreenshotRequired",
  SCREENSHOT_CAPTURE_FAILED: "feedbackScreenshotCaptureFailed",
  SCREENSHOT_TOO_LARGE: "feedbackScreenshotTooLarge",
  SCREENSHOT_INVALID: "feedbackScreenshotInvalid",
  DIAGNOSTICS_REQUIRED: "feedbackDiagnosticsRequired",
  DIAGNOSTICS_INVALID: "feedbackDiagnosticsInvalid",
  DIAGNOSTICS_TOO_LARGE: "feedbackDiagnosticsTooLarge",
  ARTIFACT_STORAGE_UNAVAILABLE: "feedbackArtifactStorageUnavailable",
  FEEDBACK_ATTACHMENT_UNAVAILABLE: "feedbackAttachmentUnavailable",
  FEEDBACK_SUBMISSION_FAILED: "feedbackSubmitError",
};

export function localizeErrorCode(
  language: Language,
  code: string | null | undefined,
  requestId?: string | null,
): string | null {
  const key = code ? ERROR_TRANSLATION_KEYS[code] : undefined;
  if (!key) return null;
  return translate(language, key, { requestId: requestId || "—" });
}

export function formatCurrencyForLanguage(language: Language, value: number): string {
  return new Intl.NumberFormat(languageLocales[language], {
    style: "currency",
    currency: "LKR",
    currencyDisplay: "code",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })
    .format(value)
    .replace("LKR", "Rs.");
}

export function formatNumberForLanguage(language: Language, value: number): string {
  return new Intl.NumberFormat(languageLocales[language]).format(value);
}

export function formatDateForLanguage(language: Language, value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(languageLocales[language], {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(date);
}

export function formatDateTimeForLanguage(language: Language, value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(languageLocales[language], {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(date);
}

function detectLanguage(): Language {
  const saved = localStorage.getItem("alpha-language") as Language | null;
  if (saved && saved in languageLabels) return saved;
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
  if (candidates.some((locale) => locale.toLowerCase().startsWith("ta"))) return "ta";
  if (candidates.some((locale) => locale.toLowerCase().startsWith("si"))) return "si";
  return "en";
}

function isLanguage(value: string | null | undefined): value is Language {
  return value === "en" || value === "ta" || value === "si";
}

function normalizeBrandName(text: string) {
  return text.replace(/ALPHA TRADE CENTER|Alpha Trade Center/g, "ALPHA TRADE CENTRE");
}

export function LanguageProvider({
  children,
  fixedLanguage,
}: {
  children: React.ReactNode;
  fixedLanguage?: Language;
}) {
  const auth = useOptionalAuth();
  const user = auth?.user;
  const [language, setLanguageState] = useState<Language>(() => fixedLanguage ?? detectLanguage());

  useEffect(() => {
    if (fixedLanguage) {
      setLanguageState(fixedLanguage);
      return;
    }
    if (user?.id && isLanguage(user.language_preference)) {
      setLanguageState(user.language_preference);
      localStorage.setItem("alpha-language", user.language_preference);
    }
  }, [fixedLanguage, user?.id, user?.language_preference]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language === "en" ? "en-LK" : `${language}-LK`;
    root.classList.remove("font-sans", "font-tamil", "font-sinhala");
    root.classList.add(
      language === "ta" ? "font-tamil" : language === "si" ? "font-sinhala" : "font-sans",
    );
  }, [language]);

  const setLanguage = useCallback(
    (next: Language) => {
      if (fixedLanguage) return;
      setLanguageState(next);
      localStorage.setItem("alpha-language", next);
      if (user?.id && user.status === "active" && user.language_preference !== next) {
        void updateProfile({ language_preference: next }).catch(() => undefined);
      }
    },
    [fixedLanguage, user?.id, user?.status, user?.language_preference],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      t: (key, values) => translate(language, key, values),
      formatCurrency: (value) => formatCurrencyForLanguage(language, value),
      formatNumber: (value) => formatNumberForLanguage(language, value),
      formatDate: (value) => formatDateForLanguage(language, value),
      formatDateTime: (value) => formatDateTimeForLanguage(language, value),
      languageLabels,
    }),
    [language, setLanguage],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within LanguageProvider");
  return context;
}

export const categoryNames: Readonly<Record<Language, Readonly<Record<string, string>>>> = {
  en: {
    "All products": "All products",
    Favourites: "Favourites",
    Favorites: "Favourites",
    GLASSWARES: "GLASSWARES",
    MELAMINEWARES: "MELAMINEWARES",
    PLASTICWARES: "PLASTICWARES",
    TOYS: "TOYS",
    "KITCHEN UTENSILS": "KITCHEN UTENSILS",
    "CLEANING ITEMS": "CLEANING ITEMS",
    "GENERAL HOUSEHOLDS": "GENERAL HOUSEHOLDS",
  },
  ta: {
    "All products": "அனைத்து தயாரிப்புகள்",
    Favourites: "விருப்பங்கள்",
    Favorites: "விருப்பங்கள்",
    GLASSWARES: "கண்ணாடிப் பொருட்கள்",
    MELAMINEWARES: "மெலமைன் பொருட்கள்",
    PLASTICWARES: "பிளாஸ்டிக் பொருட்கள்",
    TOYS: "பொம்மைகள்",
    "KITCHEN UTENSILS": "சமையலறை உபகரணங்கள்",
    "CLEANING ITEMS": "துப்புரவு பொருட்கள்",
    "GENERAL HOUSEHOLDS": "பொதுவான வீட்டு உபயோகப் பொருட்கள்",
  },
  si: {
    "All products": "සියලු නිෂ්පාදන",
    Favourites: "ප්‍රියතමයන්",
    Favorites: "ප්‍රියතමයන්",
    GLASSWARES: "වීදුරු භාණ්ඩ",
    MELAMINEWARES: "මෙලමයින් භාණ්ඩ",
    PLASTICWARES: "ප්ලාස්ටික් භාණ්ඩ",
    TOYS: "සෙල්ලම් බඩු",
    "KITCHEN UTENSILS": "මුළුතැන්ගෙයි උපකරණ",
    "CLEANING ITEMS": "පිරිසිදු කිරීමේ භාණ්ඩ",
    "GENERAL HOUSEHOLDS": "සාමාන්‍ය ගෘහ භාණ්ඩ",
  },
};

export function localizeCategory(
  category: string,
  language: Language,
  localized?: Partial<Record<Language, string>> | null,
) {
  return localized?.[language] || localized?.en || categoryNames[language][category] || category;
}

export const statusNames: Readonly<Record<Language, Readonly<Record<string, string>>>> = {
  en: {
    active: "Active",
    pending: "Pending",
    pending_approval: "Pending approval",
    email_unverified: "Pending approval",
    disabled: "Disabled",
    suspended: "Suspended",
    processing: "Processing",
    shipped: "Shipped",
    delivered: "Delivered",
    submitted: "Submitted",
    approved: "Approved",
    dispatched: "Dispatched",
    rejected: "Rejected",
    cancelled: "Cancelled",
  },
  ta: {
    active: "செயலில்",
    pending: "நிலுவையில்",
    pending_approval: "அனுமதிக்காக காத்திருக்கிறது",
    email_unverified: "அனுமதிக்காக காத்திருக்கிறது",
    disabled: "முடக்கப்பட்டது",
    suspended: "இடைநிறுத்தப்பட்டது",
    processing: "செயலாக்கத்தில்",
    shipped: "அனுப்பப்பட்டது",
    delivered: "டெலிவரி செய்யப்பட்டது",
    submitted: "சமர்ப்பிக்கப்பட்டது",
    approved: "அங்கீகரிக்கப்பட்டது",
    dispatched: "அனுப்பப்பட்டது",
    rejected: "நிராகரிக்கப்பட்டது",
    cancelled: "ரத்து செய்யப்பட்டது",
  },
  si: {
    active: "සක්‍රීය",
    pending: "පොරොත්තුවේ",
    pending_approval: "අනුමැතිය බලාපොරොත්තුවෙන්",
    email_unverified: "අනුමැතිය බලාපොරොත්තුවෙන්",
    disabled: "අක්‍රිය කර ඇත",
    suspended: "අත්හිටුවා ඇත",
    processing: "සැකසෙමින්",
    shipped: "බෙදාහැරීමට පිටත් කර ඇත",
    delivered: "භාර දෙන ලදී",
    submitted: "ඉදිරිපත් කර ඇත",
    approved: "අනුමතයි",
    dispatched: "යවා ඇත",
    rejected: "ප්‍රතික්ෂේප කර ඇත",
    cancelled: "අවලංගුයි",
  },
};

export function localizeStatus(status: string, language: Language) {
  return statusNames[language][status.toLowerCase()] ?? status;
}

type LanguageSwitcherProps = {
  compact?: boolean;
};

export function LanguageSwitcher({ compact = false }: LanguageSwitcherProps) {
  const { language, setLanguage, t, languageLabels: labels } = useLanguage();
  const [switching, setSwitching] = useState(false);
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (transitionTimer.current) clearTimeout(transitionTimer.current);
    },
    [],
  );

  function handleLanguageChange(next: Language) {
    if (next === language) return;
    setSwitching(true);
    document.documentElement.dataset.languageSwitching = "true";
    setLanguage(next);
    if (transitionTimer.current) clearTimeout(transitionTimer.current);
    transitionTimer.current = setTimeout(() => {
      delete document.documentElement.dataset.languageSwitching;
      setSwitching(false);
    }, 220);
  }

  return (
    <label
      className={`flex items-center min-h-11 relative${switching ? " [&>select]:border-brand [&>select]:bg-brand-soft [&>select]:shadow-[0_0_0_3px_rgba(237,28,36,.10)]" : ""}`}
    >
      <span className="sr-only">{t("language")}</span>
      <select
        value={language}
        onChange={(event) => handleLanguageChange(event.target.value as Language)}
        aria-label={`${t("language")}: ${labels[language]}`}
        aria-busy={switching}
        title={`${t("language")}: ${labels[language]}`}
        className={`min-h-11 border border-border rounded-md text-xs font-semibold leading-snug transition-[border-color,box-shadow] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${compact ? "w-[3.25rem] min-w-[3.25rem] bg-brand-soft px-1 pr-5 text-center text-[11px] font-extrabold tracking-wide text-brand-dark" : "min-w-[100px] bg-white px-3 pr-7.5 text-ink"}`}
      >
        {(Object.keys(labels) as Language[]).map((option) => (
          <option key={option} value={option}>
            {compact ? compactLanguageLabels[option] : labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}
