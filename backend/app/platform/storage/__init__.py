"""Platform object-storage client infrastructure.

The client module is loaded lazily so importing a provider registry does not
eagerly pull in the observability/database dependency chain. This keeps the
platform packages importable in every worker composition order while retaining
the historical ``app.platform.storage.get_s3_client`` compatibility export.
"""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .object_storage import get_s3_client


def __getattr__(name: str):
    if name == "get_s3_client":
        from .object_storage import get_s3_client

        return get_s3_client
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = ["get_s3_client"]
