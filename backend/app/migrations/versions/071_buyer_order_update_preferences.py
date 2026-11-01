"""Add optional Buyer order status notification channel choices."""

from alembic import op

revision = "071_order_update_prefs"
down_revision = "070_task_comments_and_reminders"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "071_order_update_prefs",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(
        "ALTER TABLE buyer_notification_preferences "
        "ADD COLUMN IF NOT EXISTS order_update_in_app BOOLEAN NOT NULL DEFAULT true, "
        "ADD COLUMN IF NOT EXISTS order_update_email BOOLEAN NOT NULL DEFAULT true, "
        "ADD COLUMN IF NOT EXISTS order_update_sms BOOLEAN NOT NULL DEFAULT true"
    )


def downgrade() -> None:
    # Retain preference facts so a rolling application rollback does not erase them.
    op.execute("SELECT 1")
