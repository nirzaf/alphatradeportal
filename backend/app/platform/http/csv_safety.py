"""Protect untrusted spreadsheet text from formula interpretation on import."""

import unicodedata


def safe_text(value: str) -> str:
    candidate = unicodedata.normalize("NFKC", value).lstrip()
    while candidate and (
        unicodedata.category(candidate[0]).startswith("C") or candidate[0].isspace()
    ):
        candidate = candidate[1:].lstrip()
    return "'" + value if candidate.startswith(("=", "+", "-", "@")) else value
