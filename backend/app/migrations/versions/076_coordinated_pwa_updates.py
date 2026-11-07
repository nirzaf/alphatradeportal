"""Persist self-scoped PWA update requests."""

from alembic import op

revision = "076_coordinated_pwa_updates"
down_revision = "075_meta_facebook_publishing"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "076_coordinated_pwa_updates",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE app_update_requests (
            user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            portal VARCHAR(20) NOT NULL CHECK (portal IN ('buyer','admin','super_admin')),
            deployment_generation VARCHAR(96) NOT NULL
                CHECK (deployment_generation <> '' AND length(deployment_generation) <= 96),
            requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (user_id, portal)
        )
        """
    )


def downgrade() -> None:
    op.drop_table("app_update_requests")
