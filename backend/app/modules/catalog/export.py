"""Stream the complete staff catalog as a spreadsheet-safe CSV."""

import csv
import io
import json
from collections.abc import AsyncIterator

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncScalarResult, AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.models import Product
from app.platform.http.csv_safety import safe_text

FIELDS = (
    "id",
    "sku",
    "name",
    "description",
    "category",
    "additional_category_ids",
    "pack",
    "price",
    "price_unit",
    "pieces_per_unit",
    "custom_unit_label",
    "old_price",
    "offer_price",
    "offer_starts_at",
    "offer_ends_at",
    "stock",
    "reserved_stock",
    "non_sellable_stock",
    "inventory_initialized",
    "low_stock_threshold",
    "minimum_order",
    "order_increment",
    "max_quantity",
    "featured_rank",
    "show_stock_to_buyers",
    "active",
    "badge",
    "image_urls",
    "localized",
    "created_at",
    "updated_at",
)


async def catalog_products(db: AsyncSession) -> AsyncScalarResult[Product]:
    return await db.stream_scalars(
        select(Product)
        .options(selectinload(Product.images), selectinload(Product.additional_category_links))
        .order_by(Product.id)
        .execution_options(yield_per=100)
    )


async def catalog_csv(result: AsyncScalarResult[Product]) -> AsyncIterator[bytes]:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n")

    def line(values: list[object]) -> bytes:
        buffer.seek(0)
        buffer.truncate()
        writer.writerow([safe_text(value) if isinstance(value, str) else value for value in values])
        return buffer.getvalue().encode("utf-8")

    try:
        yield b"\xef\xbb\xbf" + line(list(FIELDS))
        async for product in result:
            values = []
            for field in FIELDS:
                if field == "additional_category_ids":
                    value = json.dumps(
                        [link.category_id for link in product.additional_category_links]
                    )
                elif field == "image_urls":
                    value = json.dumps(product.image_urls, ensure_ascii=False)
                elif field == "localized":
                    value = (
                        json.dumps(product.localized, ensure_ascii=False)
                        if product.localized
                        else ""
                    )
                else:
                    value = getattr(product, field)
                values.append(value)
            yield line(values)
    finally:
        await result.close()
