"""Platform HTTP package: middleware, exception handlers, health router."""

from app.platform.http.exceptions import register_exception_handlers
from app.platform.http.health import router as health_router
from app.platform.http.middleware import register_middleware

__all__ = [
    "health_router",
    "register_exception_handlers",
    "register_middleware",
]
