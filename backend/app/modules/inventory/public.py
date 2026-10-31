"""Public façade for the inventory module."""

from app.modules.inventory.adjustment_service import preview_adjustment_plan, submit_adjustment_plan
from app.modules.inventory.ledger_schemas import (
    InventoryResult,
    InventorySource,
    Quantity,
    ReturnReceiptStockLine,
    Version,
)
from app.modules.inventory.ledger_service import (
    assert_inventory_operation_unused,
    begin_inventory_operator_command,
    lock_inventory_operation,
    operator_inventory_hash,
)
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.models import StockAdjustment
from app.modules.inventory.movement_schemas import InventoryOperation, PickCreate
from app.modules.inventory.movement_service import (
    inventory_request_hash,
    post_order_pick,
    post_return_disposition,
    post_return_receipt,
)
from app.modules.inventory.product_initialization import (
    initialize_inventory_product,
    inventory_unit_changes_blocked,
    lock_inventory_opening_location,
    prepare_inventory_products,
    prepare_reviewed_inventory_products,
    validate_inventory_unit_change,
)
from app.modules.inventory.reservations import (
    ReservationDemand,
    dispatch_order_inventory,
    fence_order_inventory_effects,
    new_order_inventory_id,
    prepare_order_inventory_batch,
    prepare_order_reservation,
    release_order_inventory,
    reserve_order_inventory,
    resize_order_inventory,
)
from app.modules.inventory.services import (
    InventoryError,
    adjust_stock_for_decision_override,
    apply_transition_stock_effects,
    get_current_reorder_items,
    lock_and_validate_products_for_order,
    release_reservations_for_items,
    reserve_stock_for_items,
)

__all__ = [
    "InventoryLocation",
    "preview_adjustment_plan",
    "submit_adjustment_plan",
    "ReturnReceiptStockLine",
    "post_return_receipt",
    "post_return_disposition",
    "operator_inventory_hash",
    "lock_inventory_operation",
    "assert_inventory_operation_unused",
    "InventoryOperation",
    "Quantity",
    "Version",
    "validate_inventory_unit_change",
    "inventory_unit_changes_blocked",
    "initialize_inventory_product",
    "prepare_inventory_products",
    "prepare_reviewed_inventory_products",
    "lock_inventory_opening_location",
    "InventoryResult",
    "InventorySource",
    "begin_inventory_operator_command",
    "PickCreate",
    "inventory_request_hash",
    "post_order_pick",
    "InventoryError",
    "ReservationDemand",
    "fence_order_inventory_effects",
    "prepare_order_inventory_batch",
    "release_order_inventory",
    "dispatch_order_inventory",
    "resize_order_inventory",
    "new_order_inventory_id",
    "prepare_order_reservation",
    "reserve_order_inventory",
    "StockAdjustment",
    "adjust_stock_for_decision_override",
    "apply_transition_stock_effects",
    "get_current_reorder_items",
    "lock_and_validate_products_for_order",
    "release_reservations_for_items",
    "reserve_stock_for_items",
]
