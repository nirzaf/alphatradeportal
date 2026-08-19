"""Compatibility boundary for the Google Gen AI SDK.

The SDK currently imports ``typing._UnionGenericAlias`` while defining its
generated types. Python 3.14 emits a deprecation warning for that private
typing alias during import. Keep the narrowly scoped suppression here so the
warning does not leak into application startup or test output, while leaving
all other deprecation warnings visible.
"""
from __future__ import annotations

import warnings


with warnings.catch_warnings():
    warnings.filterwarnings(
        "ignore",
        message=r"^'_UnionGenericAlias' is deprecated and slated for removal in Python 3\.17$",
        category=DeprecationWarning,
    )
    from google import genai
    from google.genai import types


__all__ = ["genai", "types"]
