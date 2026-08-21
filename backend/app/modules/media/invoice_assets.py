"""Media-owned persistence capabilities for Orders invoice cache assets."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import insert, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.media.models import MediaAsset


@dataclass(frozen=True)
class InvoiceCacheAssetClaim:
    asset_id: int
    object_key: str


async def create_invoice_cache_asset(
    db: AsyncSession,
    *,
    actor_user_id: int | None,
    filename: str,
    object_key: str,
    public_url: str,
    title: str,
) -> int:
    """Create durable pending metadata without performing storage I/O."""
    result = await db.execute(
        insert(MediaAsset)
        .values(
            actor_user_id=actor_user_id,
            filename=filename,
            object_key=object_key,
            public_url=public_url,
            mime_type="application/pdf",
            size_bytes=0,
            title=title,
            status="invoice_cache_pending",
            enhancement_status="not_started",
        )
        .returning(MediaAsset.id)
    )
    return int(result.scalar_one())


async def archive_invoice_cache_asset(
    db: AsyncSession,
    asset_id: int,
) -> str | None:
    """Archive one invoice cache row and return its storage object key."""
    result = await db.execute(
        update(MediaAsset)
        .where(MediaAsset.id == asset_id)
        .values(status="archived", updated_at=datetime.now(timezone.utc))
        .returning(MediaAsset.object_key)
    )
    object_key = result.scalar_one_or_none()
    return str(object_key) if object_key else None


async def claim_pending_invoice_cache_assets(
    db: AsyncSession,
    *,
    batch_size: int,
) -> list[InvoiceCacheAssetClaim]:
    """Claim pending or stale-processing invoice assets with row locks."""
    stale_before = datetime.now(timezone.utc) - timedelta(minutes=10)
    assets = (
        await db.execute(
            select(MediaAsset)
            .where(
                MediaAsset.object_key.like("invoices/%"),
                or_(
                    MediaAsset.status == "invoice_cache_pending",
                    (
                        (MediaAsset.status == "invoice_cache_processing")
                        & (MediaAsset.updated_at < stale_before)
                    ),
                ),
            )
            .order_by(MediaAsset.id)
            .limit(batch_size)
            .with_for_update(skip_locked=True)
        )
    ).scalars().all()
    now = datetime.now(timezone.utc)
    claims: list[InvoiceCacheAssetClaim] = []
    for asset in assets:
        asset.status = "invoice_cache_processing"
        asset.updated_at = now
        claims.append(
            InvoiceCacheAssetClaim(asset_id=int(asset.id), object_key=str(asset.object_key))
        )
    return claims


async def mark_invoice_cache_pending(db: AsyncSession, asset_id: int) -> bool:
    result = await db.execute(
        update(MediaAsset)
        .where(
            MediaAsset.id == asset_id,
            MediaAsset.status == "invoice_cache_processing",
        )
        .values(status="invoice_cache_pending", updated_at=datetime.now(timezone.utc))
    )
    return bool(result.rowcount)


async def mark_invoice_cache_active(
    db: AsyncSession,
    asset_id: int,
    *,
    size_bytes: int,
) -> bool:
    result = await db.execute(
        update(MediaAsset)
        .where(
            MediaAsset.id == asset_id,
            MediaAsset.status == "invoice_cache_processing",
        )
        .values(
            status="active",
            size_bytes=size_bytes,
            updated_at=datetime.now(timezone.utc),
        )
    )
    return bool(result.rowcount)


async def claim_archived_invoice_cache_assets(
    db: AsyncSession,
    *,
    batch_size: int,
) -> list[InvoiceCacheAssetClaim]:
    """Claim archived or stale-delete invoice assets with row locks."""
    stale_before = datetime.now(timezone.utc) - timedelta(minutes=10)
    assets = (
        await db.execute(
            select(MediaAsset)
            .where(
                MediaAsset.object_key.like("invoices/%"),
                or_(
                    MediaAsset.status == "archived",
                    (
                        (MediaAsset.status == "invoice_delete_processing")
                        & (MediaAsset.updated_at < stale_before)
                    ),
                ),
            )
            .order_by(MediaAsset.id)
            .limit(batch_size)
            .with_for_update(skip_locked=True)
        )
    ).scalars().all()
    now = datetime.now(timezone.utc)
    claims: list[InvoiceCacheAssetClaim] = []
    for asset in assets:
        asset.status = "invoice_delete_processing"
        asset.updated_at = now
        claims.append(
            InvoiceCacheAssetClaim(asset_id=int(asset.id), object_key=str(asset.object_key))
        )
    return claims


async def restore_archived_invoice_cache_asset(db: AsyncSession, asset_id: int) -> bool:
    result = await db.execute(
        update(MediaAsset)
        .where(
            MediaAsset.id == asset_id,
            MediaAsset.status == "invoice_delete_processing",
        )
        .values(status="archived", updated_at=datetime.now(timezone.utc))
    )
    return bool(result.rowcount)


async def mark_invoice_cache_deleted(db: AsyncSession, asset_id: int) -> bool:
    result = await db.execute(
        update(MediaAsset)
        .where(
            MediaAsset.id == asset_id,
            MediaAsset.status == "invoice_delete_processing",
        )
        .values(
            status="deleted",
            public_url="",
            updated_at=datetime.now(timezone.utc),
        )
    )
    return bool(result.rowcount)
