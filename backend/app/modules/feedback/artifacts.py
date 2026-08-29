"""Canonicalize feedback uploads before they cross the storage boundary."""

from __future__ import annotations

import hashlib
import io
import warnings
from dataclasses import dataclass

from PIL import Image, ImageFile, UnidentifiedImageError

ImageFile.LOAD_TRUNCATED_IMAGES = False


@dataclass(frozen=True)
class CanonicalScreenshot:
    content: bytes
    sha256: str
    width: int
    height: int
    mime_type: str = "image/webp"


def canonicalize_screenshot(
    raw: bytes, *, upload_max_bytes: int, stored_max_bytes: int
) -> CanonicalScreenshot:
    if not raw or len(raw) > upload_max_bytes:
        raise ValueError(
            "SCREENSHOT_TOO_LARGE" if len(raw) > upload_max_bytes else "SCREENSHOT_INVALID"
        )
    if not (
        raw.startswith(b"\x89PNG\r\n\x1a\n") or (raw.startswith(b"RIFF") and raw[8:12] == b"WEBP")
    ):
        raise ValueError("SCREENSHOT_INVALID")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as source:
                if (
                    source.width > 4096
                    or source.height > 4096
                    or source.width * source.height > 16_000_000
                ):
                    raise ValueError("SCREENSHOT_INVALID")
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
        raise ValueError("SCREENSHOT_INVALID") from exc
    if not content or len(content) > stored_max_bytes:
        raise ValueError("SCREENSHOT_TOO_LARGE")
    return CanonicalScreenshot(content, hashlib.sha256(content).hexdigest(), width, height)


__all__ = ["CanonicalScreenshot", "canonicalize_screenshot"]
