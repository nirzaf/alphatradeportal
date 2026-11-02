"""Add a disabled-by-default, retryable order event outbox."""

from alembic import op

revision = "073_order_webhook_outbox"
down_revision = "072_promotion_approvals"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "073_order_webhook_outbox",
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
        CREATE TABLE IF NOT EXISTS order_webhook_outbox (
            event_id UUID PRIMARY KEY,
            history_id BIGINT NOT NULL UNIQUE REFERENCES order_status_history(id) ON DELETE RESTRICT,
            receiver_id VARCHAR(64) NOT NULL CHECK (length(receiver_id) > 0),
            order_reference VARCHAR(40) NOT NULL CHECK (length(order_reference) > 0),
            event_status VARCHAR(20) NOT NULL CHECK (
                event_status IN ('approved','rejected','processing','dispatched','delivered','cancelled')
            ),
            occurred_at TIMESTAMPTZ NOT NULL,
            delivery_status VARCHAR(12) NOT NULL DEFAULT 'pending',
            attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
            next_attempt_at TIMESTAMPTZ,
            claim_token UUID,
            claim_until TIMESTAMPTZ,
            terminal_at TIMESTAMPTZ,
            last_error_code VARCHAR(32) CHECK (
                last_error_code IS NULL OR last_error_code IN ('delivery_failed','claim_expired')
            ),
            CHECK (
                (delivery_status = 'pending' AND attempt_count < 5 AND next_attempt_at IS NOT NULL
                 AND claim_token IS NULL AND claim_until IS NULL AND terminal_at IS NULL)
                OR (delivery_status = 'processing' AND attempt_count BETWEEN 1 AND 5
                    AND next_attempt_at IS NULL AND claim_token IS NOT NULL
                    AND claim_until IS NOT NULL AND terminal_at IS NULL)
                OR (delivery_status = 'sent' AND attempt_count BETWEEN 1 AND 5
                    AND next_attempt_at IS NULL AND claim_token IS NULL AND claim_until IS NULL
                    AND terminal_at IS NOT NULL AND last_error_code IS NULL)
                OR (delivery_status = 'failed' AND attempt_count = 5
                    AND next_attempt_at IS NULL AND claim_token IS NULL AND claim_until IS NULL
                    AND terminal_at IS NOT NULL AND last_error_code IS NOT NULL)
            )
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_order_webhook_due "
        "ON order_webhook_outbox(receiver_id,next_attempt_at) WHERE delivery_status='pending'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_order_webhook_claim_expiry "
        "ON order_webhook_outbox(receiver_id,claim_until) WHERE delivery_status='processing'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_order_webhook_terminal "
        "ON order_webhook_outbox(terminal_at) WHERE delivery_status IN ('sent','failed')"
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION guard_order_webhook_event() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                IF OLD.delivery_status NOT IN ('sent','failed') THEN
                    RAISE EXCEPTION 'ORDER_WEBHOOK_EVENT_NOT_TERMINAL';
                END IF;
                RETURN OLD;
            END IF;
            IF ROW(NEW.event_id,NEW.history_id,NEW.receiver_id,NEW.order_reference,
                   NEW.event_status,NEW.occurred_at)
               IS DISTINCT FROM
               ROW(OLD.event_id,OLD.history_id,OLD.receiver_id,OLD.order_reference,
                   OLD.event_status,OLD.occurred_at) THEN
                RAISE EXCEPTION 'ORDER_WEBHOOK_EVENT_IMMUTABLE';
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        "CREATE OR REPLACE TRIGGER order_webhook_event_guard "
        "BEFORE UPDATE OR DELETE ON order_webhook_outbox FOR EACH ROW "
        "EXECUTE FUNCTION guard_order_webhook_event()"
    )


def downgrade() -> None:
    # Preserve queued and terminal events for application rollback and re-upgrade.
    op.execute("SELECT 1")
