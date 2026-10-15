"""Add one optional scheduled offer, retaining data through application rollback."""

import sqlalchemy as sa
from alembic import op

revision = "052_product_scheduled_offers"
down_revision = "051_product_extra_categories"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "052_product_scheduled_offers",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["scheduled_pricing_semantics_incompatible_with_previous_release"],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("products")}
    for name, kind in (
        ("offer_price", sa.Numeric(14, 2)),
        ("offer_starts_at", sa.DateTime(timezone=True)),
        ("offer_ends_at", sa.DateTime(timezone=True)),
    ):
        if name not in columns:
            op.add_column("products", sa.Column(name, kind, nullable=True))
    checks = {c["name"] for c in sa.inspect(op.get_bind()).get_check_constraints("products")}
    if "scheduled_offer_coherent" not in checks:
        op.create_check_constraint(
            "scheduled_offer_coherent",
            "products",
            "(offer_price IS NULL AND offer_starts_at IS NULL AND offer_ends_at IS NULL) OR (offer_price IS NOT NULL AND offer_starts_at IS NOT NULL AND offer_ends_at IS NOT NULL AND offer_price > 0 AND offer_price < price AND offer_starts_at < offer_ends_at AND old_price IS NULL)",
        )

    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes("products")}
    for column in ("offer_starts_at", "offer_ends_at"):
        name = f"ix_products_{column}"
        if name not in indexes:
            op.create_index(name, "products", [column])


def downgrade() -> None:
    # Retain persisted schedules and their invariant. Rolling application code
    # back requires disabling offer writes and resolving live windows first.
    op.execute(sa.text("SELECT 1 FROM products LIMIT 1"))
