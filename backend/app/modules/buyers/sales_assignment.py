"""Future-order ownership; independent from staff authorization and buyer lifecycle."""

import unicodedata
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.models import User
from app.platform.auth.policy import current_policy, policy_lock
from app.platform.auth.security import authorize_security_actor
from app.platform.observability.audit import record_event

PositiveId = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]


class SalesOwnerUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sales_owner_id: PositiveId | None
    expected_version: PositiveId
    reason: str = Field(min_length=10, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def trim_reason(cls, value):
        return value.strip() if isinstance(value, str) else value


class SalesOwnerOut(BaseModel):
    sales_owner_id: int | None
    sales_assignment_version: int


def normalize_business_type(value: str | None) -> tuple[str | None, str | None]:
    display = (value or "").strip() or None
    if display is None:
        return None, None
    key = unicodedata.normalize("NFKC", display).strip().casefold()
    if len(display) > 80 or len(key) > 240:
        raise HTTPException(status_code=422, detail="BUSINESS_TYPE_TOO_LONG")
    return display, key or None


def eligible_sales_owner(user: User | None) -> bool:
    return bool(
        user
        and user.role in {"admin", "catalog_staff"}
        and user.status == "active"
        and user.auth_user_id
    )


async def require_sales_owner(db: AsyncSession, owner_id: int | None) -> None:
    if owner_id is None:
        return
    owner = (await db.execute(select(User).where(User.id == owner_id))).scalar_one_or_none()
    if not eligible_sales_owner(owner):
        raise HTTPException(status_code=422, detail="SALES_RECIPIENT_INELIGIBLE")


async def authorize_sales_write(db: AsyncSession, actor, permission: str) -> None:
    """Shared policy lock precedes fresh policy/session checks and all domain locks."""
    if db.info.get("request_identity", {}).get("support_session_id") or db.info.get(
        "support_identity"
    ):
        raise HTTPException(status_code=403, detail="SUPPORT_REPORTING_ACTION_FORBIDDEN")
    await policy_lock(db)
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if (
        profile is None
        or profile.status != "active"
        or profile.role not in {"admin", "super_admin"}
    ):
        raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")
    if profile.password_change_required:
        raise HTTPException(status_code=403, detail="PASSWORD_CHANGE_REQUIRED")
    await authorize_security_actor(
        policy["user"], db.info.get("request_identity", {}), db, permission
    )


async def read_buyer_sales_owner(db: AsyncSession, buyer_id: int, *, lock=False) -> User:
    query = select(User).where(User.id == buyer_id).execution_options(populate_existing=True)
    if lock:
        query = query.with_for_update()
    buyer = (await db.execute(query)).scalar_one_or_none()
    if buyer is None or buyer.role != "buyer":
        raise HTTPException(status_code=404, detail="BUYER_NOT_FOUND")
    return buyer


async def change_buyer_sales_owner(
    db: AsyncSession, buyer_id: int, body: SalesOwnerUpdate, actor, *, request_id=None
) -> User:
    await authorize_sales_write(db, actor, "sales.attribution.manage")
    buyer = await read_buyer_sales_owner(db, buyer_id, lock=True)
    if buyer.sales_assignment_version != body.expected_version:
        raise HTTPException(status_code=409, detail="SALES_ATTRIBUTION_VERSION_CONFLICT")
    await require_sales_owner(db, body.sales_owner_id)
    if buyer.sales_owner_id == body.sales_owner_id:
        return buyer
    previous = {"sales_owner_id": buyer.sales_owner_id, "version": buyer.sales_assignment_version}
    buyer.sales_owner_id = body.sales_owner_id
    buyer.sales_assignment_version += 1
    await record_event(
        db,
        event_type="buyer_sales_owner_changed",
        actor_id=actor.id,
        target_type="buyer",
        target_id=buyer.id,
        previous=previous,
        new={"sales_owner_id": buyer.sales_owner_id, "version": buyer.sales_assignment_version},
        reason=body.reason,
        request_id=request_id,
    )
    return buyer


async def capture_sales_snapshot(db: AsyncSession, buyer_id: int) -> dict:
    """Call after submission replay lookup, before catalog/product row locks."""
    buyer = await read_buyer_sales_owner(db, buyer_id, lock=True)
    display, key = normalize_business_type(buyer.business_type)
    owner_id = buyer.sales_owner_id
    if owner_id is not None:
        owner = (await db.execute(select(User).where(User.id == owner_id))).scalar_one_or_none()
        if not eligible_sales_owner(owner):
            owner_id = None
    return {
        "sales_owner_id": owner_id,
        "sales_attribution_source": "buyer_default" if owner_id else "unassigned",
        "sales_attribution_version": 1,
        "business_type_snapshot": display,
        "business_type_key": key,
    }
