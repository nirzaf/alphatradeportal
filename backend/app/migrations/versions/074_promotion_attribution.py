"""Add opt-in, short-lived first-party promotion attribution storage."""

from alembic import op

revision = "074_promotion_attribution"
down_revision = "073_order_webhook_outbox"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "074_promotion_attribution",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    # Installation-wide proof generation contains no Buyer or promotion data.
    # Restore sanitation rotates it atomically with the attribution purge.
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_proof_generation (
            id SMALLINT PRIMARY KEY CHECK (id = 1),
            generation UUID NOT NULL DEFAULT gen_random_uuid()
        )
    """)
    op.execute("INSERT INTO promotion_proof_generation(id) VALUES (1) ON CONFLICT (id) DO NOTHING")
    op.execute("""
        CREATE OR REPLACE FUNCTION reseed_promotion_proof_generation() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtextextended('promotion-proof-generation', 0));
            INSERT INTO promotion_proof_generation(id, generation) VALUES (1, gen_random_uuid());
            RETURN NULL;
        END $$
    """)
    # An explicit TRUNCATE must invalidate proofs rather than restore a default
    # generation or leave proof issuance silently operating without a fence.
    op.execute("""
        CREATE OR REPLACE TRIGGER promotion_proof_generation_after_truncate
        AFTER TRUNCATE ON promotion_proof_generation FOR EACH STATEMENT
        EXECUTE FUNCTION reseed_promotion_proof_generation()
    """)
    # Auth schema is installed after Alembic on a fresh database. The opaque
    # subject is validated against a live auth session by the application.
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_consent_withdrawal_fences (
            subject VARCHAR(128) PRIMARY KEY,
            version UUID NOT NULL DEFAULT gen_random_uuid(),
            expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp() + INTERVAL '29 days')
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_attribution_consents (
            subject VARCHAR(128) PRIMARY KEY,
            consent_epoch UUID NOT NULL DEFAULT gen_random_uuid(),
            consented_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_attribution_observations (
            observation_id UUID NOT NULL,
            subject VARCHAR(128) NOT NULL REFERENCES promotion_attribution_consents(subject) ON DELETE CASCADE,
            revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
            observed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (subject, observation_id)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_attribution_discards (
            subject VARCHAR(128) NOT NULL REFERENCES promotion_attribution_consents(subject) ON DELETE CASCADE,
            observation_id UUID NOT NULL,
            discarded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (subject, observation_id)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS promotion_attribution_conversions (
            id BIGSERIAL PRIMARY KEY,
            subject VARCHAR(128) NOT NULL REFERENCES promotion_attribution_consents(subject) ON DELETE CASCADE,
            observation_id UUID NOT NULL,
            revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
            kind VARCHAR(16) NOT NULL CHECK (kind IN ('registration', 'order')),
            source_id BIGINT NOT NULL,
            occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE (kind, source_id)
        )
    """)
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_withdrawal_fence_expiry ON promotion_consent_withdrawal_fences(expires_at, subject)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_observation_expiry ON promotion_attribution_observations(observed_at, subject, observation_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_observation_revision ON promotion_attribution_observations(revision_id, observed_at)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_observation_subject ON promotion_attribution_observations(subject, observed_at, observation_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_discard_expiry ON promotion_attribution_discards(discarded_at, subject, observation_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_conversion_expiry ON promotion_attribution_conversions(occurred_at, id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_conversion_revision ON promotion_attribution_conversions(revision_id, occurred_at)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_promotion_conversion_subject ON promotion_attribution_conversions(subject, observation_id)"
    )


def downgrade() -> None:
    # Reversible only while the opt-in feature holds no Buyer records. Rollback
    # to a release that cannot honour withdrawal or retention must fail closed
    # rather than silently drop consented attribution.
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM promotion_attribution_consents)
               OR EXISTS (SELECT 1 FROM promotion_attribution_observations)
               OR EXISTS (SELECT 1 FROM promotion_attribution_conversions)
               OR EXISTS (SELECT 1 FROM promotion_consent_withdrawal_fences) THEN
                RAISE EXCEPTION 'ROLLBACK_WOULD_DROP_PROMOTION_CONSENT_RECORDS'
                    USING ERRCODE = '23514';
            END IF;
        END $$
    """)
    op.execute(
        "DROP TRIGGER IF EXISTS promotion_proof_generation_after_truncate ON promotion_proof_generation"
    )
    op.execute("DROP FUNCTION IF EXISTS reseed_promotion_proof_generation()")
    op.execute("DROP TABLE IF EXISTS promotion_attribution_conversions")
    op.execute("DROP TABLE IF EXISTS promotion_attribution_discards")
    op.execute("DROP TABLE IF EXISTS promotion_attribution_observations")
    op.execute("DROP TABLE IF EXISTS promotion_attribution_consents")
    op.execute("DROP TABLE IF EXISTS promotion_consent_withdrawal_fences")
    op.execute("DROP TABLE IF EXISTS promotion_proof_generation")
