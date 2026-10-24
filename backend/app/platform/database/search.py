"""Literal matching for user-entered LIKE/ILIKE search text."""

LIKE_ESCAPE = "\\"
SEARCH_MAX_LENGTH = 190


def escape_like(term: str) -> str:
    """Escape ``term`` so ``%`` and ``_`` match themselves, not any text.

    Unescaped, a one-character search could match every row. Pair the result
    with ``escape=LIKE_ESCAPE`` (or ``ESCAPE '\\'`` in SQL text); backslash is
    also PostgreSQL's default LIKE escape.
    """
    return (
        term.replace(LIKE_ESCAPE, LIKE_ESCAPE * 2)
        .replace("%", f"{LIKE_ESCAPE}%")
        .replace("_", f"{LIKE_ESCAPE}_")
    )


def contains_pattern(term: str) -> str:
    """Return a pattern that matches ``term`` literally anywhere in a value."""
    return f"%{escape_like(term)}%"
