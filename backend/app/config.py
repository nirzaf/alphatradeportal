"""Compatibility alias; application settings live in app.platform.settings."""

import sys

from app.platform.settings import config as _implementation

sys.modules[__name__] = _implementation
