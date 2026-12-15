"""Permit incomplete buyer profiles while retaining names for every staff role."""

from alembic import op

revision = "080_buyer_optional_names"
down_revision = "079_whatsapp_completion"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "080_buyer_optional_names",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["destructive_sql", "previous_readers_require_non_null_buyer_names"],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    op.execute("""ALTER TABLE portal_users
        ADD CONSTRAINT staff_names_required CHECK
        (role = 'buyer' OR (business_name IS NOT NULL AND contact_name IS NOT NULL)),
        ALTER COLUMN business_name DROP NOT NULL,
        ALTER COLUMN contact_name DROP NOT NULL""")


def downgrade() -> None:
    raise RuntimeError("Restore the verified recovery point or use compatible forward recovery.")
