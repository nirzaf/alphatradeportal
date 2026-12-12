"""ALPHA TRADE CENTRE API Composition Root."""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.composition import assert_selling_unit_correction_safe
from app.modules.administration import (
    access_router,
    facebook_publishing_router,
    recovery_router,
    staff_router,
    user_security_router,
)
from app.modules.administration import business_content_router as business_content
from app.modules.administration import communications_router as communications
from app.modules.administration import router as super_admin
from app.modules.administration import system_logs_router as system_logs
from app.modules.administration.customer_category_router import (
    buyer_router as buyer_price_category_router,
)
from app.modules.administration.customer_category_router import router as customer_category_router
from app.modules.administration.pricing_router import router as pricing_router
from app.modules.administration.public import get_values as admin_get_values
from app.modules.administration.public import load_effective_access, lock_security_profile_rows
from app.modules.analytics import promotion_router as promotion_analytics
from app.modules.analytics import router as analytics
from app.modules.app_updates import router as app_updates
from app.modules.buyers import admin_router as buyers
from app.modules.buyers import features_router as buyer_features
from app.modules.buyers import onboarding_router as onboarding
from app.modules.buyers import sales_router as buyer_sales
from app.modules.buyers import users_router as users
from app.modules.buyers.public import load_user_for_auth
from app.modules.catalog import import_router as catalog_imports
from app.modules.catalog import products_router as products
from app.modules.catalog import quote_router as buyer_pricing
from app.modules.catalog import router as catalog
from app.modules.catalog import uploads_router as uploads
from app.modules.feedback import router as feedback
from app.modules.feedback import super_admin_router as super_admin_feedback
from app.modules.inventory import (
    adjustment_router,
    count_router,
    location_router,
    low_stock_router,
    movement_router,
    read_router,
)
from app.modules.inventory.public import (
    initialize_inventory_product,
    inventory_unit_changes_blocked,
    lock_inventory_opening_location,
    prepare_inventory_products,
    prepare_reviewed_inventory_products,
    preview_adjustment_plan,
    submit_adjustment_plan,
    validate_inventory_unit_change,
)
from app.modules.media import router as media
from app.modules.notifications import router as notifications
from app.modules.notifications import stock_alerts_router
from app.modules.notifications import webhook_router as provider_webhooks
from app.modules.notifications.public import (
    create_notification,
    notification_listener,
    notify_image_enhancement_ready,
    publish_stock_changed,
)
from app.modules.orders import activity_router as order_activity
from app.modules.orders import admin_router as admin_orders
from app.modules.orders import claims_router as order_claims
from app.modules.orders import picking_router, return_router
from app.modules.orders import router as orders
from app.modules.orders import sales_router as order_sales
from app.modules.reporting import admin_buyers_router as reporting_admin_buyers
from app.modules.reporting import cockpit_router as reporting_cockpit
from app.modules.reporting import portal_router as portal
from app.modules.reporting import sales_router as sales_reporting
from app.modules.tasks import router as internal_tasks
from app.modules.whatsapp import admin_router as whatsapp_admin
from app.modules.whatsapp import buyer_router as whatsapp_buyer
from app.modules.whatsapp import control_router as whatsapp_control
from app.modules.whatsapp import flow_router as whatsapp_flows
from app.modules.whatsapp import webhook_router as whatsapp_webhooks
from app.modules.whatsapp.public import enqueue_order_update
from app.platform.auth.dependencies import register_user_loader
from app.platform.auth.policy import register_policy_loader, register_security_user_locker
from app.platform.concurrency import close_cpu_executor
from app.platform.database.database import engine
from app.platform.http.client import close_http_clients
from app.platform.http.exceptions import register_exception_handlers
from app.platform.http.health import router as health_router
from app.platform.http.middleware import register_middleware
from app.platform.inventory_hooks import (
    register_inventory_initializer,
    register_selling_unit_correction_validator,
)
from app.platform.notification_hooks import (
    register_image_enhancement_notifier,
    register_notification_writer,
    register_order_update_notifier,
)
from app.platform.observability.observability import configure_logging, log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import register_settings_provider
from app.platform.stock_invalidation_hooks import register_stock_invalidation_publisher

logger = logging.getLogger("alphatrade")
configure_logging()

try:
    from pillow_heif.as_plugin import register_heif_opener

    register_heif_opener()
except Exception as exc:
    log_event(
        action="startup.optional_image_decoder_unavailable",
        status=200,
        level="WARN",
        component="startup",
        error_type=type(exc).__name__,
        message="Optional HEIF image decoder unavailable",
    )

# Register domain providers with platform infrastructure
register_user_loader(load_user_for_auth)
register_policy_loader(load_effective_access)
register_security_user_locker(lock_security_profile_rows)
register_settings_provider(admin_get_values)
register_inventory_initializer(
    initialize_inventory_product,
    prepare=prepare_inventory_products,
    validate_unit_change=validate_inventory_unit_change,
    validate_unit_changes=inventory_unit_changes_blocked,
    prepare_reviewed=prepare_reviewed_inventory_products,
    lock_opening_location=lock_inventory_opening_location,
    preview_adjustment=preview_adjustment_plan,
    submit_adjustment=submit_adjustment_plan,
)
register_selling_unit_correction_validator(assert_selling_unit_correction_safe)
register_notification_writer(create_notification)
register_order_update_notifier(enqueue_order_update)
register_image_enhancement_notifier(notify_image_enhancement_ready)
register_stock_invalidation_publisher(publish_stock_changed)


@asynccontextmanager
async def lifespan(app: FastAPI):
    listener_started = settings.environment.lower() != "test"
    if listener_started:
        await notification_listener.start()
    log_event(
        action="server.started",
        status=200,
        component="server",
        release=settings.release_sha,
        version=settings.app_version,
        message="Backend service started",
    )
    try:
        yield
    finally:
        log_event(
            action="server.shutdown_started",
            status=200,
            component="server",
            message="Backend service shutdown started",
        )
        if listener_started:
            await notification_listener.stop()
        await close_http_clients()
        await close_cpu_executor()
        await engine.dispose()
        log_event(
            action="server.shutdown_completed",
            status=200,
            component="server",
            message="Backend service shutdown completed",
        )


app = FastAPI(
    title="ALPHA TRADE CENTRE API",
    version="1.0.0",
    lifespan=lifespan,
)

register_middleware(app)
register_exception_handlers(app)

app.include_router(customer_category_router)
app.include_router(pricing_router)
app.include_router(buyer_pricing.router)
app.include_router(buyer_price_category_router)
app.include_router(health_router)
app.include_router(app_updates)
app.include_router(system_logs.router)
app.include_router(business_content.router)
app.include_router(facebook_publishing_router.router)
app.include_router(facebook_publishing_router.monitor_router)
app.include_router(users.router)
app.include_router(staff_router.router)
app.include_router(access_router.router)
app.include_router(user_security_router.router)
app.include_router(buyer_features.router)
app.include_router(onboarding.router)
app.include_router(portal.router)
app.include_router(reporting_admin_buyers.router)
app.include_router(reporting_cockpit.router)
app.include_router(sales_reporting.router)
app.include_router(buyer_sales.router)
app.include_router(order_sales.router)
app.include_router(buyers.router)
app.include_router(catalog.router)
app.include_router(orders.router)
app.include_router(order_claims.router)
app.include_router(admin_orders.router)
app.include_router(order_activity.router)
app.include_router(location_router.router)
app.include_router(movement_router.router)
app.include_router(read_router.router)
app.include_router(adjustment_router.router)
app.include_router(count_router.router)
app.include_router(low_stock_router.router)
app.include_router(picking_router.router)
app.include_router(return_router.router)
app.include_router(catalog_imports.router)
app.include_router(internal_tasks.router)
app.include_router(products.catalog_router)
app.include_router(products.admin_product_bulk_router)
app.include_router(products.admin_products_router)
app.include_router(products.admin_categories_router)
app.include_router(notifications.router)
app.include_router(stock_alerts_router.router)
app.include_router(provider_webhooks.router)
app.include_router(whatsapp_webhooks.router)
app.include_router(whatsapp_flows.router)
app.include_router(whatsapp_buyer.router)
app.include_router(whatsapp_admin.router)
app.include_router(whatsapp_control.router)
app.include_router(uploads.router)
app.include_router(media.router)
app.include_router(super_admin.router)
app.include_router(communications.router)
app.include_router(recovery_router.router)
app.include_router(analytics.router)
app.include_router(promotion_analytics.router)
app.include_router(feedback.router)
app.include_router(super_admin_feedback.router)
