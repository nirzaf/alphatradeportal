"""Server-owned SKU generation for products created without an explicit SKU.

Generation is backend-only: the admin frontend never invents SKUs. Candidates
use the unambiguous Crockford subset (no I/O/0/1), stay within the
``products.sku`` 60-char limit, and match ``^[A-Z0-9-]+$``.
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.models import Product

SKU_PATTERN = re.compile(r"^[A-Z0-9-]+$")
SKU_MAX_LENGTH = 60
SKU_GENERATION_ATTEMPTS = 5
SKU_RANDOM_LENGTH = 6
# Crockford base32 without I/L/O/U and 0/1: readable on invoices, no vowels runs.
SKU_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def category_code(category: str | None) -> str:
    """Derive a short uppercase code from the resolved category name."""
    words = re.findall(r"[A-Za-z0-9]+", category or "")
    if not words:
        return "GN"
    if len(words) == 1:
        cleaned = re.sub(r"[^A-Z0-9]", "", words[0].upper())
        return (cleaned[:3] or "GN").ljust(2, "X") if len(cleaned) < 2 else cleaned[:3]
    initials = "".join(word[0].upper() for word in words if word and word[0].isalnum())
    cleaned = re.sub(r"[^A-Z0-9]", "", initials)
    return (cleaned[:3] or "GN").ljust(min(2, max(1, len(cleaned))), "X")


def build_sku_candidate(category: str | None, *, now: datetime | None = None) -> str:
    """Build one ``ATC-{CAT}-{YYMMDD}-{RAND}`` candidate (<=24 chars)."""
    stamp = (now or datetime.now(timezone.utc)).strftime("%y%m%d")
    random_part = "".join(secrets.choice(SKU_ALPHABET) for _ in range(SKU_RANDOM_LENGTH))
    candidate = f"ATC-{category_code(category)}-{stamp}-{random_part}"
    assert len(candidate) <= SKU_MAX_LENGTH and SKU_PATTERN.match(candidate)
    return candidate


async def sku_exists(db: AsyncSession, sku: str) -> bool:
    return (
        await db.execute(select(Product.id).where(Product.sku == sku))
    ).scalar_one_or_none() is not None


async def generate_unique_sku(
    db: AsyncSession, category: str | None, *, attempts: int = SKU_GENERATION_ATTEMPTS
) -> str:
    """Return a SKU that is not already taken, retrying on collision."""
    last_candidate = ""
    for _ in range(max(1, attempts)):
        last_candidate = build_sku_candidate(category)
        if not await sku_exists(db, last_candidate):
            return last_candidate
    raise RuntimeError(f"Unable to generate a unique SKU after {max(1, attempts)} attempts")
