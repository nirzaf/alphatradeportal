from app.models.product import Product
from app.services.product_catalog import normalized_image_urls


def test_normalized_image_urls_preserves_legacy_cover_and_removes_duplicates():
    urls = normalized_image_urls(
        ["https://cdn.example/back.webp", "https://cdn.example/front.webp", "  "],
        "https://cdn.example/front.webp",
    )

    assert urls == ["https://cdn.example/front.webp", "https://cdn.example/back.webp"]


def test_product_image_urls_falls_back_to_legacy_image():
    product = Product(
        sku="LEGACY-1",
        name="Legacy product",
        category="Legacy",
        pack="1 case",
        price=10,
        image_url="https://cdn.example/legacy.webp",
    )
    product.images = []

    assert product.image_urls == ["https://cdn.example/legacy.webp"]


def test_normalized_image_urls_limits_gallery_to_twelve():
    urls = normalized_image_urls([f"https://cdn.example/{index}.webp" for index in range(20)])

    assert len(urls) == 12
