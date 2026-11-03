"""The future activation operator must use exactly the reviewed opening plan."""

import importlib.util
from pathlib import Path

import pytest


@pytest.fixture
def opening_cli():
    path = Path(__file__).parents[2] / "scripts/initialize_inventory_ledger.py"
    spec = importlib.util.spec_from_file_location("inventory_opening_plan_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def product(product_id, *, exceptions=()):
    return {
        "product_id": product_id,
        "stock": 4,
        "reserved_stock": 0,
        "non_sellable_stock": 0,
        "inventory_unit_version": 1,
        "price_unit": "each",
        "pieces_per_unit": 1,
        "custom_unit_label": None,
        "initialized": False,
        "lines": [],
        "exceptions": exceptions,
    }


def document(module, products):
    plan = module.OpeningPlan(
        database="isolated",
        schema_revision="074_promotion_attribution",
        system_identifier="123",
        products=tuple(products),
    )
    return {**plan.model_dump(mode="json"), "plan_hash": plan.plan_hash, "mode": "read_only"}


def test_reviewed_plan_remains_bound_to_database_and_product_facts(opening_cli):
    approved = document(opening_cli, [product(1)])
    result = opening_cli.validate_approved_plan(approved, expected_plan_hash=approved["plan_hash"])
    assert result.system_identifier == "123"
    assert result.products[0].stock == 4
    approved["products"][0]["stock"] = 5
    with pytest.raises(ValueError, match="PLAN_HASH_MISMATCH"):
        opening_cli.validate_approved_plan(approved, expected_plan_hash=approved["plan_hash"])


@pytest.mark.parametrize("products", [[product(2), product(1)], [product(1), product(1)]])
def test_reviewed_plan_rejects_unsorted_or_duplicate_product_scope(opening_cli, products):
    approved = document(opening_cli, products)
    with pytest.raises(ValueError, match="INPUT_INVALID"):
        opening_cli.validate_approved_plan(approved, expected_plan_hash=approved["plan_hash"])


def test_reviewed_plan_rejects_baseline_exceptions(opening_cli):
    approved = document(opening_cli, [product(1, exceptions=("INVENTORY_BASELINE_MISMATCH",))])
    with pytest.raises(ValueError, match="INVENTORY_BASELINE_MISMATCH"):
        opening_cli.validate_approved_plan(approved, expected_plan_hash=approved["plan_hash"])
