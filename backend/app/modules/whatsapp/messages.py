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


# Channel-owned text. Positional locale order is fixed; all keys have all three translations.
_COPY = {
    "link_prompt": (
        "Open this link in the AlphaTrade Buyer portal to confirm your WhatsApp connection.",
        "உங்கள் WhatsApp இணைப்பை உறுதிப்படுத்த AlphaTrade வாங்குபவர் தளத்தில் இந்த இணைப்பைத் திறக்கவும்.",
        "ඔබේ WhatsApp සම්බන්ධතාව තහවුරු කිරීමට AlphaTrade ගැනුම්කරු ද්වාරයේ මෙම සබැඳිය විවෘත කරන්න.",
    ),
    "stop_ack": (
        "Your request to stop optional WhatsApp messages was received.",
        "விருப்ப WhatsApp செய்திகளை நிறுத்துவதற்கான உங்கள் கோரிக்கை பெறப்பட்டது.",
        "විකල්ප WhatsApp පණිවිඩ නැවැත්වීමට ඔබ කළ ඉල්ලීම ලැබුණි.",
    ),
    "welcome": (
        "Welcome to AlphaTrade. Choose an option.",
        "AlphaTrade உங்களை வரவேற்கிறது. ஒன்றைத் தேர்ந்தெடுக்கவும்.",
        "AlphaTrade වෙත සාදරයෙන් පිළිගනිමු. විකල්පයක් තෝරන්න.",
    ),
    "menu": ("Home", "முகப்பு", "මුල් පිටුව"),
    "choose": ("Choose", "தேர்ந்தெடு", "තෝරන්න"),
    "register": ("Register / sign in", "பதிவு / உள்நுழை", "ලියාපදිංචිය / පිවිසුම"),
    "link_account": ("Link account", "கணக்கை இணை", "ගිණුම සම්බන්ධ කරන්න"),
    "support": ("Talk to staff", "உதவி பெறுக", "කාර්ය මණ්ඩලය"),
    "handover_ack": (
        "Staff assistance requested. Automated shopping is paused.",
        "உதவி கோரப்பட்டது. தானியங்கி கொள்முதல் இடைநிறுத்தப்பட்டது.",
        "සහාය ඉල්ලා ඇත. ස්වයංක්‍රීය සාප්පු සේවය නවත්වා ඇත.",
    ),
    "unlink": ("Unlink", "இணைப்பை நீக்கு", "සබැඳිය ඉවත් කරන්න"),
    "unlink_ack": (
        "Unlink request received.",
        "இணைப்பு நீக்கக் கோரிக்கை பெறப்பட்டது.",
        "සබැඳිය ඉවත් කිරීමේ ඉල්ලීම ලැබිණි.",
    ),
    "browse": ("Browse", "பட்டியல்", "නාමාවලිය"),
    "orders": ("My orders", "எனது ஆர்டர்கள்", "මගේ ඇණවුම්"),
    "cart": ("Cart", "கூடை", "කාට් එක"),
    "more": ("More options", "மேலும்", "තවත් විකල්ප"),
    "back": ("Back", "பின்செல்", "ආපසු"),
    "next": ("Next", "அடுத்து", "ඊළඟ"),
    "categories": ("Categories", "வகைகள்", "කාණ්ඩ"),
    "products": ("All products", "எல்லாப் பொருட்கள்", "සියලු නිෂ්පාදන"),
    "search": ("Search", "தேடு", "සොයන්න"),
    "search_input": (
        "Enter a product name (1–80 characters).",
        "பொருளின் பெயரை உள்ளிடவும் (1–80 எழுத்துகள்).",
        "නිෂ්පාදන නම ලියන්න (අකුරු 1–80).",
    ),
    "language": ("Language", "மொழி", "භාෂාව"),
    "help": ("Help", "உதவி", "සහාය"),
    "guidance": (
        "Choose an option or send Home. Only the final confirmation button places an order.",
        "ஒன்றைத் தேர்ந்தெடுக்கவும் அல்லது முகப்பு என அனுப்பவும். இறுதி உறுதிப்படுத்தல் பொத்தான் மட்டுமே ஆர்டரைச் சமர்ப்பிக்கும்.",
        "විකල්පයක් තෝරන්න හෝ මුල් පිටුව යවන්න. ඇණවුම යවන්නේ අවසාන තහවුරු කිරීමේ බොත්තමෙන් පමණි.",
    ),
    "relink": (
        "Link your account or ask staff for help.",
        "உங்கள் கணக்கை இணைக்கவும் அல்லது உதவி பெறவும்.",
        "ගිණුම සම්බන්ධ කරන්න හෝ කාර්ය මණ්ඩල සහාය ගන්න.",
    ),
    "stale": (
        "This option is no longer current. Send Home to choose again.",
        "இந்தத் தேர்வு காலாவதியானது. மீண்டும் தேர்வு செய்ய முகப்பு என அனுப்பவும்.",
        "මෙම විකල්පය දැන් වලංගු නැත. නැවත තේරීමට මුල් පිටුව යවන්න.",
    ),
    "expired": (
        "This option expired. Send Home for new options.",
        "தேர்வின் காலம் முடிந்தது. புதிய தேர்வுகளுக்கு முகப்பு என அனுப்பவும்.",
        "විකල්පය කල් ඉකුත් වී ඇත. නව විකල්ප සඳහා මුල් පිටුව යවන්න.",
    ),
    "review_again": (
        "Your cart was kept. Open Cart and review current details before confirming again.",
        "கூடை தக்கவைக்கப்பட்டுள்ளது. கூடையைத் திறந்து தற்போதைய விவரங்களைச் சரிபார்க்கவும்.",
        "කාට් එක සුරැකී ඇත. නැවත තහවුරු කිරීමට පෙර කාට් එක විවෘත කර විස්තර බලන්න.",
    ),
    "quantity_error": (
        "Check the minimum, increment and maximum; your cart was not changed.",
        "குறைந்தபட்சம், படி மற்றும் அதிகபட்ச அளவைச் சரிபார்க்கவும்; கூடை மாறவில்லை.",
        "අවමය, පියවර හා උපරිමය පරීක්ෂා කරන්න; කාට් එක වෙනස් නොවීය.",
    ),
    "no_products": (
        "No matching products. Browse again.",
        "பொருந்தும் பொருட்கள் இல்லை. மீண்டும் பார்க்கவும்.",
        "ගැළපෙන නිෂ්පාදන නැත. නැවත බලන්න.",
    ),
    "stock_error": (
        "Stock changed. Review quantities in Cart.",
        "இருப்பு மாறியது. கூடையில் அளவுகளைச் சரிபார்க்கவும்.",
        "තොගය වෙනස් වී ඇත. කාට් එකේ ප්‍රමාණ බලන්න.",
    ),
    "price_error": (
        "Prices changed. Open Cart for a fresh quote.",
        "விலை மாறியது. புதிய விலைக்குக் கூடையைத் திறக்கவும்.",
        "මිල වෙනස් වී ඇත. නව මිල සඳහා කාට් එක බලන්න.",
    ),
    "paused": (
        "Ordering is temporarily unavailable. Keep your cart and try later.",
        "தற்போது ஆர்டர் செய்ய முடியாது. கூடையை வைத்திருந்து பிறகு முயலவும்.",
        "තාවකාලිකව ඇණවුම් කළ නොහැක. කාට් එක තබාගෙන පසුව උත්සාහ කරන්න.",
    ),
    "window": (
        "Send Home to start a new conversation.",
        "புதிய உரையாடலுக்கு முகப்பு என அனுப்பவும்.",
        "නව සංවාදයක් සඳහා මුල් පිටුව යවන්න.",
    ),
    "unknown": (
        "Check My orders before trying again; the outcome is not confirmed.",
        "முடிவு உறுதியாகவில்லை; மீண்டும் முயலும் முன் எனது ஆர்டர்கள் பார்க்கவும்.",
        "ප්‍රතිඵලය තහවුරු නැත; නැවත උත්සාහයට පෙර මගේ ඇණවුම් බලන්න.",
    ),
    "listed": ("Listed unit price", "பட்டியல் அலகு விலை", "ලැයිස්තු ඒකක මිල"),
    "pieces": ("pieces", "துண்டுகள்", "කැබලි"),
    "limits": ("Minimum / step / maximum", "குறைந்த / படி / அதிகபட்ச அளவு", "අවමය / පියවර / උපරිමය"),
    "available": ("Available", "கிடைக்கும்", "ලබා ගත හැක"),
    "unavailable": ("Unavailable", "கிடைக்காது", "ලබා ගත නොහැක"),
    "quantity": (
        "Enter the quantity as a whole number.",
        "அளவை முழு எண்ணாக உள்ளிடவும்.",
        "ප්‍රමාණය පූර්ණ සංඛ්‍යාවක් ලෙස ඇතුළත් කරන්න.",
    ),
    "empty_cart": ("Your cart is empty.", "உங்கள் கூடை காலியாக உள்ளது.", "ඔබේ කාට් එක හිස්ය."),
    "edit_line": ("Change a line", "வரியைத் திருத்து", "පේළිය වෙනස් කරන්න"),
    "set": ("Set quantity", "அளவை மாற்று", "ප්‍රමාණය සකසන්න"),
    "remove": ("Remove line", "வரியை நீக்கு", "පේළිය ඉවත් කරන්න"),
    "clear": ("Clear cart", "கூடையை காலிசெய்", "කාට් එක හිස් කරන්න"),
    "clear_review": (
        "Remove every item in this cart?",
        "கூடையில் உள்ள அனைத்தையும் அகற்றவா?",
        "කාට් එකේ සියලු දේ ඉවත් කරන්නද?",
    ),
    "apply_changes": ("Accept changes", "மாற்றங்களை ஏற்க", "වෙනස්කම් පිළිගන්න"),
    "changes": (
        "Proposed quantities (old → new; — means removed)",
        "பரிந்துரை (பழைய → புதிய; — நீக்கம்)",
        "යෝජිත ප්‍රමාණ (පෙර → නව; — ඉවත් කිරීම)",
    ),
    "checkout": ("Checkout", "ஆர்டர் மதிப்பாய்வு", "ඇණවුම සමාලෝචනය"),
    "total": ("Total", "மொத்தம்", "එකතුව"),
    "cancel": ("Cancel", "ரத்து செய்", "අවලංගු කරන්න"),
    "edit_details": ("Edit details", "விவரம் மாற்று", "විස්තර වෙනස් කරන්න"),
    "delivery_address": ("Delivery address", "விநியோக முகவரி", "බෙදාහැරීමේ ලිපිනය"),
    "billing_address": ("Billing address", "பில் முகவரி", "බිල්පත් ලිපිනය"),
    "payment_terms": ("Payment terms", "கட்டண விதிகள்", "ගෙවීම් කොන්දේසි"),
    "po_reference": ("PO reference", "கொள்முதல் குறிப்பு", "මිලදී ගැනීමේ යොමුව"),
    "requested_delivery_date": ("Delivery date", "விநியோக தேதி", "බෙදාහැරීමේ දිනය"),
    "notes": ("Notes", "குறிப்புகள்", "සටහන්"),
    "field_prompt": (
        "Enter a value, or send — to use the default / omit this field.",
        "விவரத்தை உள்ளிடவும் அல்லது இயல்புநிலையைப் பயன்படுத்த — என அனுப்பவும்.",
        "අගයක් යොදන්න, නැතහොත් පෙරනිමිය භාවිතයට / හිස් කිරීමට — යවන්න.",
    ),
    "profile": ("profile", "சுயவிவரம்", "පැතිකඩ"),
    "entered": ("entered", "உள்ளிட்டது", "ඇතුළත් කළ"),
    "confirm": ("Confirm order", "உறுதிசெய்", "තහවුරු කරන්න"),
    "approval": (
        "Confirm to submit for approval. This is not an approved order.",
        "ஒப்புதலுக்கு அனுப்ப உறுதிசெய்யவும். இன்னும் ஒப்புதல் அளிக்கப்படவில்லை.",
        "අනුමැතිය සඳහා යැවීමට තහවුරු කරන්න. මෙය අනුමත ඇණවුමක් නොවේ.",
    ),
    "submitted": ("Submitted for approval", "ஒப்புதலுக்குச் சமர்ப்பிக்கப்பட்டது", "අනුමැතියට යවා ඇත"),
    "need_recipient": (
        "Save your full name in your buyer profile before ordering here.",
        "இங்கு ஆர்டர் செய்வதற்கு முன் உங்கள் முழுப் பெயரை வாங்குபவர் சுயவிவரத்தில் சேமிக்கவும்.",
        "මෙහි ඇණවුම් කිරීමට පෙර ඔබේ ගැනුම්කරු පැතිකඩේ සම්පූර්ණ නම සුරකින්න.",
    ),
    "need_address": (
        "Enter delivery and billing addresses, then review again.",
        "விநியோக மற்றும் பில் முகவரிகளை உள்ளிட்டு மீண்டும் பார்க்கவும்.",
        "බෙදාහැරීමේ සහ බිල්පත් ලිපින යොදා නැවත බලන්න.",
    ),
    "future_date": (
        "Use today or a future date (YYYY-MM-DD).",
        "இன்று அல்லது பின்னர் வரும் தேதியை உள்ளிடவும் (YYYY-MM-DD).",
        "අද හෝ ඉදිරි දිනයක් යොදන්න (YYYY-MM-DD).",
    ),
    "chat_fallback": (
        "The form is unavailable. Choose Checkout to review in chat; your cart is kept.",
        "படிவத்தைத் திறக்க முடியவில்லை. கூடையை வைத்துள்ளோம். உரையாடலில் மதிப்பாய்வு செய்ய ஆர்டர் மதிப்பாய்வு என்பதைத் தேர்ந்தெடுக்கவும்.",
        "පෝරමය විවෘත කළ නොහැක. කාට් එක සුරැකී ඇත. සංවාදයේ සමාලෝචනයට ඇණවුම සමාලෝචනය තෝරන්න.",
    ),
    "flow": ("Checkout form", "ஆர்டர் படிவம்", "ඇණවුම් පෝරමය"),
    "portal": (
        "Open the Buyer portal to review your cart.",
        "கூடையைச் சரிபார்க்க வாங்குபவர் தளத்தைத் திறக்கவும்.",
        "කාට් එක බැලීමට ගැනුම්කරු ද්වාරය විවෘත කරන්න.",
    ),
}

_ERROR_KEYS = {
    "REQUESTED_DELIVERY_DATE_IN_PAST": "future_date",
    "WHATSAPP_RECIPIENT_REQUIRED": "need_recipient",
    "WHATSAPP_DELIVERY_ADDRESS_REQUIRED": "need_address",
    "WHATSAPP_LINK_UNAVAILABLE": "relink",
    "WA_ACTION_STALE": "stale",
    "WA_ACTION_EXPIRED": "expired",
    "WHATSAPP_CART_REVIEW_REQUIRED": "review_again",
    "WHATSAPP_CHECKOUT_STALE": "review_again",
    "DRAFT_VERSION_CONFLICT": "review_again",
    "QUANTITY_INVALID": "quantity_error",
    "PRODUCT_NOT_FOUND": "no_products",
    "PRICE_CHANGED": "price_error",
    "INSUFFICIENT_STOCK": "stock_error",
    "BUYER_MAINTENANCE_MODE": "paused",
    "WA_SERVICE_WINDOW_CLOSED": "window",
    "WA_CONSENT_VERSION_CONFLICT": "stale",
    "WA_INBOX_VERSION_CONFLICT": "stale",
    "WA_UNKNOWN_OUTCOME": "unknown",
    "WA_TEMPLATE_UNAVAILABLE": "paused",
    "INVALID_CURSOR": "stale",
    "Invalid catalog cursor": "stale",
    "CATALOG_PRICE_CONTEXT_CHANGED": "stale",
    "CATALOG_CURSOR_EXPIRED": "expired",
    "Product not found": "no_products",
}
LANGUAGES = {"en": "English", "ta": "தமிழ்", "si": "සිංහල"}


def text(locale: str, key: str) -> str:
    return _COPY[key][tuple(LANGUAGES).index(locale)]


def error_key(detail: object) -> str:
    code = detail.get("code") if isinstance(detail, dict) else detail
    return _ERROR_KEYS.get(code, "review_again") if isinstance(code, str) else "review_again"


def portal_origin(config) -> str:
    from urllib.parse import urlsplit

    url = urlsplit(config.buyer_portal_url)
    if (
        url.scheme == "https"
        and url.netloc == config.base_domain
        and url.path in ("", "/")
        and not (url.query or url.fragment)
    ):
        return f"https://{url.netloc}"
    return ""


def validate_public_reply(conversation, payload, config) -> bool:
    """A link-free job may carry only a finite public menu; never account or catalog data."""
    from .schemas import ListMessage, TextMessage

    locale = conversation.locale
    origin = portal_origin(config)
    if isinstance(payload, TextMessage):
        allowed = {text(locale, k) for k in ("guidance", "stale", "expired", "relink", "paused")}
        if origin:
            allowed.add(f"{text(locale, 'register')}\n{origin}/")
        return payload.body in allowed
    if isinstance(payload, ListMessage):
        labels = tuple(row.title for row in payload.rows)
        return (
            not any(row.description for row in payload.rows)
            and payload.button == text(locale, "choose")
            and payload.title == text(locale, "menu")
            and (
                (
                    payload.body in {text(locale, k) for k in ("welcome", "guidance", "relink")}
                    and labels
                    == tuple(
                        text(locale, k)[:24]
                        for k in ("register", "link_account", "support", "language")
                    )
                )
                or (
                    payload.body == text(locale, "language") and labels == tuple(LANGUAGES.values())
                )
            )
        )
    return False
