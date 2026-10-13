"""Resolve the two supported public image URL layouts without guessing buckets."""

import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "media_reference_verifier",
    Path(__file__).resolve().parents[2] / "scripts/verify-media-references.py",
)
assert spec is not None and spec.loader is not None
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


@pytest.mark.parametrize(
    ("url", "public_url", "expected"),
    [
        (
            "https://cdn.example.test/products/optimized/fixture.webp",
            "https://cdn.example.test",
            "products/optimized/fixture.webp",
        ),
        (
            "https://cdn.example.test/media/original.jpg",
            "https://cdn.example.test/",
            "media/original.jpg",
        ),
        (
            "http://127.0.0.1:59000/products/products/optimized/fixture.webp",
            "http://127.0.0.1:59000/products",
            "products/optimized/fixture.webp",
        ),
        (
            "http://127.0.0.1:59000/products/media/original.jpg",
            "http://127.0.0.1:59000/products/",
            "media/original.jpg",
        ),
        ("http://127.0.0.1:59000/products", "http://127.0.0.1:59000/products", None),
        (
            "http://127.0.0.1:59000/products-other/image.jpg",
            "http://127.0.0.1:59000/products",
            None,
        ),
        (
            "http://storage.example.test/products/media/original.jpg",
            None,
            "media/original.jpg",
        ),
    ],
)
def test_public_url_base_controls_object_key_resolution(url, public_url, expected):
    assert verifier.key_from_url(url, "products", public_url) == expected
