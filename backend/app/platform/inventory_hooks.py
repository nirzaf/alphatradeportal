"""Mandatory inventory creation boundary, registered only by the composition root.

Preparation reserves private IDs/fences before catalog row locks. Initialization
then observes the inserted product in the same transaction. No domain models or
commit/retry policy live in this platform module.
"""

from dataclasses import dataclass
from typing import Any, Literal, Protocol
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.identity import AuthenticatedUser


@dataclass(frozen=True)
class ReviewedAdjustmentLine:
    product_id: str
    expected_sku: str
    location_id: str
    expected_balance_version: int
    expected_unit_version: int
    delta_on_hand: int
    delta_non_sellable: int


@dataclass(frozen=True)
class ReviewedAdjustment:
    operation_id: UUID
    reason_code: str
    reason: str
    lines: tuple[ReviewedAdjustmentLine, ...]


@dataclass(frozen=True)
class ReviewedAdjustmentReceipt:
    proposal_id: str
    status: Literal["submitted"]


class InventoryInitializer(Protocol):
    async def __call__(
        self, db: AsyncSession, product_id: int, *, actor_id: int, request_id: str | None
    ) -> None: ...


class InventoryPreparation(Protocol):
    async def __call__(
        self, db: AsyncSession, count: int, *, actor_id: int, request_id: str | None
    ) -> list[int]: ...


class InventoryOpeningLocationLocker(Protocol):
    async def __call__(self, db: AsyncSession) -> None: ...


class InventoryUnitBatchValidator(Protocol):
    async def __call__(self, db: AsyncSession, product_ids: list[int]) -> set[int]: ...


class InventoryUnitValidator(Protocol):
    async def __call__(self, db: AsyncSession, product_id: int) -> None: ...


class InventoryAdjustmentPreview(Protocol):
    async def __call__(
        self, db: AsyncSession, actor_id: int, intent: dict[str, Any]
    ) -> list[dict[str, Any]]: ...


class InventoryAdjustmentSubmit(Protocol):
    async def __call__(
        self,
        db: AsyncSession,
        actor: AuthenticatedUser,
        intent: ReviewedAdjustment,
        *,
        source_plan_id: int,
        request_id: str | None,
    ) -> ReviewedAdjustmentReceipt: ...


class SellingUnitCorrectionValidator(Protocol):
    async def __call__(self, db: AsyncSession, product: Any) -> None: ...


_unit_validator: InventoryUnitValidator | None = None
_batch_unit_validator: InventoryUnitBatchValidator | None = None
_initializer: InventoryInitializer | None = None
_preparer: InventoryPreparation | None = None
_reviewed_preparer: InventoryPreparation | None = None
_opening_location_locker: InventoryOpeningLocationLocker | None = None
_adjustment_preview: InventoryAdjustmentPreview | None = None
_adjustment_submit: InventoryAdjustmentSubmit | None = None
_selling_unit_correction_validator: SellingUnitCorrectionValidator | None = None


def register_inventory_initializer(
    initializer: InventoryInitializer,
    *,
    prepare: InventoryPreparation,
    validate_unit_change: InventoryUnitValidator,
    validate_unit_changes: InventoryUnitBatchValidator,
    prepare_reviewed: InventoryPreparation,
    lock_opening_location: InventoryOpeningLocationLocker,
    preview_adjustment: InventoryAdjustmentPreview | None = None,
    submit_adjustment: InventoryAdjustmentSubmit | None = None,
) -> None:
    global _initializer, _preparer, _unit_validator, _batch_unit_validator
    global _reviewed_preparer, _opening_location_locker, _adjustment_preview, _adjustment_submit
    _initializer, _preparer, _unit_validator = initializer, prepare, validate_unit_change
    _batch_unit_validator = validate_unit_changes
    _reviewed_preparer, _opening_location_locker = prepare_reviewed, lock_opening_location
    _adjustment_preview = preview_adjustment
    _adjustment_submit = submit_adjustment


async def prepare_inventory_products(
    db: AsyncSession, count: int, *, actor_id: int, request_id: str | None
) -> list[int]:
    if count == 0:
        return []
    if _initializer is None or _preparer is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    return await _preparer(db, count, actor_id=actor_id, request_id=request_id)


async def initialize_inventory_product(
    db: AsyncSession, product_id: int, *, actor_id: int, request_id: str | None
) -> None:
    if _initializer is None or _preparer is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    await _initializer(db, product_id, actor_id=actor_id, request_id=request_id)


async def validate_inventory_unit_change(db: AsyncSession, product_id: int) -> None:
    if _unit_validator is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    await _unit_validator(db, product_id)


async def inventory_unit_changes_blocked(db: AsyncSession, product_ids: list[int]) -> set[int]:
    if not product_ids:
        return set()
    if _batch_unit_validator is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    return await _batch_unit_validator(db, product_ids)


async def prepare_reviewed_inventory_products(
    db: AsyncSession, count: int, *, actor_id: int, request_id: str | None
) -> list[int]:
    if count == 0:
        return []
    if _reviewed_preparer is None or _opening_location_locker is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    return await _reviewed_preparer(db, count, actor_id=actor_id, request_id=request_id)


async def lock_reviewed_opening_location(db: AsyncSession) -> None:
    if _opening_location_locker is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    await _opening_location_locker(db)


async def preview_inventory_adjustment_plan(
    db: AsyncSession, actor_id: int, intent: dict[str, Any]
) -> list[dict[str, Any]]:
    if _adjustment_preview is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    return await _adjustment_preview(db, actor_id, intent)


async def submit_inventory_adjustment_plan(
    db: AsyncSession,
    actor: AuthenticatedUser,
    intent: ReviewedAdjustment,
    *,
    source_plan_id: int,
    request_id: str | None,
) -> ReviewedAdjustmentReceipt:
    if _adjustment_submit is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    return await _adjustment_submit(
        db, actor, intent, source_plan_id=source_plan_id, request_id=request_id
    )


def register_selling_unit_correction_validator(validator: SellingUnitCorrectionValidator) -> None:
    global _selling_unit_correction_validator
    _selling_unit_correction_validator = validator


async def validate_selling_unit_correction(db: AsyncSession, product: Any) -> None:
    if _selling_unit_correction_validator is None:
        raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
    await _selling_unit_correction_validator(db, product)
