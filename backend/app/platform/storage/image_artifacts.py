"""Bounded image canonicalization for private user-uploaded artifacts."""

from __future__ import annotations

import hashlib
import io
import warnings
from dataclasses import dataclass

from PIL import Image, ImageFile, UnidentifiedImageError

ImageFile.LOAD_TRUNCATED_IMAGES = False


@dataclass(frozen=True)
class CanonicalImage:
    content: bytes
    sha256: str
    width: int
    height: int
    mime_type: str = "image/webp"


def canonicalize_image(
    raw: bytes, *, upload_max_bytes: int, stored_max_bytes: int
) -> CanonicalImage:
    if not raw or len(raw) > upload_max_bytes:
        raise ValueError("IMAGE_TOO_LARGE" if len(raw) > upload_max_bytes else "IMAGE_INVALID")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as source:
                if (
                    source.width > 4096
                    or source.height > 4096
                    or source.width * source.height > 16_000_000
                ):
                    raise ValueError("IMAGE_INVALID")
                source.load()
                image = source.convert("RGBA" if "A" in source.getbands() else "RGB")
                image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                image.save(output, format="WEBP", quality=84, method=6, exif=b"")
                content = output.getvalue()
                width, height = image.size
    except ValueError:
        raise
    except (
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise ValueError("IMAGE_INVALID") from exc
    if not content or len(content) > stored_max_bytes:
        raise ValueError("IMAGE_TOO_LARGE")
    return CanonicalImage(content, hashlib.sha256(content).hexdigest(), width, height)


__all__ = ["CanonicalImage", "canonicalize_image"]
