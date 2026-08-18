"""Background worker entrypoints for catalog staged product upload cleanup."""
from app.modules.catalog.uploads import worker_loop as product_upload_worker_loop

__all__ = [
    "product_upload_worker_loop",
]
