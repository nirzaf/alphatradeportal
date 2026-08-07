import io

from PIL import Image

from app.models.product import ProductImage, ProductImageEnhancement
from app.services.image_enhancement import (
    STATUS_READY,
    _extract_generated_image,
    _prepare_web_image,
    preferred_image_url,
)


class InlineData:
    data = b"generated-image"


class Part:
    inline_data = InlineData()


class Content:
    parts = [Part()]


class Candidate:
    content = Content()


class Response:
    candidates = [Candidate()]


def test_generated_image_is_extracted_from_inline_response_data():
    assert _extract_generated_image(Response()) == b"generated-image"


def test_web_output_is_square_webp_with_white_canvas():
    source = io.BytesIO()
    Image.new("RGBA", (800, 400), (230, 20, 30, 255)).save(source, format="PNG")

    output, width, height = _prepare_web_image(source.getvalue(), 1200, 88)

    assert (width, height) == (1200, 1200)
    with Image.open(io.BytesIO(output)) as image:
        assert image.format == "WEBP"
        assert image.size == (1200, 1200)
        assert image.getpixel((0, 0)) == (255, 255, 255)


def test_preferred_image_falls_back_to_original_until_ready():
    image = ProductImage(url="https://cdn.example/original.jpg")
    enhancement = ProductImageEnhancement(
        product_image=image,
        optimized_url="https://cdn.example/optimized.webp",
        status="queued",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    image.enhancement = enhancement
    assert preferred_image_url(image) == image.url

    enhancement.status = STATUS_READY
    assert preferred_image_url(image) == enhancement.optimized_url
