"""Pagination contract (spec §13.4).

Default page size 25, max 100; offset-based pagination for list endpoints.
"""
from typing import Annotated, Any

from fastapi import Query

Page = Annotated[int, Query(ge=1, description="1-based page number")]
Limit = Annotated[int, Query(ge=1, le=100, description="Items per page (max 100)")]

DEFAULT_LIMIT = 25


def page_params(page: Page = 1, limit: Limit = DEFAULT_LIMIT) -> tuple[int, int]:
    """Return (offset, limit) for an offset-based query."""
    return (page - 1) * limit, limit


def list_response(
    items: list[Any],
    *,
    page: int,
    limit: int,
    total: int | None = None,
) -> dict[str, Any]:
    """Standard envelope: keeps the legacy list key plus paging metadata."""
    has_more = total is not None and page * limit < total
    return {
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if has_more else None,
    }
