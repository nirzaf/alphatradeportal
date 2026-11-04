"""Add protected Facebook Page connections and publication receipts."""

from alembic import op

revision = "075_meta_facebook_publishing"
down_revision = "074_promotion_attribution"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "075_meta_facebook_publishing",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "older_release_cannot_preserve_page_credentials_or_publication_receipts",
    ],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE meta_facebook_oauth_states (
            state_hash VARCHAR(64) PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
            handoff_hash VARCHAR(64) UNIQUE CHECK (handoff_hash IS NULL OR handoff_hash ~ '^[0-9a-f]{64}$'),
            portal_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
            auth_user_id VARCHAR(128) NOT NULL,
            auth_session_id VARCHAR(256) NOT NULL,
            role VARCHAR(20) NOT NULL CHECK (role IN ('admin','super_admin')),
            jwt_expires_at BIGINT NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','exchanging','candidates','consumed','failed')),
            candidates_ciphertext TEXT,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        )
        """
    )
    op.execute(
        "CREATE INDEX ix_meta_facebook_oauth_expiry ON meta_facebook_oauth_states(expires_at)"
    )
    op.execute(
        """
        CREATE TABLE meta_facebook_page_connections (
            page_id VARCHAR(64) PRIMARY KEY CHECK (page_id ~ '^[0-9]{1,64}$'),
            page_name VARCHAR(180) NOT NULL,
            access_token_ciphertext TEXT,
            connected BOOLEAN NOT NULL DEFAULT TRUE,
            connected_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            CHECK (NOT connected OR access_token_ciphertext IS NOT NULL)
        )
        """
    )
    op.execute(
        """
        CREATE TABLE meta_facebook_publications (
            operation_id UUID PRIMARY KEY,
            page_id VARCHAR(64) NOT NULL REFERENCES meta_facebook_page_connections(page_id) ON DELETE RESTRICT,
            revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
            request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
            language VARCHAR(2) NOT NULL CHECK (language IN ('en','ta','si')),
            status VARCHAR(16) NOT NULL DEFAULT 'publishing'
                CHECK (status IN ('publishing','published','failed','unknown')),
            provider_post_id VARCHAR(128),
            error_code VARCHAR(32),
            actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE (page_id, revision_id),
            CHECK ((status = 'published') = (provider_post_id IS NOT NULL)),
            CHECK ((status IN ('failed','unknown')) = (error_code IS NOT NULL))
        )
        """
    )
    op.execute(
        "CREATE INDEX ix_meta_facebook_publications_revision ON meta_facebook_publications(revision_id, created_at DESC)"
    )


def downgrade() -> None:
    # Keep connected credentials and externally visible post receipts for recovery.
    op.execute("SELECT 1")
