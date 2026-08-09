from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.models.product import Product, ProductCategory, ProductImage


def normalized_image_urls(image_urls: list[str], legacy_image_url: str | None = None) -> list[str]:
    candidates = [legacy_image_url, *image_urls]
    normalized: list[str] = []
    for candidate in candidates:
        value = candidate.strip() if candidate else ""
        if value and value not in normalized:
            normalized.append(value)
    return normalized[:12]


async def sync_product_images(db: AsyncSession, product: Product, image_urls: list[str]) -> None:
    existing_images = (
        await db.execute(select(ProductImage).where(ProductImage.product_id == product.id))
    ).scalars().all()
    existing_by_url = {image.url: image for image in existing_images}
    retained_urls = set(image_urls)
    for image in existing_images:
        if image.url not in retained_urls:
            await db.delete(image)

    images: list[ProductImage] = []
    for position, url in enumerate(image_urls):
        image = existing_by_url.get(url)
        if image is None:
            image = ProductImage(product_id=product.id, url=url, position=position)
            db.add(image)
        else:
            image.position = position
        images.append(image)
    await db.flush()
    db.add_all(images)
    set_committed_value(product, "images", images)
    product.image_url = image_urls[0] if image_urls else None


async def ensure_category(db: AsyncSession, name: str) -> None:
    normalized_name = name.strip()
    category = (
        await db.execute(
            select(ProductCategory).where(func.lower(ProductCategory.name) == normalized_name.lower())
        )
    ).scalar_one_or_none()
    if category is None:
        db.add(ProductCategory(name=normalized_name, active=True))
        await db.flush()
    elif not category.active:
        category.active = True
