"""High-quality PDF invoice generator for approved Alpha Trade orders using ReportLab."""

import io
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from html import escape
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.platypus import (
    Image as ReportLabImage,
)

BRAND_PRIMARY = colors.HexColor("#0F172A")  # Deep Navy / Slate
BRAND_ACCENT = colors.HexColor("#1E293B")  # Slate 800
BRAND_HIGHLIGHT = colors.HexColor("#DC2626")  # Alpha Red Accent
BRAND_MUTED = colors.HexColor("#64748B")  # Slate 500
BRAND_BG_LIGHT = colors.HexColor("#F8FAFC")  # Slate 50
BRAND_BORDER = colors.HexColor("#E2E8F0")  # Slate 200
BRAND_SUCCESS = colors.HexColor("#059669")  # Emerald 600

INVOICE_LOGO_PATH = Path(__file__).resolve().parents[2] / "assets" / "atc-logo-transparent.png"
LEGACY_INVOICE_EMAIL = "mail@quadrate.lk"
LEGACY_ALPHA_INVOICE_EMAIL = "mail@alphatradecentre.com"
OFFICIAL_INVOICE_EMAIL = "contact@alphatradecentre.com"
OFFICIAL_INVOICE_ADDRESS = "No.32 MAIN STREET KURUNEGALA"
DEFAULT_COMPANY_INFO = {
    "name": "ALPHA TRADE CENTRE (PVT) LTD",
    "tagline": "Wholesale Trade & Distribution Platform",
    "address": OFFICIAL_INVOICE_ADDRESS,
    "email": OFFICIAL_INVOICE_EMAIL,
    "support": "support@alphatrade.lk",
    "phone": "+94 11 234 5678",
    "reg_no": "PV-00239481",
}
INVOICE_PRICE_UNIT_LABELS = {
    "each": "Each",
    "10pc": "10 pcs",
    "12pc": "12 pcs",
    "24pc": "24 pcs",
    "40pc": "40 pcs",
    "60pc": "60 pcs",
    "pcs": "Pieces",
    "card": "Card",
    "case": "Case",
    "box": "Box",
    "bottle": "Bottle",
    "pack": "Pack",
    "bundle": "Bundle",
    "custom": "Custom",
}


@dataclass(frozen=True, slots=True)
class InvoiceOrderSnapshot:
    """Pickle-safe order values passed to the media worker's process pool."""

    order_number: str
    created_at: datetime | date | str
    status: str
    currency: str
    total_amount: Decimal | str | int | float
    business_name: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    delivery_address: str | None = None
    billing_address: str | None = None
    po_reference: str | None = None
    payment_terms: str | None = None
    item_count: int = 0


@dataclass(frozen=True, slots=True)
class InvoiceItemSnapshot:
    """Pickle-safe line-item values passed to the media worker."""

    product_id: int | None
    product_name: str | None
    sku: str | None
    pack: str | None
    quantity: int
    unit_price: Decimal | str | int | float
    price_unit: str | None = None
    pieces_per_unit: int | None = None
    custom_unit_label: str | None = None
    line_total: Decimal | str | int | float | None = None


def invoice_render_inputs(
    order: Any, items: list[Any]
) -> tuple[InvoiceOrderSnapshot, tuple[InvoiceItemSnapshot, ...]]:
    """Copy ORM values into immutable DTOs before process-pool rendering."""
    order_snapshot = InvoiceOrderSnapshot(
        order_number=str(getattr(order, "order_number", "")),
        created_at=getattr(order, "created_at", ""),
        status=str(getattr(order, "status", "approved")),
        currency=str(getattr(order, "currency", "LKR")),
        total_amount=getattr(order, "total_amount", 0),
        business_name=getattr(order, "business_name", None),
        contact_name=getattr(order, "contact_name", None),
        phone=getattr(order, "phone", None),
        delivery_address=getattr(order, "delivery_address", None),
        billing_address=getattr(order, "billing_address", None),
        po_reference=getattr(order, "po_reference", None),
        payment_terms=getattr(order, "payment_terms", None),
        item_count=int(getattr(order, "item_count", len(items)) or 0),
    )
    item_snapshots = tuple(
        InvoiceItemSnapshot(
            product_id=getattr(item, "product_id", None),
            product_name=getattr(item, "product_name", None),
            sku=getattr(item, "sku", None),
            pack=getattr(item, "pack", None),
            quantity=int(getattr(item, "quantity", 1) or 1),
            unit_price=getattr(item, "unit_price", 0),
            price_unit=getattr(item, "price_unit", None),
            pieces_per_unit=getattr(item, "pieces_per_unit", None),
            custom_unit_label=getattr(item, "custom_unit_label", None),
            line_total=getattr(item, "line_total", None),
        )
        for item in items
    )
    return order_snapshot, item_snapshots


def _invoice_selling_unit_label(
    price_unit: str | None, pieces_per_unit: int | None, custom_unit_label: str | None
) -> str | None:
    if not isinstance(price_unit, str):
        return None
    if price_unit == "each":
        return "Each"
    count = pieces_per_unit
    if count is None:
        count = {"10pc": 10, "12pc": 12, "24pc": 24, "40pc": 40, "60pc": 60}.get(price_unit)
    if price_unit == "pcs":
        return f"{count} pcs" if count is not None else "Pieces"
    if price_unit == "custom":
        label = escape(custom_unit_label or "Custom", quote=True)
    else:
        label = INVOICE_PRICE_UNIT_LABELS.get(price_unit)
    if label is None:
        return None
    if price_unit in {"10pc", "12pc", "24pc", "40pc", "60pc"}:
        return label
    if count is None:
        return label
    return f"{label} ({count} {'pc' if count == 1 else 'pcs'})"


def _sanitize_invoice_company_info(company_info: dict[str, str] | None) -> dict[str, str]:
    """Return invoice branding without the retired Quadrate contact address."""
    company = {**DEFAULT_COMPANY_INFO, **(company_info or {})}
    for key, value in company.items():
        if not isinstance(value, str):
            company[key] = str(value)
            continue
        company[key] = re.sub(
            f"{re.escape(LEGACY_INVOICE_EMAIL)}|{re.escape(LEGACY_ALPHA_INVOICE_EMAIL)}",
            OFFICIAL_INVOICE_EMAIL,
            value,
            flags=re.IGNORECASE,
        )

    if not company.get("email", "").strip():
        company["email"] = OFFICIAL_INVOICE_EMAIL
    return company


def _invoice_logo() -> ReportLabImage | None:
    """Load the bundled official logo when the backend asset is available."""
    if not INVOICE_LOGO_PATH.is_file():
        return None
    return ReportLabImage(
        str(INVOICE_LOGO_PATH),
        width=18 * mm,
        height=18 * mm,
        hAlign="LEFT",
    )


def format_currency_lkr(value: Decimal | float | int | str) -> str:
    try:
        val = Decimal(str(value))
        return f"Rs. {val:,.2f}"
    except Exception:
        return f"Rs. {value}"


def generate_order_invoice_pdf(
    order: Any,
    items: list[Any],
    company_info: dict[str, str] | None = None,
) -> bytes:
    """Generate a high-resolution, printable PDF invoice buffer for an approved order."""
    buffer = io.BytesIO()

    # Document Setup (A4 size with 15mm margins)
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"Invoice_{order.order_number}",
        author="Alpha Trade Centre",
    )

    styles = getSampleStyleSheet()

    # Custom typography styles
    style_title = ParagraphStyle(
        "InvoiceTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=20,
        leading=24,
        textColor=BRAND_PRIMARY,
    )

    style_kicker = ParagraphStyle(
        "InvoiceKicker",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=9,
        leading=11,
        textColor=BRAND_HIGHLIGHT,
        textTransform="uppercase",
    )

    style_company_name = ParagraphStyle(
        "CompanyName",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=12,
        leading=15,
        textColor=BRAND_PRIMARY,
    )

    style_normal = ParagraphStyle(
        "BodyTextCustom",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11.5,
        textColor=BRAND_ACCENT,
    )

    style_muted = ParagraphStyle(
        "BodyMuted",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=10.5,
        textColor=BRAND_MUTED,
    )

    style_bold = ParagraphStyle(
        "BodyBold",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=11.5,
        textColor=BRAND_PRIMARY,
    )

    style_header_label = ParagraphStyle(
        "HeaderLabel",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
        textColor=BRAND_MUTED,
    )

    style_th = ParagraphStyle(
        "TableHeader",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
        textColor=colors.white,
        alignment=0,
    )

    style_th_right = ParagraphStyle(
        "TableHeaderRight",
        parent=style_th,
        alignment=2,
    )

    style_cell_left = ParagraphStyle(
        "CellLeft",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=10.5,
        textColor=BRAND_ACCENT,
    )

    style_cell_bold_left = ParagraphStyle(
        "CellBoldLeft",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10.5,
        textColor=BRAND_PRIMARY,
    )

    style_cell_right = ParagraphStyle(
        "CellRight",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=10.5,
        textColor=BRAND_ACCENT,
        alignment=2,
    )

    style_cell_bold_right = ParagraphStyle(
        "CellBoldRight",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10.5,
        textColor=BRAND_PRIMARY,
        alignment=2,
    )

    story = []

    # 1. Header Section: Company info (Left) + Invoice Info (Right)
    company = _sanitize_invoice_company_info(company_info)

    order_date_str = (
        order.created_at.strftime("%B %d, %Y")
        if hasattr(order.created_at, "strftime")
        else str(order.created_at)[:10]
    )

    status_str = getattr(order, "status", "approved").upper()

    company_details = [
        Paragraph(company["name"], style_company_name),
        Paragraph(company["tagline"], style_muted),
        Paragraph(company["address"], style_muted),
        Paragraph(f"Phone: {company['phone']}", style_muted),
        Paragraph(f"Business Reg: {company['reg_no']}", style_muted),
        Paragraph(f"Email: {company['email']}", style_muted),
    ]

    logo = _invoice_logo()
    if logo is not None:
        company_cell = Table(
            [[logo, company_details]],
            colWidths=[22 * mm, 78 * mm],
        )
        company_cell.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
    else:
        company_cell = company_details

    invoice_meta_cell = [
        Paragraph("TAX INVOICE", style_kicker),
        Paragraph(f"#{order.order_number}", style_title),
        Spacer(1, 4),
        Paragraph(f"<b>Issue Date:</b> {order_date_str}", style_normal),
        Paragraph(
            f"<b>Status:</b> <font color='{BRAND_SUCCESS.hexval()}'><b>{status_str}</b></font>",
            style_normal,
        ),
        Paragraph(f"<b>Currency:</b> {getattr(order, 'currency', 'LKR')}", style_normal),
    ]

    header_table = Table(
        [[company_cell, invoice_meta_cell]],
        colWidths=[100 * mm, 80 * mm],
    )
    header_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    story.append(header_table)
    story.append(Spacer(1, 12))
    story.append(
        HRFlowable(width="100%", thickness=1.5, color=BRAND_PRIMARY, spaceBefore=2, spaceAfter=12)
    )

    # 2. Buyer & Order Snapshot Section
    business_name = getattr(order, "business_name", None) or "Valued Trade Partner"
    contact_name = getattr(order, "contact_name", None) or "Purchasing Department"
    phone = getattr(order, "phone", None) or "—"
    delivery_address = getattr(order, "delivery_address", None) or "Standard Delivery Location"
    billing_address = getattr(order, "billing_address", None) or delivery_address
    po_reference = getattr(order, "po_reference", None) or "—"
    payment_terms = getattr(order, "payment_terms", None) or "Standard Trade Terms (Net 30)"

    buyer_info = [
        Paragraph("BILLED & DELIVERED TO", style_header_label),
        Spacer(1, 3),
        Paragraph(f"<b>{business_name}</b>", style_bold),
        Paragraph(f"Attn: {contact_name}", style_normal),
        Paragraph(f"Phone: {phone}", style_normal),
        Paragraph(f"Delivery: {delivery_address}", style_normal),
        Paragraph(f"Billing: {billing_address}", style_normal),
    ]

    order_details = [
        Paragraph("ORDER REFERENCES", style_header_label),
        Spacer(1, 3),
        Paragraph(f"<b>Order Number:</b> {order.order_number}", style_normal),
        Paragraph(f"<b>PO Reference:</b> {po_reference}", style_normal),
        Paragraph(f"<b>Payment Terms:</b> {payment_terms}", style_normal),
        Paragraph(f"<b>Total Items:</b> {getattr(order, 'item_count', len(items))}", style_normal),
        Paragraph("<b>Delivery Mode:</b> Verified Commercial Dispatch", style_normal),
    ]

    info_table = Table(
        [[buyer_info, order_details]],
        colWidths=[95 * mm, 85 * mm],
    )
    info_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, -1), BRAND_BG_LIGHT),
                ("BOX", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(info_table)
    story.append(Spacer(1, 14))

    # 3. Itemized Line Items Table
    table_headers = [
        Paragraph("#", style_th),
        Paragraph("Product Description / SKU", style_th),
        Paragraph("Pack Size", style_th),
        Paragraph("Quantity", style_th_right),
        Paragraph("Unit Price", style_th_right),
        Paragraph("Line Total", style_th_right),
    ]

    table_data = [table_headers]

    subtotal = Decimal("0.00")
    for idx, item in enumerate(items, start=1):
        name = getattr(item, "product_name", None) or getattr(item, "name", None) or "Product"
        sku = getattr(item, "sku", None) or f"SKU-{getattr(item, 'product_id', idx)}"
        pack = getattr(item, "pack", None) or "—"
        qty = int(getattr(item, "quantity", 1))
        unit_price = Decimal(str(getattr(item, "unit_price", 0)))
        price_unit = getattr(item, "price_unit", None)
        unit_label = _invoice_selling_unit_label(
            price_unit,
            getattr(item, "pieces_per_unit", None),
            getattr(item, "custom_unit_label", None),
        )
        persisted_line_total = getattr(item, "line_total", None)
        line_total = Decimal(
            str(persisted_line_total if persisted_line_total is not None else unit_price * qty)
        )
        subtotal += line_total

        desc_paragraph = [
            Paragraph(f"<b>{name}</b>", style_cell_bold_left),
            Paragraph(f"<font color='{BRAND_MUTED.hexval()}'>SKU: {sku}</font>", style_cell_left),
        ]

        row = [
            Paragraph(str(idx), style_cell_left),
            desc_paragraph,
            Paragraph(pack, style_cell_left),
            Paragraph(f"{qty:,}", style_cell_bold_right),
            Paragraph(
                f"{format_currency_lkr(unit_price)} / {unit_label}"
                if unit_label
                else format_currency_lkr(unit_price),
                style_cell_right,
            ),
            Paragraph(format_currency_lkr(line_total), style_cell_bold_right),
        ]
        table_data.append(row)

    col_widths = [10 * mm, 72 * mm, 28 * mm, 20 * mm, 25 * mm, 25 * mm]
    items_table = Table(table_data, colWidths=col_widths, repeatRows=1)

    items_table_style = [
        ("BACKGROUND", (0, 0), (-1, 0), BRAND_PRIMARY),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("BOX", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
    ]

    # Alternating row background
    for r in range(1, len(table_data)):
        if r % 2 == 0:
            items_table_style.append(("BACKGROUND", (0, r), (-1, r), BRAND_BG_LIGHT))

    items_table.setStyle(TableStyle(items_table_style))
    story.append(items_table)
    story.append(Spacer(1, 10))

    # 4. Financial Summary Block (Subtotal, Tax, Grand Total)
    grand_total = Decimal(str(getattr(order, "total_amount", subtotal)))

    summary_data = [
        [
            Paragraph("Subtotal:", style_cell_bold_left),
            Paragraph(format_currency_lkr(subtotal), style_cell_bold_right),
        ],
        [
            Paragraph("Taxes / Value Added:", style_cell_left),
            Paragraph("Included", style_cell_right),
        ],
        [
            Paragraph("Shipping & Handling:", style_cell_left),
            Paragraph("Rs. 0.00 (Standard)", style_cell_right),
        ],
        [
            Paragraph("<b>Grand Total:</b>", style_bold),
            Paragraph(f"<b>{format_currency_lkr(grand_total)}</b>", style_bold),
        ],
    ]

    summary_table = Table(summary_data, colWidths=[40 * mm, 35 * mm])
    summary_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("BACKGROUND", (0, 0), (-1, 2), BRAND_BG_LIGHT),
                ("BACKGROUND", (0, 3), (-1, 3), colors.HexColor("#E2E8F0")),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("BOX", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
            ]
        )
    )

    # Place summary on right side
    outer_summary = Table(
        [
            [
                Paragraph(
                    "<b>Payment Instructions:</b><br/>Please reference order number <b>"
                    + order.order_number
                    + "</b> upon bank settlement.<br/>All bank transfers must be credited within the agreed credit term.",
                    style_muted,
                ),
                summary_table,
            ]
        ],
        colWidths=[105 * mm, 75 * mm],
    )
    outer_summary.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )

    story.append(KeepTogether([outer_summary, Spacer(1, 16)]))

    # 5. Professional Footer & Legal Terms
    footer_text = [
        Paragraph(
            "Thank you for choosing Alpha Trade Centre. This is an electronically generated tax invoice requiring no physical signature.",
            style_muted,
        ),
        Paragraph(
            "Goods once sold are covered under standard manufacturer guarantee. For disputes or queries, contact <b>support@alphatrade.lk</b> within 48 hours of dispatch.",
            style_muted,
        ),
        Paragraph(
            "Secure 7-day direct verification document issued under Alpha Trade B2B Platform.",
            style_muted,
        ),
    ]

    footer_table = Table([[footer_text]], colWidths=[180 * mm])
    footer_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, -1), BRAND_BG_LIGHT),
                ("BOX", (0, 0), (-1, -1), 0.5, BRAND_BORDER),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(footer_table)

    # Build the document
    doc.build(story)
    pdf_bytes = buffer.getvalue()
    buffer.close()
    return pdf_bytes
