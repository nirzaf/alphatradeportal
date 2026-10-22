"""Deterministic locale-aware transactional message helpers."""

from typing import Literal

SupportedLocale = Literal["en", "si", "ta"]


def normalize_locale(value: str | None) -> SupportedLocale:
    return value if value in {"en", "si", "ta"} else "en"  # type: ignore[return-value]


def order_approval_sms(
    order_number: str, invoice_url: str, portal_url: str, language: str | None
) -> str:
    locale = normalize_locale(language)
    if locale == "si":
        return f"Alpha Trade: #{order_number} ඇණවුම අනුමත කර ඇත. ඉන්වොයිසිය (දින 7ක්): {invoice_url} ඇණවුම බලන්න: {portal_url}"
    if locale == "ta":
        return f"Alpha Trade: #{order_number} ஆர்டர் அங்கீகரிக்கப்பட்டது. இன்வாய்ஸ் (7 நாட்கள்): {invoice_url} ஆர்டரைப் பார்க்க: {portal_url}"
    return f"Alpha Trade: Your order #{order_number} has been approved! Download invoice (valid 7 days): {invoice_url} View order: {portal_url}"


def buyer_account_status_sms(status: str, reason: str | None, language: str | None) -> str:
    """Render a concise localized buyer-account lifecycle message."""
    locale = normalize_locale(language)
    detail = (reason or "").strip()
    if locale == "si":
        messages = {
            "active": "ඔබගේ ගැනුම්කරු ගිණුම සක්‍රීය කර ඇත.",
            "rejected": "ඔබගේ ගැනුම්කරු අයදුම්පත අනුමත කර නොමැත.",
            "suspended": "ඔබගේ ගැනුම්කරු ගිණුම අත්හිටුවා ඇත.",
            "disabled": "ඔබගේ ගැනුම්කරු ගිණුම අක්‍රීය කර ඇත.",
            "pending_approval": "ඔබගේ ගැනුම්කරු අයදුම්පත සමාලෝචනය සඳහා බලා සිටී.",
        }
        suffix = f" හේතුව: {detail}" if detail else ""
    elif locale == "ta":
        messages = {
            "active": "உங்கள் வாங்குபவர் கணக்கு செயல்படுத்தப்பட்டுள்ளது.",
            "rejected": "உங்கள் வாங்குபவர் விண்ணப்பம் அனுமதிக்கப்படவில்லை.",
            "suspended": "உங்கள் வாங்குபவர் கணக்கு இடைநிறுத்தப்பட்டுள்ளது.",
            "disabled": "உங்கள் வாங்குபவர் கணக்கு முடக்கப்பட்டுள்ளது.",
            "pending_approval": "உங்கள் வாங்குபவர் விண்ணப்பம் பரிசீலனைக்காக காத்திருக்கிறது.",
        }
        suffix = f" காரணம்: {detail}" if detail else ""
    else:
        messages = {
            "active": "Your buyer account is active.",
            "rejected": "Your buyer application was not approved.",
            "suspended": "Your buyer account is suspended.",
            "disabled": "Your buyer account is disabled.",
            "pending_approval": "Your buyer application is awaiting review.",
        }
        suffix = f" Reason: {detail}" if detail else ""
    return f"Alpha Trade: {messages.get(status, 'Your buyer account status changed.')}{suffix}"


def order_status_sms(
    order_number: str, status: str, reason: str | None, language: str | None
) -> str:
    locale = normalize_locale(language)
    detail = (reason or "").strip()
    status_key = status.lower()
    if locale == "si":
        label = {
            "submitted": "ඉදිරිපත් කර ඇත",
            "approved": "අනුමත කර ඇත",
            "rejected": "ප්‍රතික්ෂේප කර ඇත",
            "processing": "සැකසෙමින් පවතී",
            "dispatched": "බෙදාහැරීමට පිටත් කර ඇත",
            "shipped": "බෙදාහැරීමට පිටත් කර ඇත",
            "delivered": "භාර දී ඇත",
            "cancelled": "අවලංගු කර ඇත",
        }.get(status_key, status)
        suffix = f" හේතුව: {detail}" if detail else ""
        return f"Alpha Trade: #{order_number} ඇණවුමේ තත්ත්වය: {label}.{suffix}"
    if locale == "ta":
        label = {
            "submitted": "சமர்ப்பிக்கப்பட்டது",
            "approved": "அங்கீகரிக்கப்பட்டது",
            "rejected": "நிராகரிக்கப்பட்டது",
            "processing": "செயலாக்கத்தில்",
            "dispatched": "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது",
            "shipped": "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது",
            "delivered": "வழங்கப்பட்டுள்ளது",
            "cancelled": "ரத்து செய்யப்பட்டது",
        }.get(status_key, status)
        suffix = f" காரணம்: {detail}" if detail else ""
        return f"Alpha Trade: #{order_number} ஆர்டர் நிலை: {label}.{suffix}"
    suffix = f" Reason: {detail}" if detail else ""
    return f"Alpha Trade: Order #{order_number} is now {status}.{suffix}"


def stock_alert_sms(product_name: str | None, product_url: str, language: str | None) -> str:
    """Render a concise localized restock alert while preserving its product link."""
    locale = normalize_locale(language)
    if product_name is None:
        product_name = {
            "si": "නිෂ්පාදනය",
            "ta": "தயாரிப்பு",
        }.get(locale, "Product")
    if locale == "si":
        return f"Alpha Trade: {product_name} නැවත තොගයේ ඇත. බලන්න: {product_url}"
    if locale == "ta":
        return f"Alpha Trade: {product_name} மீண்டும் இருப்பில் உள்ளது. பார்க்க: {product_url}"
    return f"Alpha Trade: {product_name} is back in stock. View: {product_url}"


def campaign_sms(campaign_type: str, portal_url: str, language: str | None) -> str:
    locale = normalize_locale(language)
    if locale == "si":
        if campaign_type == "new_products":
            return f"Alpha Trade: නව නිෂ්පාදන පැමිණ ඇත. නව තොග බලන්න: {portal_url}"
        return f"Alpha Trade: විශේෂ ප්‍රචාරණ දීමනා දැන් ඇත. දීමනා බලන්න: {portal_url}"
    if locale == "ta":
        if campaign_type == "new_products":
            return f"Alpha Trade: புதிய தயாரிப்புகள் வந்துள்ளன. புதிய கையிருப்பைப் பார்க்க: {portal_url}"
        return f"Alpha Trade: சிறப்பு பிரச்சார சலுகைகள் இப்போது உள்ளன. சலுகைகளைப் பார்க்க: {portal_url}"
    if campaign_type == "new_products":
        return f"New products have arrived at Alpha Trade Centre! Visit our portal to discover the latest wholesale inventory. Shop now: {portal_url}"
    return f"Exclusive promotional offers are now live at Alpha Trade Centre! Don't miss out on special deals. Shop now: {portal_url}"
