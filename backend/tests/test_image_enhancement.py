import io

import pytest
from PIL import Image

from .conftest import FakeResult, FakeSession
from app.models.product import ProductImage, ProductImageEnhancement
from app.services.image_enhancement import (
    ImageEnhancementError,
    STATUS_APPROVED,
    STATUS_PENDING_APPROVAL,
    _extract_generated_image,
    _prepare_web_image,
    preferred_image_url,
    review_product_images,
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


def test_preferred_image_falls_back_to_original_until_candidate_is_approved():
    image = ProductImage(url="https://cdn.example/original.jpg")
    enhancement = ProductImageEnhancement(
        product_image=image,
        candidate_url="https://cdn.example/candidate.webp",
        status="queued",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    image.enhancement = enhancement
    assert preferred_image_url(image) == image.url

    enhancement.status = STATUS_PENDING_APPROVAL
    assert preferred_image_url(image) == image.url

    enhancement.optimized_url = enhancement.candidate_url
    enhancement.candidate_url = None
    enhancement.status = STATUS_APPROVED
    assert preferred_image_url(image) == enhancement.optimized_url


def test_previous_approved_image_remains_live_during_reprocessing():
    image = ProductImage(url="https://cdn.example/original.jpg")
    enhancement = ProductImageEnhancement(
        product_image=image,
        optimized_url="https://cdn.example/approved.webp",
        candidate_url="https://cdn.example/new-candidate.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    image.enhancement = enhancement

    assert preferred_image_url(image) == enhancement.optimized_url


@pytest.mark.asyncio
async def test_review_approval_promotes_candidate_atomically():
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        optimized_url="https://cdn.example/old-approved.webp",
        candidate_url="https://cdn.example/candidate.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[enhancement])])

    discarded = await review_product_images(session, 10, [1], "approve", 7)

    assert enhancement.optimized_url == "https://cdn.example/candidate.webp"
    assert enhancement.candidate_url is None
    assert enhancement.status == STATUS_APPROVED
    assert enhancement.reviewed_by == 7
    assert discarded == ["https://cdn.example/old-approved.webp"]


@pytest.mark.asyncio
async def test_review_rejection_keeps_previous_approved_image():
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        optimized_url="https://cdn.example/approved.webp",
        candidate_url="https://cdn.example/rejected.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[enhancement])])

    discarded = await review_product_images(session, 10, [1], "reject", 7)

    assert enhancement.optimized_url == "https://cdn.example/approved.webp"
    assert enhancement.candidate_url is None
    assert enhancement.status == "rejected"
    assert discarded == ["https://cdn.example/rejected.webp"]


@pytest.mark.asyncio
async def test_review_rejects_stale_or_partial_selection_without_changes():
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        candidate_url="https://cdn.example/candidate.webp",
        status="processing",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[enhancement])])

    with pytest.raises(ImageEnhancementError, match="IMAGE_ENHANCEMENT_REVIEW_CONFLICT"):
        await review_product_images(session, 10, [1], "approve", 7)

    assert enhancement.candidate_url == "https://cdn.example/candidate.webp"
