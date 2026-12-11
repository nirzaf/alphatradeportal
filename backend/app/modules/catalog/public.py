"""Public façade for the catalog module."""

from app.modules.catalog.access import refresh_product_writer
from app.modules.catalog.admin_schemas import AdminCategoryResponse
from app.modules.catalog.customer_pricing import (
    ContextBands,
    ContextPriceSnapshot,
    PricingContext,
    RuleSnapshot,
    aggregate_pricing_quantities,
    assert_pricing_operation_unused,
    bump_pricing_revision,
    context_price_expression,
    load_catalog_prices,
    load_context_rules,
    load_pricing_context,
    load_quantity_prices,
    lock_pricing_context,
    lock_pricing_operation,
    resolve_context_price,
    validate_price_bands,
)
from app.modules.catalog.customer_pricing_models import (
    BuyerPriceCategory,
    CustomerCategory,
    CustomerPriceRule,
    PricingOperation,
    PricingRevision,
)
from app.modules.catalog.customer_pricing_schemas import (
    PriceQuoteIn,
    PriceQuoteOut,
    PriceRuleCreate,
    PriceRuleCreated,
    PriceRuleOut,
    PriceRulePage,
    PriceRulePatch,
    PriceRuleUpdated,
    pricing_id,
)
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
    "quote_buyer_commerce",
    "PriceQuoteIn",
    "PriceQuoteOut",
    "read_buyer_catalog",
    "read_buyer_categories",
    "buyer_product_names",
    "read_buyer_catalog_product",
    "lock_pricing_context",
    "lock_pricing_operation",
    "assert_pricing_operation_unused",
    "bump_pricing_revision",
    "CustomerCategory",
    "CustomerPriceRule",
    "PricingContext",
    "RuleSnapshot",
    "ContextPriceSnapshot",
    "ContextBands",
    "resolve_context_price",
    "context_price_expression",
    "load_pricing_context",
    "load_quantity_prices",
    "load_catalog_prices",
    "load_context_rules",
    "aggregate_pricing_quantities",
    "refresh_product_writer",
    "validate_price_bands",
    "PriceRuleCreate",
    "PriceRuleCreated",
    "PriceRuleOut",
    "PriceRulePage",
    "PriceRulePatch",
    "PriceRuleUpdated",
    "pricing_id",
    "BuyerPriceCategory",
    "PricingRevision",
    "PricingOperation",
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


async def quote_buyer_commerce(db, authority, body: PriceQuoteIn) -> PriceQuoteOut:
    from .buyer_commerce import quote_buyer_commerce as quote

    return await quote(db, authority, body)


async def read_buyer_catalog(db, authority, *, search=None, category=None, cursor=None):
    from .buyer_commerce import read_buyer_catalog as read

    return await read(db, authority, search=search, category=category, cursor=cursor)


async def read_buyer_catalog_product(db, authority, product_id):
    from .buyer_commerce import read_buyer_catalog_product as read

    return await read(db, authority, product_id)


async def read_buyer_categories(db, authority, *, parent_id=None, after=0):
    from .buyer_commerce import read_buyer_categories as read

    return await read(db, authority, parent_id=parent_id, after=after)


async def buyer_product_names(db, authority, ids, locale):
    from .buyer_commerce import buyer_product_names as read

    return await read(db, authority, ids, locale)
