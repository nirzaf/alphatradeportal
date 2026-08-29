"""Background worker entrypoints for catalog product image enhancement and upload cleanup."""

from app.modules.catalog.image_enhancement import worker_loop as image_enhancement_worker_loop
from app.modules.catalog.image_variants import image_variant_worker_loop
from app.modules.catalog.uploads import worker_loop as product_upload_worker_loop

__all__ = [
    "image_enhancement_worker_loop",
    "product_upload_worker_loop",
    "image_variant_worker_loop",
]
