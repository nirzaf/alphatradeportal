"""Bounded persistence for reviewed plans; caller owns the transaction."""

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.import_models import CatalogChangePlan, CatalogChangePlanRow

_MAX_PAYLOAD = 16 * 1024 * 1024
_FORBIDDEN_KEYS = {
    "email",
    "phone",
    "password",
    "token",
    "authorization",
    "cookie",
    "otp",
    "secret",
}


def _reject_private_keys(value: Any) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str) or key.casefold() in _FORBIDDEN_KEYS:
                raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
            _reject_private_keys(item)
    elif isinstance(value, list):
        for item in value:
            _reject_private_keys(item)


_ROW_FIELDS = (
    "row_number",
    "source_row_number",
    "action",
    "product_id",
    "resolved_sku",
    "expected_updated_at",
    "expected_inventory_unit_version",
    "intended_json",
    "diff_json",
    "errors_json",
)


def _normalize_row(row: dict) -> dict:
    if set(row) - set(_ROW_FIELDS):
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    normalized = {key: row.get(key) for key in _ROW_FIELDS}
    normalized["errors_json"] = row.get("errors_json", [])
    normalized["source_row_number"] = row.get("source_row_number", row.get("row_number"))
    if (
        not isinstance(normalized["source_row_number"], int)
        or isinstance(normalized["source_row_number"], bool)
        or not 1 <= normalized["source_row_number"] <= 8388609
    ):
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    if (
        not isinstance(normalized["row_number"], int)
        or isinstance(normalized["row_number"], bool)
        or not 1 <= normalized["row_number"] <= 5000
    ):
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    expected = normalized["expected_updated_at"]
    if expected is not None:
        if not isinstance(expected, datetime) or expected.utcoffset() is None:
            raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
        normalized["expected_updated_at"] = expected.astimezone(timezone.utc)
    if (
        not isinstance(normalized["intended_json"], dict)
        or not isinstance(normalized["diff_json"], dict)
        or not isinstance(normalized["errors_json"], list)
    ):
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    return normalized


def canonical_plan_hash(actor_id: int, kind: str, options: dict, rows: list[dict]) -> str:
    body = {
        "schema_version": 1,
        "actor_id": actor_id,
        "kind": kind,
        "options": options,
        "rows": sorted((_normalize_row(row) for row in rows), key=lambda row: row["row_number"]),
    }
    return hashlib.sha256(
        json.dumps(
            body,
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
            allow_nan=False,
            default=str,
        ).encode()
    ).hexdigest()


async def store_change_plan(
    db: AsyncSession, *, actor_id: int, kind: str, source_hash: str, options: dict, rows: list[dict]
) -> CatalogChangePlan:
    """Store only normalized, reviewed data. Never commit or mutate catalog rows here."""
    if kind not in {"import", "bulk_edit", "inventory_proposals"} or not 1 <= len(rows) <= 5000:
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    rows = sorted((_normalize_row(row) for row in rows), key=lambda row: row["row_number"])
    if len({row["row_number"] for row in rows}) != len(rows):
        raise HTTPException(422, detail={"code": "IMPORT_INVALID_FIELDS"})
    _reject_private_keys(options)
    _reject_private_keys(rows)
    serialized = json.dumps(
        {"options": options, "rows": rows}, ensure_ascii=False, allow_nan=False, default=str
    ).encode()
    if len(serialized) > _MAX_PAYLOAD:
        raise HTTPException(413, detail={"code": "IMPORT_LIMIT_EXCEEDED"})
    # Serialize creation per actor. The DB trigger independently enforces quota.
    await db.execute(select(func.pg_advisory_xact_lock(16701043, func.hashint8(actor_id))))
    now = datetime.now(timezone.utc)
    # Expired plans do not consume quota; cleanup may run separately.
    count = await db.scalar(
        select(func.count())
        .select_from(CatalogChangePlan)
        .where(
            CatalogChangePlan.actor_id == actor_id,
            CatalogChangePlan.status == "previewed",
            CatalogChangePlan.expires_at > now,
        )
    )
    if count is not None and count >= 10:
        raise HTTPException(409, detail={"code": "IMPORT_PLAN_LIMIT"})
    plan = CatalogChangePlan(
        actor_id=actor_id,
        kind=kind,
        source_hash=source_hash,
        plan_hash=canonical_plan_hash(actor_id, kind, options, rows),
        options_json=options,
        row_count=len(rows),
        error_count=sum(bool(row.get("errors_json")) for row in rows),
        created_at=now,
        expires_at=now + timedelta(hours=24),
    )
    db.add(plan)
    await db.flush()
    for row in rows:
        db.add(CatalogChangePlanRow(plan_id=plan.id, **row))
    await db.flush()
    return plan


async def read_actor_plan(
    db: AsyncSession, *, actor_id: int, plan_id: int
) -> CatalogChangePlan | None:
    return await db.scalar(
        select(CatalogChangePlan).where(
            CatalogChangePlan.id == plan_id, CatalogChangePlan.actor_id == actor_id
        )
    )
