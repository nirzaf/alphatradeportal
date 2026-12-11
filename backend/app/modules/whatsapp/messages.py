"""Deterministic WhatsApp order-tracking messages."""

_ORDER_STATUSES = {
    "submitted": ("Submitted for approval", "ஒப்புதலுக்குச் சமர்ப்பிக்கப்பட்டது", "අනුමැතියට යවා ඇත"),
    "approved": ("Approved", "ஒப்புதல் அளிக்கப்பட்டது", "අනුමතයි"),
    "rejected": ("Rejected", "நிராகரிக்கப்பட்டது", "ප්‍රතික්ෂේප කර ඇත"),
    "processing": ("Processing", "செயலாக்கத்தில் உள்ளது", "සැකසෙමින් පවතී"),
    "dispatched": ("Dispatched", "அனுப்பப்பட்டது", "යවා ඇත"),
    "delivered": ("Delivered", "வழங்கப்பட்டது", "භාර දී ඇත"),
    "cancelled": ("Cancelled", "ரத்து செய்யப்பட்டது", "අවලංගු කර ඇත"),
}
_ORDER_TEXT = {
    "en": (
        "Your orders",
        "No matching orders. Check your order reference or open the Buyer portal.",
    ),
    "ta": (
        "உங்கள் ஆர்டர்கள்",
        "பொருந்தும் ஆர்டர்கள் இல்லை. ஆர்டர் எண்ணைச் சரிபார்க்கவும் அல்லது வாங்குபவர் தளத்தைத் திறக்கவும்.",
    ),
    "si": ("ඔබේ ඇණවුම්", "ගැළපෙන ඇණවුම් නැත. ඇණවුම් අංකය පරීක්ෂා කරන්න හෝ ගැනුම්කරු ද්වාරය විවෘත කරන්න."),
}


def tracking_text(locale, orders, portal_url):
    language = locale if locale in _ORDER_TEXT else "en"
    language_index = ("en", "ta", "si").index(language)
    title, empty = _ORDER_TEXT[language]
    lines = [title] if orders else [empty]
    for number, status, date in orders:
        labels = _ORDER_STATUSES.get(status)
        if labels:
            lines.append(f"{number} · {date} · {labels[language_index]}")
    lines.append(portal_url)
    return "\n".join(lines)
