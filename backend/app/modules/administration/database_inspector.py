"""Allowlisted, read-only production record inspection for Super Admin operators."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import String, cast, func, or_, select, text

from app.modules.administration.runtime_settings import SystemSetting
from app.modules.buyers.public import User
from app.modules.catalog.public import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
)
from app.modules.inventory.public import StockAdjustment
from app.modules.media.public import MediaAsset
from app.modules.notifications.public import EmailOutbox, Notification
from app.modules.orders.public import Order, OrderItem, OrderStatusHistory
from app.modules.reporting.public import RetentionSnapshot
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.database.database import engine
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.observability.audit import AuditEvent

MAX_VALUE_LENGTH = 2_000
SENSITIVE_FRAGMENTS = (
    "password",
    "token",
    "secret",
    "credential",
    "authorization",
    "cookie",
    "otp",
    "private_key",
    "api_key",
)


@dataclass(frozen=True)
class EntityDefinition:
    key: str
    model: type
    fields: tuple[str, ...]
    search_fields: tuple[str, ...]
    filter_fields: tuple[str, ...]
    sort_fields: tuple[str, ...]
    default_sort: str
    actions: tuple[str, ...] = ()
    explicitly_redacted_fields: tuple[str, ...] = ()


def _definition(
    key: str,
    model: type,
    fields: tuple[str, ...],
    *,
    search: tuple[str, ...] = (),
    filters: tuple[str, ...] = (),
    sorts: tuple[str, ...] = (),
    default_sort: str = "id",
    actions: tuple[str, ...] = (),
    redacted: tuple[str, ...] = (),
) -> EntityDefinition:
    return EntityDefinition(
        key, model, fields, search, filters, sorts or fields, default_sort, actions, redacted
    )


ENTITY_REGISTRY: dict[str, EntityDefinition] = {
    "users": _definition(
        "users",
        User,
        (
            "id",
            "business_name",
            "contact_name",
            "email",
            "phone",
            "role",
            "status",
            "language_preference",
            "district",
            "business_type",
            "created_at",
            "last_active_at",
        ),
        search=("business_name", "contact_name", "email", "phone"),
        filters=("role", "status", "district", "business_type"),
        sorts=("id", "business_name", "role", "status", "created_at", "last_active_at"),
        default_sort="created_at",
        actions=("manage_users",),
    ),
    "products": _definition(
        "products",
        Product,
        (
            "id",
            "sku",
            "name",
            "category",
            "pack",
            "price",
            "old_price",
            "stock",
            "reserved_stock",
            "order_increment",
            "max_quantity",
            "low_stock_threshold",
            "badge",
            "minimum_order",
            "featured_rank",
            "active",
            "created_at",
        ),
        search=("sku", "name", "category"),
        filters=("category", "active", "badge"),
        sorts=("id", "sku", "name", "category", "price", "stock", "active", "created_at"),
        default_sort="created_at",
        actions=("manage_catalog",),
    ),
    "product_categories": _definition(
        "product_categories",
        ProductCategory,
        ("id", "name", "sort_order", "active", "created_at"),
        search=("name",),
        filters=("active",),
        sorts=("id", "name", "sort_order", "active", "created_at"),
        default_sort="sort_order",
        actions=("manage_catalog",),
    ),
    "product_images": _definition(
        "product_images",
        ProductImage,
        ("id", "product_id", "url", "position", "created_at"),
        search=("url",),
        filters=("product_id",),
        sorts=("id", "product_id", "position", "created_at"),
        default_sort="created_at",
        actions=("manage_catalog",),
    ),
    "orders": _definition(
        "orders",
        Order,
        (
            "id",
            "order_number",
            "buyer_id",
            "total_amount",
            "status",
            "item_count",
            "business_name",
            "contact_name",
            "phone",
            "currency",
            "po_reference",
            "payment_terms",
            "requested_delivery_date",
            "carrier",
            "tracking_reference",
            "created_at",
        ),
        search=(
            "order_number",
            "business_name",
            "contact_name",
            "phone",
            "po_reference",
            "tracking_reference",
        ),
        filters=("status", "buyer_id", "currency"),
        sorts=("id", "order_number", "buyer_id", "total_amount", "status", "created_at"),
        default_sort="created_at",
        actions=("manage_orders",),
    ),
    "order_items": _definition(
        "order_items",
        OrderItem,
        (
            "id",
            "order_id",
            "product_id",
            "quantity",
            "unit_price",
            "sku",
            "product_name",
            "pack",
            "original_price",
            "line_total",
            "fulfilled_quantity",
        ),
        search=("sku", "product_name"),
        filters=("order_id", "product_id"),
        sorts=("id", "order_id", "product_id", "quantity", "line_total"),
        default_sort="id",
        actions=("manage_orders",),
    ),
    "order_status_history": _definition(
        "order_status_history",
        OrderStatusHistory,
        (
            "id",
            "order_id",
            "from_status",
            "to_status",
            "actor_id",
            "actor_role",
            "reason",
            "request_id",
            "created_at",
        ),
        search=("reason", "request_id"),
        filters=("order_id", "to_status", "actor_id", "actor_role"),
        sorts=("id", "order_id", "to_status", "actor_id", "created_at"),
        default_sort="created_at",
        actions=("manage_orders",),
    ),
    "stock_adjustments": _definition(
        "stock_adjustments",
        StockAdjustment,
        ("id", "product_id", "delta", "reason_code", "actor_id", "notes", "created_at"),
        search=("reason_code", "notes"),
        filters=("product_id", "reason_code", "actor_id"),
        sorts=("id", "product_id", "delta", "reason_code", "created_at"),
        default_sort="created_at",
        actions=("manage_catalog",),
    ),
    "notifications": _definition(
        "notifications",
        Notification,
        (
            "id",
            "user_id",
            "type",
            "title",
            "body",
            "entity_type",
            "entity_id",
            "read_at",
            "created_at",
        ),
        search=("title", "body", "entity_id"),
        filters=("user_id", "type", "entity_type"),
        sorts=("id", "user_id", "type", "read_at", "created_at"),
        default_sort="created_at",
    ),
    "email_outbox": _definition(
        "email_outbox",
        EmailOutbox,
        (
            "id",
            "template",
            "recipient",
            "status",
            "retry_count",
            "last_error",
            "next_attempt_at",
            "entity_type",
            "entity_id",
            "created_at",
            "sent_at",
        ),
        search=("template", "recipient", "last_error", "entity_id"),
        filters=("status", "template", "entity_type"),
        sorts=(
            "id",
            "template",
            "status",
            "retry_count",
            "next_attempt_at",
            "created_at",
            "sent_at",
        ),
        default_sort="created_at",
        actions=("retry_outbox",),
    ),
    "image_enhancements": _definition(
        "image_enhancements",
        ProductImageEnhancement,
        (
            "id",
            "product_image_id",
            "status",
            "optimized_url",
            "candidate_url",
            "model",
            "prompt_version",
            "width",
            "height",
            "mime_type",
            "attempts",
            "next_attempt_at",
            "leased_until",
            "last_error",
            "created_at",
            "updated_at",
            "processed_at",
            "reviewed_at",
            "reviewed_by",
        ),
        search=("model", "prompt_version", "last_error"),
        filters=("product_image_id", "status", "model", "reviewed_by"),
        sorts=("id", "product_image_id", "status", "attempts", "created_at", "updated_at"),
        default_sort="updated_at",
        actions=("reprocess_images",),
    ),
    "image_jobs": _definition(
        "image_jobs",
        ProductImageJob,
        (
            "id",
            "enhancement_id",
            "status",
            "available_at",
            "locked_until",
            "attempts",
            "last_error",
            "created_at",
            "updated_at",
        ),
        search=("last_error",),
        filters=("enhancement_id", "status"),
        sorts=(
            "id",
            "enhancement_id",
            "status",
            "available_at",
            "attempts",
            "created_at",
            "updated_at",
        ),
        default_sort="updated_at",
        actions=("reprocess_images",),
    ),
    "media_assets": _definition(
        "media_assets",
        MediaAsset,
        (
            "id",
            "filename",
            "mime_type",
            "size_bytes",
            "width",
            "height",
            "title",
            "alt_text",
            "status",
            "enhancement_status",
            "created_at",
            "updated_at",
        ),
        search=("filename", "title", "alt_text"),
        filters=("status", "mime_type", "enhancement_status"),
        sorts=("id", "filename", "size_bytes", "created_at", "updated_at"),
        default_sort="created_at",
    ),
    "system_settings": _definition(
        "system_settings",
        SystemSetting,
        ("key", "value_json", "updated_by", "updated_at"),
        search=("key",),
        filters=("updated_by",),
        sorts=("key", "updated_by", "updated_at"),
        default_sort="key",
        actions=("manage_settings",),
    ),
    "retention_snapshots": _definition(
        "retention_snapshots",
        RetentionSnapshot,
        ("id", "snapshot_date", "period_days", "rate"),
        filters=("period_days",),
        sorts=("id", "snapshot_date", "period_days", "rate"),
        default_sort="snapshot_date",
    ),
    "audit_events": _definition(
        "audit_events",
        AuditEvent,
        (
            "id",
            "event_type",
            "actor_id",
            "target_type",
            "target_id",
            "previous_values",
            "new_values",
            "reason",
            "request_id",
            "created_at",
        ),
        search=("event_type", "target_type", "target_id", "reason", "request_id"),
        filters=("event_type", "actor_id", "target_type"),
        sorts=("id", "event_type", "actor_id", "target_type", "created_at"),
        default_sort="created_at",
    ),
    "auth_audit_logs": _definition(
        "auth_audit_logs",
        AuthAuditLog,
        (
            "id",
            "portal_user_id",
            "actor_user_id",
            "event_type",
            "outcome",
            "metadata_json",
            "created_at",
        ),
        search=("event_type", "outcome"),
        filters=("portal_user_id", "actor_user_id", "event_type", "outcome"),
        sorts=("id", "portal_user_id", "actor_user_id", "event_type", "outcome", "created_at"),
        default_sort="created_at",
    ),
}


def list_entities() -> list[EntityDefinition]:
    return list(ENTITY_REGISTRY.values())


def get_entity(entity_key: str) -> EntityDefinition | None:
    return ENTITY_REGISTRY.get(entity_key)


def _redact_nested(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): "[redacted]"
            if any(fragment in str(key).casefold() for fragment in SENSITIVE_FRAGMENTS)
            else _redact_nested(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_nested(item) for item in value]
    if isinstance(value, str):
        redacted = value
        for fragment in SENSITIVE_FRAGMENTS:
            redacted = re.sub(
                rf"(?i)({re.escape(fragment)}\s*[:=]\s*)([^\s,;]+)",
                r"\1[redacted]",
                redacted,
            )
        return redacted
    return value


def _safe_value(
    entity: EntityDefinition, field: str, value: Any, row: dict[str, Any]
) -> tuple[Any, bool, bool]:
    is_sensitive_setting = entity.key == "system_settings" and any(
        fragment in str(row.get("key", "")).casefold() for fragment in SENSITIVE_FRAGMENTS
    )
    if field in entity.explicitly_redacted_fields or (
        is_sensitive_setting and field == "value_json"
    ):
        return "[redacted]", True, False
    cleaned = _redact_nested(value)
    nested_redaction_applied = cleaned != value
    if isinstance(cleaned, (datetime, date)):
        return cleaned.isoformat(), nested_redaction_applied, False
    if isinstance(cleaned, Decimal):
        return str(cleaned), nested_redaction_applied, False
    if isinstance(cleaned, str) and len(cleaned) > MAX_VALUE_LENGTH:
        return f"{cleaned[:MAX_VALUE_LENGTH]}…", nested_redaction_applied, True
    return cleaned, nested_redaction_applied, False


async def inspect_records(
    entity: EntityDefinition,
    *,
    page: int,
    limit: int,
    search: str | None,
    filter_field: str | None,
    filter_value: str | None,
    sort: str | None,
    direction: str,
) -> tuple[list[dict[str, Any]], int]:
    table = entity.model.__table__
    selected_columns = [getattr(entity.model, field).label(field) for field in entity.fields]
    criteria = []
    if search and entity.search_fields:
        search_value = contains_pattern(search.strip())
        criteria.append(
            or_(
                *(
                    cast(getattr(entity.model, field), String).ilike(
                        search_value, escape=LIKE_ESCAPE
                    )
                    for field in entity.search_fields
                )
            )
        )
    if filter_field and filter_value is not None:
        criteria.append(cast(getattr(entity.model, filter_field), String) == filter_value)

    count_statement = select(func.count()).select_from(table)
    records_statement = select(*selected_columns)
    if criteria:
        count_statement = count_statement.where(*criteria)
        records_statement = records_statement.where(*criteria)
    sort_field = sort or entity.default_sort
    sort_column = getattr(entity.model, sort_field)
    records_statement = records_statement.order_by(
        sort_column.asc() if direction == "asc" else sort_column.desc()
    )
    records_statement = records_statement.offset((page - 1) * limit).limit(limit)

    async with engine.connect() as connection, connection.begin():
        if connection.dialect.name == "postgresql":
            await connection.execute(text("SET TRANSACTION READ ONLY"))
            await connection.execute(text("SET LOCAL statement_timeout = '2000ms'"))
        total_count = int((await connection.execute(count_statement)).scalar_one())
        rows = [dict(row) for row in (await connection.execute(records_statement)).mappings().all()]

    records: list[dict[str, Any]] = []
    for row in rows:
        values: dict[str, Any] = {}
        redacted_fields: list[str] = []
        truncated_fields: list[str] = []
        for field in entity.fields:
            value, redacted, truncated = _safe_value(entity, field, row.get(field), row)
            values[field] = value
            if redacted:
                redacted_fields.append(field)
            if truncated:
                truncated_fields.append(field)
        record_id = row.get("id", row.get("key"))
        records.append(
            {
                "id": str(record_id),
                "values": values,
                "redactedFields": redacted_fields,
                "truncatedFields": truncated_fields,
            }
        )
    return records, total_count
