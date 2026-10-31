"""Admin-managed, versioned low-stock alert settings."""

from typing import Annotated

from app.modules.inventory.low_stock_models import (
    StaffLowStockAlertConfig,
    StaffLowStockAlertRecipient,
)
from app.platform.auth.access import Admin
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, field_validator
from sqlalchemy import BigInteger, String, and_, column, func, select, table, true
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(prefix="/api/v1/admin/inventory/low-stock-alerts", tags=["inventory"])

_users = table(
    "portal_users",
    column("id", BigInteger),
    column("role", String),
    column("status", String),
    column("contact_name", String),
)
_MAX_BIGINT_TEXT = "9223372036854775807"


class LowStockRecipientOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    display_name: str = Field(serialization_alias="displayName")
    role: str
    status: str
    eligible: bool


class LowStockSettingsOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    version: int
    selected_recipients: list[LowStockRecipientOut] = Field(
        serialization_alias="selectedRecipients"
    )
    eligible_recipients: list[LowStockRecipientOut] = Field(
        serialization_alias="eligibleRecipients"
    )
    eligible_truncated: bool = Field(serialization_alias="eligibleTruncated")


class LowStockSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    expected_version: Annotated[StrictInt, Field(alias="expectedVersion", gt=0, le=2147483647)]
    recipient_ids: Annotated[
        list[StrictStr], Field(alias="recipientIds", min_length=0, max_length=100)
    ]

    @field_validator("recipient_ids")
    @classmethod
    def validate_recipient_ids(cls, values: list[str]) -> list[str]:
        if len(set(values)) != len(values):
            raise ValueError("recipient IDs must be unique")
        for value in values:
            if (
                not value.isascii()
                or not value.isdecimal()
                or value.startswith("0")
                or len(value) > 19
                or (len(value) == 19 and value > _MAX_BIGINT_TEXT)
            ):
                raise ValueError("recipient IDs must be canonical positive integers")
        return values


def _inventory_read_expr():
    permissions = func.access_effective_permissions(_users.c.id)
    return func.array_position(permissions, "inventory.read").is_not(None)


def _eligible_expr():
    return and_(
        _users.c.status == "active",
        _users.c.role.in_(("admin", "catalog_staff")),
        _inventory_read_expr(),
    )


def _recipient_out(row) -> LowStockRecipientOut:
    return LowStockRecipientOut(
        id=str(row.id),
        display_name=(row.contact_name or f"Staff account {row.id}")[:120],
        role=row.role,
        status=row.status,
        eligible=bool(row.eligible),
    )


async def _settings_response(db: AsyncSession, *, search: str) -> LowStockSettingsOut:
    config = await db.get(StaffLowStockAlertConfig, 1)
    if config is None:
        raise HTTPException(status_code=503, detail="LOW_STOCK_SETTINGS_UNAVAILABLE")
    selected_query = (
        select(
            _users.c.id,
            _users.c.contact_name,
            _users.c.role,
            _users.c.status,
            _eligible_expr().label("eligible"),
        )
        .select_from(
            StaffLowStockAlertRecipient.__table__.join(
                _users, _users.c.id == StaffLowStockAlertRecipient.recipient_id
            )
        )
        .where(StaffLowStockAlertRecipient.config_id == 1)
        .order_by(func.lower(_users.c.contact_name), _users.c.id)
    )
    selected_rows = (await db.execute(selected_query)).all()

    eligible_query = select(
        _users.c.id,
        _users.c.contact_name,
        _users.c.role,
        _users.c.status,
        true().label("eligible"),
    ).where(_eligible_expr())
    if search:
        escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        eligible_query = eligible_query.where(
            _users.c.contact_name.ilike(f"%{escaped}%", escape="\\")
        )
    eligible_rows = (
        await db.execute(
            eligible_query.order_by(func.lower(_users.c.contact_name), _users.c.id).limit(101)
        )
    ).all()
    return LowStockSettingsOut(
        version=config.version,
        selected_recipients=[_recipient_out(row) for row in selected_rows],
        eligible_recipients=[_recipient_out(row) for row in eligible_rows[:100]],
        eligible_truncated=len(eligible_rows) > 100,
    )


@router.get(
    "",
    response_model=LowStockSettingsOut,
    response_model_by_alias=True,
    responses={
        403: {"description": "The current Admin lacks inventory.alerts.manage."},
        503: {"description": "Low-stock settings are unavailable."},
    },
)
async def get_low_stock_alert_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
    _actor: Admin,
    search: Annotated[str, Query(max_length=80)] = "",
) -> LowStockSettingsOut:
    """Read settings with the dedicated capability.

    Requires ``inventory.alerts.manage`` (which requires ``catalog.read``);
    support sessions are denied.
    """
    return await _settings_response(db, search=search.strip())


@router.put(
    "",
    response_model=LowStockSettingsOut,
    response_model_by_alias=True,
    responses={
        403: {"description": "The current Admin lacks inventory.alerts.manage."},
        409: {"description": "The settings version is stale or exhausted."},
        422: {
            "description": (
                "Invalid settings or a recipient is not an active Admin/Catalog Staff "
                "member with current inventory.read."
            )
        },
        503: {"description": "Low-stock settings are unavailable."},
    },
)
async def update_low_stock_alert_settings(
    body: LowStockSettingsUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
) -> LowStockSettingsOut:
    """Replace recipients with a version guard and current recipient checks.

    Requires ``inventory.alerts.manage`` (which requires ``catalog.read``);
    support sessions are denied. Each selected recipient must currently have
    ``inventory.read``.
    """
    config = await db.scalar(
        select(StaffLowStockAlertConfig).where(StaffLowStockAlertConfig.id == 1).with_for_update()
    )
    if config is None:
        raise HTTPException(status_code=503, detail="LOW_STOCK_SETTINGS_UNAVAILABLE")
    if body.expected_version != config.version:
        raise HTTPException(status_code=409, detail="LOW_STOCK_SETTINGS_CONFLICT")
    recipient_ids = [int(value) for value in body.recipient_ids]
    if recipient_ids:
        eligible_ids = set(
            (
                await db.scalars(
                    select(_users.c.id).where(
                        _users.c.id.in_(recipient_ids),
                        _eligible_expr(),
                    )
                )
            ).all()
        )
        if eligible_ids != set(recipient_ids):
            raise HTTPException(status_code=422, detail="LOW_STOCK_RECIPIENT_INELIGIBLE")

    current_rows = list(
        (
            await db.scalars(
                select(StaffLowStockAlertRecipient)
                .where(StaffLowStockAlertRecipient.config_id == 1)
                .order_by(StaffLowStockAlertRecipient.recipient_id)
            )
        ).all()
    )
    current_by_id = {row.recipient_id: row for row in current_rows}
    current_ids = set(current_by_id)
    requested_ids = set(recipient_ids)
    if current_ids == requested_ids:
        return await _settings_response(db, search="")
    if config.version >= 2147483647:
        raise HTTPException(status_code=409, detail="LOW_STOCK_SETTINGS_VERSION_EXHAUSTED")

    removed_ids = current_ids - requested_ids
    added_ids = requested_ids - current_ids
    for recipient_id in removed_ids:
        await db.delete(current_by_id[recipient_id])
    for recipient_id in sorted(added_ids):
        db.add(
            StaffLowStockAlertRecipient(
                config_id=1,
                recipient_id=recipient_id,
                added_by=actor.id,
            )
        )

    previous_version = config.version
    config.version += 1
    config.updated_by = actor.id
    config.updated_at = func.now()
    await record_event(
        db,
        event_type="inventory_low_stock_alerts_updated",
        actor_id=actor.id,
        target_type="staff_low_stock_alert_config",
        target_id=1,
        previous={"version": previous_version, "recipient_ids": sorted(current_ids)},
        new={"version": config.version, "recipient_ids": sorted(requested_ids)},
        request_id=request.headers.get("x-request-id"),
    )
    await db.flush()
    return await _settings_response(db, search="")


__all__ = ["LowStockSettingsOut", "LowStockSettingsUpdate", "router"]
