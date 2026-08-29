"""Compatibility alias; buyer dependencies live in app.modules.buyers."""

import sys

from app.modules.buyers import dependencies as _implementation

sys.modules[__name__] = _implementation
