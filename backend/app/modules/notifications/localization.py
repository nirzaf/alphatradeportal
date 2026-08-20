"""Deterministic locale-aware transactional message helpers."""

from typing import Literal

SupportedLocale = Literal["en", "si", "ta"]


def normalize_locale(value: str | None) -> SupportedLocale:
    return value if value in {"en", "si", "ta"} else "en"  # type: ignore[return-value]


def order_approval_sms(order_number: str, invoice_url: str, portal_url: str, language: str | None) -> str:
    locale = normalize_locale(language)
    if locale == "si":
        return f"Alpha Trade: #{order_number} ඇණවුම අනුමත කර ඇත. ඉන්වොයිසිය (දින 7ක්): {invoice_url} ඇණවුම බලන්න: {portal_url}"
    if locale == "ta":
        return f"Alpha Trade: #{order_number} ஆர்டர் அனுமதிக்கப்பட்டது. இன்வாய்ஸ் (7 நாட்கள்): {invoice_url} ஆர்டரைப் பார்க்க: {portal_url}"
    return f"Alpha Trade: Your order #{order_number} has been approved! Download invoice (valid 7 days): {invoice_url} View order: {portal_url}"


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
