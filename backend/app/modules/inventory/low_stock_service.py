"""Persist staff alert episodes inside the canonical inventory transaction."""

from app.modules.catalog.public import Product
from app.modules.inventory.low_stock_models import (
    LowStockAlertDelivery,
    LowStockEpisode,
    StaffLowStockAlertConfig,
    StaffLowStockAlertRecipient,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


async def record_low_stock_crossings(
    db: AsyncSession,
    *,
    command_id: int,
    products: dict[int, Product],
    available_before: dict[int, int],
    tracking_enabled: bool,
    command_kind: str,
) -> int:
    """Write one immutable episode for each eligible downward threshold crossing.

    The caller owns the product locks and transaction. Initial inventory opening,
    uninitialized/archived products, disabled inventory, threshold edits, and
    quantity changes that do not cross from above to at/below are excluded.
    """
    if not tracking_enabled or command_kind == "opening":
        return 0

    crossings: list[tuple[Product, int, int, int]] = []
    for product_id, product in products.items():
        threshold = product.low_stock_threshold
        before = available_before.get(product_id)
        after = product.available_stock
        if (
            not product.active
            or not product.inventory_initialized
            or threshold is None
            or before is None
            or before <= threshold
            or after > threshold
        ):
            continue
        crossings.append((product, threshold, before, after))

    if not crossings:
        return 0

    config = await db.scalar(
        select(StaffLowStockAlertConfig)
        .where(StaffLowStockAlertConfig.id == 1)
        .with_for_update(read=True)
    )
    if config is None:
        # The configuration row is installed by the required schema migration.
        # Failing the enclosing transaction is safer than committing an
        # unrecorded crossing after an incomplete migration.
        raise RuntimeError("Low-stock alert configuration is missing")

    recipient_ids = list(
        (
            await db.scalars(
                select(StaffLowStockAlertRecipient.recipient_id)
                .where(StaffLowStockAlertRecipient.config_id == config.id)
                .order_by(StaffLowStockAlertRecipient.recipient_id)
            )
        ).all()
    )
    episode_count = 0
    for product, threshold, before, after in crossings:
        episode = LowStockEpisode(
            product_id=product.id,
            inventory_command_id=command_id,
            threshold=threshold,
            available_before=before,
            available_after=after,
            inventory_unit_version=product.inventory_unit_version,
            product_name_snapshot=product.name,
            unit_label_snapshot=(
                (product.custom_unit_label or product.price_unit or "unit").strip()[:80]
            ),
        )
        db.add(episode)
        await db.flush()
        if recipient_ids:
            db.add_all(
                [
                    LowStockAlertDelivery(
                        episode_id=episode.id,
                        recipient_id=recipient_id,
                    )
                    for recipient_id in recipient_ids
                ]
            )
        episode_count += 1

    await db.flush()
    return episode_count
