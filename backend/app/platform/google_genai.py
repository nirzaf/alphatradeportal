"""Compatibility boundary for the Google Gen AI SDK.

Keep the SDK imports in one module so provider-specific integration code has a
single dependency boundary. Warnings from the SDK remain visible here rather
than being suppressed by application code.
"""

from __future__ import annotations

from google import genai
from google.genai import types

__all__ = ["genai", "types"]
