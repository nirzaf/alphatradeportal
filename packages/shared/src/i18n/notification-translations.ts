import { useCallback } from "react";
import { normalizeSinhalaText, useLanguage, type Language } from "../i18n";

const notificationMessages = {
  en: {
    loadFailed: "Notifications could not be loaded.",
    staleLoadFailed: "Notifications could not be refreshed. Showing the last loaded results.",
    markDisplayedRead: "Mark displayed as read",
    viewNotification: "View notification",
    older: "Older notifications",
    backToLatest: "Back to latest",
    targetUnavailable: "Target unavailable or access denied.",
    informational: "This notification is informational.",
    dateUnavailable: "Time unavailable",
    receiptFailed: "Could not save read status. Retry.",
    receiptPending: "Saving read status",
    ordersCollection: "View orders",
    manageBuyers: "Manage buyers",
    openTarget: "Open target",
    openAdmin: "Open in Admin Console",
    previous: "Previous page",
    refreshing: "Refreshing notifications…",
    noItemsDescription: "New updates will appear here.",
    unreadElsewhere: "More unread notifications may be available.",
    bodyTruncated: "Message shortened for display.",
    partialData: "Some notification details were unavailable.",
  },
  ta: {
    loadFailed: "அறிவிப்புகளை ஏற்ற முடியவில்லை.",
    staleLoadFailed:
      "அறிவிப்புகளைப் புதுப்பிக்க முடியவில்லை. கடைசியாக ஏற்றப்பட்டவை காட்டப்படுகின்றன.",
    markDisplayedRead: "காட்டப்பட்டவற்றைப் படித்ததாகக் குறிக்கவும்",
    viewNotification: "அறிவிப்பைப் பார்க்கவும்",
    older: "பழைய அறிவிப்புகள்",
    backToLatest: "சமீபத்தியவற்றுக்குத் திரும்பு",
    targetUnavailable: "இலக்கு கிடைக்கவில்லை அல்லது அணுகல் மறுக்கப்பட்டது.",
    informational: "இது தகவல் அறிவிப்பு.",
    dateUnavailable: "நேரம் கிடைக்கவில்லை",
    receiptFailed: "படிப்பு நிலையைச் சேமிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    receiptPending: "படிப்பு நிலையைச் சேமிக்கிறது",
    ordersCollection: "ஆர்டர்களைப் பார்க்கவும்",
    manageBuyers: "வாங்குபவர்களை நிர்வகிக்கவும்",
    openTarget: "இலக்கைத் திறக்கவும்",
    openAdmin: "Admin Console-இல் திறக்கவும்",
    previous: "முந்தைய பக்கம்",
    refreshing: "அறிவிப்புகள் புதுப்பிக்கப்படுகின்றன…",
    noItemsDescription: "புதிய புதுப்பிப்புகள் இங்கே தோன்றும்.",
    unreadElsewhere: "மேலும் படிக்காத அறிவிப்புகள் இருக்கலாம்.",
    bodyTruncated: "செய்தி காட்சிக்காகச் சுருக்கப்பட்டது.",
    partialData: "சில அறிவிப்பு விவரங்கள் கிடைக்கவில்லை.",
  },
  si: {
    loadFailed: "දැනුම්දීම් පූරණය කළ නොහැකි විය.",
    staleLoadFailed: "දැනුම්දීම් යාවත්කාලීන කළ නොහැකි විය. අවසන් වරට පූරණය කළ ප්‍රතිඵල පෙන්වයි.",
    markDisplayedRead: "පෙන්වන ඒවා කියවූ ලෙස සලකුණු කරන්න",
    viewNotification: "දැනුම්දීම බලන්න",
    older: "පැරණි දැනුම්දීම්",
    backToLatest: "නවතම ඒවා වෙත ආපසු",
    targetUnavailable: "ඉලක්කය ලබා ගත නොහැක හෝ ප්‍රවේශය ප්‍රතික්ෂේප විය.",
    informational: "මෙය තොරතුරු දැනුම්දීමකි.",
    dateUnavailable: "වේලාව ලබා ගත නොහැක",
    receiptFailed: "කියවූ තත්ත්වය සුරැකිය නොහැකි විය. නැවත උත්සාහ කරන්න.",
    receiptPending: "කියවූ තත්ත්වය සුරකිමින්",
    ordersCollection: "ඇණවුම් බලන්න",
    manageBuyers: "ගැනුම්කරුවන් කළමනාකරණය",
    openTarget: "ඉලක්කය විවෘත කරන්න",
    openAdmin: "Admin Console හි විවෘත කරන්න",
    previous: "පෙර පිටුව",
    refreshing: "දැනුම්දීම් යාවත්කාලීන වෙමින්…",
    noItemsDescription: "නව යාවත්කාලීන මෙහි දිස්වනු ඇත.",
    unreadElsewhere: "තවත් නොකියවූ දැනුම්දීම් තිබිය හැක.",
    bodyTruncated: "පණිවිඩය පෙන්වීමට කෙටි කර ඇත.",
    partialData: "සමහර දැනුම්දීම් විස්තර ලබා ගත නොහැකි විය.",
  },
} satisfies Record<Language, Record<string, string>>;

export type NotificationMessage = keyof typeof notificationMessages.en;

export function useNotificationText() {
  const { language } = useLanguage();
  return useCallback(
    (key: NotificationMessage) => {
      const message = notificationMessages[language][key];
      return language === "si" ? normalizeSinhalaText(message) : message;
    },
    [language],
  );
}
