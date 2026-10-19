"""Public façade for the catalog module."""

from app.modules.catalog.admin_schemas import AdminCategoryResponse
from app.modules.catalog.hierarchy import effective_category_condition, project_categories
from app.modules.catalog.image_enhancement import (
    ImageEnhancementError,
    delete_derived_asset,
    enhancement_status,
    enqueue_product_images,
    review_product_images,
)
from app.modules.catalog.models import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
    StagedProductUpload,
)
from app.modules.catalog.pricing import resolve_product_price
from app.modules.catalog.quantity import normalize_quantity
from app.modules.catalog.uploads import (
    claim_uploads,
    cleanup_expired_uploads,
    release_pending_uploads,
)
from app.modules.catalog.validation import (
    LEGACY_PIECES_PER_UNIT,
    ORDER_ITEM_SELLING_UNIT_COHERENT,
    PRICE_UNIT_CHECK,
    PriceUnit,
)

__all__ = [
    "AdminCategoryResponse",
    "effective_category_condition",
    "project_categories",
    "ImageEnhancementError",
    "Product",
    "ProductCategory",
    "ProductImage",
    "ProductImageEnhancement",
    "ProductImageJob",
    "LEGACY_PIECES_PER_UNIT",
    "PRICE_UNIT_CHECK",
    "ORDER_ITEM_SELLING_UNIT_COHERENT",
    "PriceUnit",
    "StagedProductUpload",
    "claim_uploads",
    "cleanup_expired_uploads",
    "delete_derived_asset",
    "enqueue_product_images",
    "enhancement_status",
    "normalize_quantity",
    "resolve_product_price",
    "release_pending_uploads",
    "review_product_images",
]
