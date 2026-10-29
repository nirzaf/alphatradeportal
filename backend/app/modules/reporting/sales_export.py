"""Bounded CSV v1. Formula prefixes are neutralized on untrusted text cells.

Protection is for initial spreadsheet import. Re-saving CSV can discard the
apostrophe prefix; no universal spreadsheet round-trip safety is claimed.
"""

import csv
import io
import unicodedata

from fastapi import HTTPException

from app.modules.reporting.sales_schemas import SalesOrderReport, SalesReport

MAX_EXPORT_ROWS = 10000
MAX_EXPORT_BYTES = 8 * 1024 * 1024
TEXT_COLUMNS = {
    "staff_name",
    "account_status",
    "order_number",
    "segment_key",
    "segment_label",
    "sales_attribution_source",
    "business_name",
    "status",
}
METRIC_COLUMNS = [
    "order_count",
    "delivered_order_count",
    "ordered_value",
    "commercial_order_value",
    "ordered_selling_units",
    "ordered_base_pieces",
    "known_ordered_base_pieces",
    "delivered_value",
    "value_reductions",
    "net_sales_value",
    "known_net_sales_value",
    "net_base_pieces",
    "known_net_base_pieces",
]
QUALITY_COLUMNS = [
    "value_complete",
    "quantity_complete",
    "unknown_fulfillment_line_count",
    "unknown_piece_composition_line_count",
    "undated_delivered_order_count",
    "duplicate_delivery_history_order_count",
    "historical_unassigned_order_count",
]
METADATA_COLUMNS = [
    "format_version",
    "generated_at_utc",
    "timezone",
    "date_from",
    "date_to",
    "basis",
    "currency",
    "quantity_unit",
]


def safe_text(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value)
    candidate = normalized.lstrip()
    while candidate and (
        unicodedata.category(candidate[0]).startswith("C") or candidate[0].isspace()
    ):
        candidate = candidate[1:].lstrip()
    return "'" + value if candidate.startswith(("=", "+", "-", "@")) else value


def serialize_csv(
    report: SalesReport | SalesOrderReport,
    *,
    orders: bool = False,
    include_buyer_identity: bool = False,
) -> bytes:
    if report.total_count > MAX_EXPORT_ROWS or len(report.rows) > MAX_EXPORT_ROWS:
        raise HTTPException(413, "REPORT_EXPORT_TOO_LARGE")
    identities = ["sales_owner_id", "staff_name", "account_status"]
    if orders:
        identities = [
            "order_id",
            "order_number",
            "status",
            "event_at",
            *identities,
            "sales_attribution_source",
            "segment_key",
            "segment_label",
        ]
        if include_buyer_identity:
            identities += ["buyer_id", "business_name"]
    columns = METADATA_COLUMNS + identities + METRIC_COLUMNS + QUALITY_COLUMNS
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=columns, lineterminator="\r\n")
    writer.writeheader()
    metadata = {
        "format_version": "1",
        "generated_at_utc": report.as_of_utc.isoformat(),
        "timezone": report.period.timezone,
        "date_from": report.period.date_from.isoformat(),
        "date_to": report.period.date_to.isoformat(),
        "basis": report.basis,
        "currency": report.currency,
        "quantity_unit": "base_pieces",
    }
    byte_count = len(buffer.getvalue().encode("utf-8"))
    if byte_count > MAX_EXPORT_BYTES:
        raise HTTPException(413, "REPORT_EXPORT_TOO_LARGE")
    for row in report.rows:
        start = buffer.tell()
        values = row.model_dump(mode="json")
        values.update(values.pop("coverage"))
        writer.writerow(
            {
                key: safe_text(str(values[key]))
                if key in TEXT_COLUMNS and values.get(key) is not None
                else values.get(key)
                for key in columns
                if key not in METADATA_COLUMNS
            }
            | metadata
        )
        buffer.seek(start)
        byte_count += len(buffer.read().encode("utf-8"))
        if byte_count > MAX_EXPORT_BYTES:
            raise HTTPException(413, "REPORT_EXPORT_TOO_LARGE")
    return buffer.getvalue().encode("utf-8")
