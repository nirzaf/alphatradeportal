"""Server-owned SKU generation for products created without an explicit SKU.

Generation is backend-only: the admin frontend never invents SKUs. Candidates
use an unambiguous uppercase alphabet (no I, L, O, 0 or 1), stay within the
``products.sku`` 60-char limit, and match ``^[A-Z0-9-]+$``.
"""

from __future__ import annotations

import re
import secrets
from collections.abc import Set as AbstractSet
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.models import Product

SKU_PATTERN = re.compile(r"^[A-Z0-9-]+$")
SKU_MAX_LENGTH = 60
SKU_GENERATION_ATTEMPTS = 5
SKU_RANDOM_LENGTH = 6
# 31 symbols: A-Z without the look-alikes I, L and O (U is kept), plus digits 2-9
# without 0 and 1, so printed SKUs cannot be misread on invoices or labels.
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
    # An explicit check, not an assert: asserts are stripped under ``python -O``.
    if len(candidate) > SKU_MAX_LENGTH or not SKU_PATTERN.match(candidate):
        raise RuntimeError(f"Generated SKU candidate {candidate!r} violates the SKU format")
    return candidate


async def sku_exists(db: AsyncSession, sku: str) -> bool:
    return (
        await db.execute(select(Product.id).where(Product.sku == sku))
    ).scalar_one_or_none() is not None


async def generate_unique_sku(
    db: AsyncSession,
    category: str | None,
    *,
    exclude: AbstractSet[str] = frozenset(),
    attempts: int = SKU_GENERATION_ATTEMPTS,
) -> str:
    """Return a SKU that is neither in ``exclude`` nor already stored.

    ``exclude`` carries SKUs reserved by the caller but not yet inserted, such
    as other rows of the same bulk payload. Each draw counts toward
    ``attempts``; an excluded candidate is redrawn without a database read.
    The unique index stays authoritative: callers still retry on an insert
    collision because a concurrent writer can take a candidate after this check.
    """
    total = max(1, attempts)
    for _ in range(total):
        candidate = build_sku_candidate(category)
        if candidate in exclude:
            continue
        if not await sku_exists(db, candidate):
            return candidate
    raise RuntimeError(f"Unable to generate a unique SKU after {total} attempts")
