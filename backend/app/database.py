"""Compatibility alias; database infrastructure lives in app.platform.database."""

import sys

from app.platform.database import database as _implementation

sys.modules[__name__] = _implementation
