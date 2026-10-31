"""Optional transactional stock invalidation publisher registered at composition roots.

Inventory owns committed stock changes; the transport only asks clients to
refetch reads they are already authorized to access. It carries no inventory
identifiers or quantities and is not a durable business event.
"""

from collections.abc import Awaitable, Callable

from sqlalchemy.ext.asyncio import AsyncSession

StockInvalidationPublisher = Callable[[AsyncSession], Awaitable[None]]
_publisher: StockInvalidationPublisher | None = None


def register_stock_invalidation_publisher(publisher: StockInvalidationPublisher) -> None:
    global _publisher
    _publisher = publisher


async def publish_stock_invalidation(db: AsyncSession) -> None:
    if _publisher is not None:
        await _publisher(db)
