"""Application composition point for SQLAlchemy model discovery.

Alembic and startup import this module explicitly so platform database code does
not need to know about business modules.
"""

__all__ = [name for name in globals() if not name.startswith("_")]
