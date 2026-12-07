"""Resolve the two supported public image URL layouts without guessing buckets."""

import importlib.util
import threading
import time
from pathlib import Path

import pytest
from botocore.exceptions import ClientError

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


def test_object_references_are_deduplicated_and_missing_order_is_stable():
    class FakeClient:
        def __init__(self):
            self.calls = []

        def head_object(self, *, Bucket, Key):
            self.calls.append((Bucket, Key))
            if Key.startswith("missing"):
                raise ClientError({"Error": {"Code": "404"}}, "HeadObject")

    client = FakeClient()
    references = [
        {"source": "first", "value": "missing-first"},
        {"source": "duplicate", "value": "missing-first"},
        {"source": "second", "value": "missing-second"},
        {"source": "unresolved", "value": "https://other.example/unmapped"},
    ]

    object_count, missing, unresolved = verifier.verify_object_references(
        client, references, "products", "https://cdn.example.test/products"
    )

    assert object_count == 2
    assert client.calls == [("products", "missing-first"), ("products", "missing-second")]
    assert [item["source"] for item in missing] == ["first", "second"]
    assert all(item["error"] == "404" for item in missing)
    assert unresolved == [references[-1]]


def test_object_reference_checks_use_a_bounded_thread_pool():
    class ConcurrentClient:
        def __init__(self):
            self.lock = threading.Lock()
            self.active = 0
            self.max_active = 0
            self.calls = 0

        def head_object(self, *, Bucket, Key):
            with self.lock:
                self.active += 1
                self.calls += 1
                self.max_active = max(self.max_active, self.active)
            time.sleep(0.02)
            with self.lock:
                self.active -= 1

    client = ConcurrentClient()
    references = [{"source": "fixture", "value": f"products/key-{index}"} for index in range(24)]

    object_count, missing, unresolved = verifier.verify_object_references(
        client, references, "products", None
    )

    assert object_count == 24
    assert client.calls == 24
    assert 1 < client.max_active <= verifier.MAX_HEAD_WORKERS
    assert missing == []
    assert unresolved == []
