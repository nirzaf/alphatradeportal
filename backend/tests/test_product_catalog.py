import inspect

import pytest

from .conftest import FakeResult, FakeSession
from app.models.product import Product, ProductImage, ProductImageEnhancement
from app.routers import catalog, products
from app.services.product_catalog import sync_product_images


def test_product_mutations_never_enqueue_image_enhancement_automatically():
    mutation_handlers = [
        catalog.upsert_product,
        catalog.bulk_upsert_products,
        products.create_product,
        products.patch_product,
        products.replace_product,
        products.bulk_upsert,
    ]

    for handler in mutation_handlers:
        assert "enqueue_product_images" not in inspect.getsource(handler)


@pytest.mark.asyncio
async def test_sync_product_images_preserves_identity_and_enhancement_when_reordered():
    front = ProductImage(id=11, product_id=7, url="https://cdn.example/front.jpg", position=0)
    back = ProductImage(id=12, product_id=7, url="https://cdn.example/back.jpg", position=1)
    front.enhancement = ProductImageEnhancement(
        product_image_id=11,
        optimized_url="https://cdn.example/front-approved.webp",
        status="approved",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    product = Product(id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1)
    product.images = [front, back]
    session = FakeSession([FakeResult(rows=[front, back])])

    await sync_product_images(session, product, [back.url, front.url])

    assert product.images == [back, front]
    assert [image.id for image in product.images] == [12, 11]
    assert [image.position for image in product.images] == [0, 1]
    assert front.enhancement.optimized_url == "https://cdn.example/front-approved.webp"
    assert session.deleted == []


@pytest.mark.asyncio
async def test_sync_product_images_deletes_only_removed_images():
    retained = ProductImage(id=11, product_id=7, url="https://cdn.example/front.jpg", position=0)
    removed = ProductImage(id=12, product_id=7, url="https://cdn.example/back.jpg", position=1)
    product = Product(id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1)
    product.images = [retained, removed]
    session = FakeSession([FakeResult(rows=[retained, removed])])

    await sync_product_images(session, product, [retained.url, "https://cdn.example/new.jpg"])

    assert session.deleted == [removed]
    assert product.images[0] is retained
    assert product.images[1].url == "https://cdn.example/new.jpg"
