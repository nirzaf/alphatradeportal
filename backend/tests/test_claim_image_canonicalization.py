import hashlib
import io

import pytest
from app.platform.storage.image_artifacts import canonicalize_image
from PIL import Image


def test_private_evidence_is_canonical_bounded_webp():
    source = io.BytesIO()
    Image.new("RGB", (20, 10), "red").save(source, "PNG")
    raw = source.getvalue()
    image = canonicalize_image(raw, upload_max_bytes=10000, stored_max_bytes=10000)
    assert image.mime_type == "image/webp" and (image.width, image.height) == (20, 10)
    assert image.sha256 == hashlib.sha256(image.content).hexdigest()
    assert Image.open(io.BytesIO(image.content)).format == "WEBP"
    with pytest.raises(ValueError, match="IMAGE_TOO_LARGE"):
        canonicalize_image(raw, upload_max_bytes=10000, stored_max_bytes=1)


@pytest.mark.parametrize(
    "raw,maximum,message",
    [
        (b"", 100, "IMAGE_INVALID"),
        (b"invalid", 100, "IMAGE_INVALID"),
        (b"large", 2, "IMAGE_TOO_LARGE"),
    ],
)
def test_private_evidence_rejects_invalid_uploads(raw, maximum, message):
    with pytest.raises(ValueError, match=message):
        canonicalize_image(raw, upload_max_bytes=maximum, stored_max_bytes=100)
