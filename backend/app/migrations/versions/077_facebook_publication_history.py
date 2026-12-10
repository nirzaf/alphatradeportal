"""Retain individual Facebook publication attempts for safe recovery."""

from alembic import op

revision = "077_facebook_publication_history"
down_revision = "076_coordinated_pwa_updates"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "077_facebook_publication_history",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "downgrade_preserves_publication_attempt_audit_history",
    ],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS meta_facebook_publication_attempts (
            operation_id UUID PRIMARY KEY,
            page_id VARCHAR(64) NOT NULL
                REFERENCES meta_facebook_page_connections(page_id) ON DELETE RESTRICT,
            revision_id VARCHAR(36) NOT NULL
                REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
            request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
            language VARCHAR(2) NOT NULL CHECK (language IN ('en','ta','si')),
            status VARCHAR(16) NOT NULL DEFAULT 'publishing'
                CHECK (status IN ('publishing','published','failed','unknown')),
            provider_post_id VARCHAR(128),
            error_code VARCHAR(32) CHECK (error_code IS NULL OR error_code IN (
                'session_expired','permission_missing','media_rejected','rate_limited',
                'provider_rejected','provider_unavailable','provider_response_invalid',
                'publication_unconfirmed'
            )),
            retryable BOOLEAN NOT NULL DEFAULT FALSE,
            correlation_id VARCHAR(64) CHECK (
                correlation_id IS NULL OR correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'
            ),
            retry_of_operation_id UUID
                REFERENCES meta_facebook_publication_attempts(operation_id) ON DELETE RESTRICT,
            attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
            mode VARCHAR(12) NOT NULL DEFAULT 'reviewed' CHECK (mode IN ('direct','reviewed')),
            actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            CONSTRAINT uq_meta_facebook_attempt_number
                UNIQUE (page_id, revision_id, attempt_number),
            CONSTRAINT uq_meta_facebook_attempt_retry_parent UNIQUE (retry_of_operation_id),
            CONSTRAINT meta_facebook_attempt_post_id
                CHECK ((status = 'published') = (provider_post_id IS NOT NULL)),
            CONSTRAINT meta_facebook_attempt_error_required
                CHECK ((status IN ('failed','unknown')) = (error_code IS NOT NULL)),
            CONSTRAINT meta_facebook_attempt_retryable
                CHECK (status = 'failed' OR NOT retryable)
        )
        """
    )
    op.execute(
        """
        INSERT INTO meta_facebook_publication_attempts (
            operation_id, page_id, revision_id, request_hash, language, status,
            provider_post_id, error_code, retryable, attempt_number, mode, actor_id,
            created_at, updated_at
        )
        SELECT operation_id, page_id, revision_id, request_hash, language, status,
               provider_post_id, error_code, FALSE, 1, 'reviewed', actor_id,
               created_at, updated_at
        FROM meta_facebook_publications
        ON CONFLICT (operation_id) DO NOTHING
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_meta_facebook_attempt_history "
        "ON meta_facebook_publication_attempts (created_at DESC, operation_id DESC)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_meta_facebook_attempt_intent "
        "ON meta_facebook_publication_attempts (page_id, revision_id, attempt_number DESC)"
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1
                FROM meta_facebook_publications AS publication
                LEFT JOIN meta_facebook_publication_attempts AS attempt
                  ON attempt.operation_id = publication.operation_id
                WHERE attempt.operation_id IS NULL
            ) THEN
                RAISE EXCEPTION 'Facebook publication history backfill is incomplete';
            END IF;
        END $$
        """
    )


def downgrade() -> None:
    # Publication history is an audit/recovery record. Keep it if code is rolled back.
    op.execute("SELECT 1")
