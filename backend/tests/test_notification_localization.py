from app.modules.administration.runtime_settings import DEFAULT_LOCALIZED_CONTENT
from app.modules.notifications.localization import (
    buyer_account_status_sms,
    campaign_sms,
    normalize_locale,
    order_approval_sms,
    order_status_sms,
    stock_alert_sms,
)


def test_normalize_locale_accepts_supported_languages_and_falls_back_to_english() -> None:
    assert normalize_locale("si") == "si"
    assert normalize_locale("ta") == "ta"
    assert normalize_locale("en") == "en"
    assert normalize_locale("fr") == "en"
    assert normalize_locale(None) == "en"


def test_stock_alert_sms_localizes_copy_and_preserves_product_link() -> None:
    link = "https://buyer.example.test/?product=42"
    expected = {
        "en": "Tea is back in stock",
        "ta": "Tea மீண்டும் இருப்பில் உள்ளது",
        "si": "Tea නැවත තොගයේ ඇත",
        "unknown": "Tea is back in stock",
    }
    for language, copy in expected.items():
        message = stock_alert_sms("Tea", link, language)
        assert copy in message
        assert link in message


def test_stock_alert_sms_uses_localized_fallback_when_product_name_is_missing() -> None:
    link = "https://buyer.example.test/?product=42"
    expected = {
        "en": "Product is back in stock",
        "ta": "தயாரிப்பு மீண்டும் இருப்பில் உள்ளது",
        "si": "නිෂ්පාදනය නැවත තොගයේ ඇත",
    }
    for language, copy in expected.items():
        message = stock_alert_sms(None, link, language)
        assert copy in message
        assert link in message


def test_order_approval_sms_preserves_order_and_urls_in_sinhala() -> None:
    message = order_approval_sms(
        "AT-2048",
        "https://example.test/invoice/AT-2048",
        "https://example.test/orders/AT-2048",
        "si",
    )
    assert "#AT-2048" in message
    assert "ඇණවුම අනුමත කර ඇත" in message
    assert "https://example.test/invoice/AT-2048" in message
    assert "https://example.test/orders/AT-2048" in message


def test_order_approval_sms_preserves_order_and_urls_in_tamil() -> None:
    message = order_approval_sms(
        "AT-2048",
        "https://example.test/invoice/AT-2048",
        "https://example.test/orders/AT-2048",
        "ta",
    )
    assert "#AT-2048" in message
    assert "ஆர்டர் அங்கீகரிக்கப்பட்டது" in message
    assert "https://example.test/invoice/AT-2048" in message
    assert "https://example.test/orders/AT-2048" in message


def test_buyer_account_status_sms_preserves_sinhala_reason() -> None:
    message = buyer_account_status_sms("suspended", "Security review required.", "si")
    assert "ගැනුම්කරු ගිණුම අත්හිටුවා ඇත" in message
    assert "හේතුව: Security review required." in message


def test_buyer_account_status_sms_preserves_tamil_reason() -> None:
    message = buyer_account_status_sms("suspended", "Security review required.", "ta")
    assert "வாங்குபவர் கணக்கு இடைநிறுத்தப்பட்டுள்ளது" in message
    assert "காரணம்: Security review required." in message


def test_order_status_sms_uses_practical_sinhala_status_copy() -> None:
    message = order_status_sms("AT-2048", "dispatched", "Carrier collected the order.", "si")
    assert "#AT-2048" in message
    assert "ඇණවුමේ තත්ත්වය: බෙදාහැරීමට පිටත් කර ඇත." in message
    assert "හේතුව: Carrier collected the order." in message


def test_order_status_sms_uses_practical_tamil_status_copy() -> None:
    message = order_status_sms("AT-2048", "dispatched", "Carrier collected the order.", "ta")
    assert "#AT-2048" in message
    assert "ஆர்டர் நிலை: விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது." in message
    assert "காரணம்: Carrier collected the order." in message


def test_order_status_sms_covers_the_full_localized_order_lifecycle() -> None:
    expected = {
        "submitted": ("ඉදිරිපත් කර ඇත", "சமர்ப்பிக்கப்பட்டது"),
        "approved": ("අනුමත කර ඇත", "அங்கீகரிக்கப்பட்டது"),
        "rejected": ("ප්‍රතික්ෂේප කර ඇත", "நிராகரிக்கப்பட்டது"),
        "processing": ("සැකසෙමින් පවතී", "செயலாக்கத்தில்"),
        "dispatched": ("බෙදාහැරීමට පිටත් කර ඇත", "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது"),
        "shipped": ("බෙදාහැරීමට පිටත් කර ඇත", "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது"),
        "delivered": ("භාර දී ඇත", "வழங்கப்பட்டுள்ளது"),
        "cancelled": ("අවලංගු කර ඇත", "ரத்து செய்யப்பட்டது"),
    }
    for status, (sinhala, tamil) in expected.items():
        sinhala_message = order_status_sms("AT-2048", status, "Keep this reason.", "si")
        tamil_message = order_status_sms("AT-2048", status, "Keep this reason.", "ta")
        assert sinhala in sinhala_message
        assert tamil in tamil_message
        assert "Keep this reason." in sinhala_message
        assert "Keep this reason." in tamil_message


def test_campaign_sms_preserves_sinhala_url_for_new_products() -> None:
    url = "https://example.test/catalog?campaign=new_products"
    message = campaign_sms("new_products", url, "si")
    assert "නව නිෂ්පාදන පැමිණ ඇත" in message
    assert url in message


def test_campaign_sms_preserves_sinhala_url_for_offers() -> None:
    url = "https://example.test/catalog?campaign=offers"
    message = campaign_sms("offers", url, "si")
    assert "විශේෂ ප්‍රචාරණ දීමනා දැන් ඇත" in message
    assert url in message


def test_campaign_sms_preserves_tamil_url_for_new_products() -> None:
    url = "https://example.test/catalog?campaign=new_products"
    message = campaign_sms("new_products", url, "ta")
    assert "புதிய தயாரிப்புகள் வந்துள்ளன" in message
    assert url in message


def test_campaign_sms_preserves_tamil_url_for_offers() -> None:
    url = "https://example.test/catalog?campaign=offers"
    message = campaign_sms("offers", url, "ta")
    assert "சிறப்பு பிரச்சார சலுகைகள் இப்போது உள்ளன" in message
    assert url in message


def test_default_business_content_uses_practical_localized_terms() -> None:
    assert DEFAULT_LOCALIZED_CONTENT["payment_disclaimer"]["si"].startswith("ඇණවුම")
    assert DEFAULT_LOCALIZED_CONTENT["payment_disclaimer"]["ta"].startswith("ஆர்ட")
    assert "ව්‍යාපාරික" in DEFAULT_LOCALIZED_CONTENT["supplier_assurance_description"]["si"]
    assert "வணிக" in DEFAULT_LOCALIZED_CONTENT["supplier_assurance_description"]["ta"]
    assert (
        DEFAULT_LOCALIZED_CONTENT["warehouse_quality_message"]["ta"]
        == "ஒவ்வொரு தொகுதியின் காலாவதித் தேதியும் அனுப்புவதற்கு முன் சரிபார்க்கப்படுகிறது."
    )
    assert (
        DEFAULT_LOCALIZED_CONTENT["warehouse_quality_message"]["si"]
        == "සෑම තොග කාණ්ඩයකම කල් ඉකුත් වීමේ දිනය බෙදාහැරීමට පෙර පරීක්ෂා කරනු ලැබේ."
    )
    assert "காலாவதி நாளுக்காக" not in DEFAULT_LOCALIZED_CONTENT["warehouse_quality_message"]["ta"]
