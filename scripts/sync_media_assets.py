"""Sync existing product catalog images into the media_assets table."""

import asyncio
import hashlib
import os
import sys
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure backend app is in python path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.platform.settings.config import settings
from app.modules.catalog.models import (
    Product,
    ProductImage,
    ProductImageEnhancement,
)
from app.modules.media.models import MediaAsset


async def sync_catalog_to_media():
    engine = create_async_engine(settings.database_url, echo=False)
    session_factory = async_sessionmaker(
        engine, expire_on_commit=False, class_=AsyncSession
    )

    synced_count = 0
    skipped_count = 0

    async with session_factory() as session:
        # 1. Fetch all product images with their product and enhancement details
        stmt = (
            select(ProductImage, Product, ProductImageEnhancement)
            .join(Product, ProductImage.product_id == Product.id)
            .outerjoin(
                ProductImageEnhancement,
                ProductImage.id == ProductImageEnhancement.product_image_id,
            )
            .order_by(Product.id, ProductImage.position)
        )
        result = await session.execute(stmt)
        rows = result.all()

        for image, product, enhancement in rows:
            url = (image.url or "").strip()
            if not url:
                continue

            # Check if asset already exists for this public_url
            existing_asset = await session.scalar(
                select(MediaAsset).where(MediaAsset.public_url == url)
            )
            if existing_asset:
                skipped_count += 1
                continue

            # Determine object_key & filename
            parsed = urlparse(url)
            path_part = parsed.path.strip("/")
            if "products/" in path_part:
                obj_key = path_part[path_part.find("products/") :]
                filename = os.path.basename(path_part)
            else:
                url_hash = hashlib.sha256(url.encode()).hexdigest()[:12]
                filename = f"{product.sku.lower()}-{image.position + 1}.jpg"
                obj_key = f"catalog/{product.sku.lower()}-{url_hash}.jpg"

            enhanced_url = None
            enhancement_status = "not_started"
            if (
                enhancement
                and enhancement.status == "approved"
                and enhancement.optimized_url
            ):
                enhanced_url = enhancement.optimized_url
                enhancement_status = "approved"
            elif enhancement and enhancement.status == "failed":
                enhancement_status = "failed"

            asset = MediaAsset(
                actor_user_id=None,
                filename=filename,
                object_key=obj_key,
                public_url=url,
                mime_type="image/jpeg",
                size_bytes=150000,
                width=1200,
                height=1200,
                title=f"{product.name} ({product.sku})",
                alt_text=product.name,
                status="active",
                enhanced_url=enhanced_url,
                enhancement_status=enhancement_status,
            )
            session.add(asset)
            synced_count += 1

        # 2. Also check product.image_url for products that might not have product_images rows
        standalone_products = await session.scalars(
            select(Product).where(Product.image_url.is_not(None))
        )
        for product in standalone_products:
            url = (product.image_url or "").strip()
            if not url:
                continue

            existing_asset = await session.scalar(
                select(MediaAsset).where(MediaAsset.public_url == url)
            )
            if existing_asset:
                continue

            parsed = urlparse(url)
            path_part = parsed.path.strip("/")
            url_hash = hashlib.sha256(url.encode()).hexdigest()[:12]
            filename = f"{product.sku.lower()}-main.jpg"
            obj_key = f"catalog/{product.sku.lower()}-{url_hash}.jpg"

            asset = MediaAsset(
                actor_user_id=None,
                filename=filename,
                object_key=obj_key,
                public_url=url,
                mime_type="image/jpeg",
                size_bytes=150000,
                width=1200,
                height=1200,
                title=f"{product.name} ({product.sku})",
                alt_text=product.name,
                status="active",
                enhanced_url=None,
                enhancement_status="not_started",
            )
            session.add(asset)
            synced_count += 1

        await session.commit()

    await engine.dispose()
    print(
        f"Media sync complete: {synced_count} assets synced, {skipped_count} already present."
    )


if __name__ == "__main__":
    asyncio.run(sync_catalog_to_media())
