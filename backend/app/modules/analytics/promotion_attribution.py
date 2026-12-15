"""Consented promotion observations and transaction-owned conversions.

The subject lock is taken after the caller's policy and business locks. Consent
operations never acquire business row locks after taking it. Checkout bounds
its wait for this optional lock and proceeds if analytics is unavailable.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, get_args
from uuid import UUID, uuid4, uuid5

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics import promotion_intents
from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.analytics.promotion_intents import InvalidPromotionIntent
from app.modules.analytics.promotion_schemas import ReferralProgress, ReferralStage
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.observability.observability import log_event

REFERRAL_STAGES = get_args(ReferralStage)


async def record_referral_progress(
    db: AsyncSession,
    subject: str,
    identity: dict[str, Any],
    epoch: UUID,
    progress: ReferralProgress,
) -> bool:
    """Optional telemetry. No effect on campaign credit, approval, or order state."""
    await lock_subject(db, subject)
    await lock_normal_session(identity, db)
    if await consent_epoch(db, subject) != epoch:
        return False
    buyer_id = await db.scalar(
        text("""
        SELECT u.id FROM portal_users u WHERE u.auth_user_id=:subject AND u.role='buyer'
        AND u.status IN ('pending','pending_approval','email_unverified','active')
    """),
        {"subject": subject},
    )
    if not buyer_id:
        return False
    if not await db.scalar(
        text("SELECT 1 FROM products WHERE id=:product"), {"product": progress.product_id}
    ):
        # Unknown IDs must not turn telemetry into a product-existence oracle.
        return True
    # Scope the random tab ID to this particular opt-in, even across re-consent.
    journey = uuid5(epoch, f"{progress.journey_id}:{progress.product_id}")
    rows = [
        {
            "event_id": uuid5(journey, stage),
            "buyer_id": buyer_id,
            "product_id": progress.product_id,
            "session_id": journey,
            "event_type": stage,
            "metadata_json": {},
        }
        for stage in sorted(set(progress.stages))
    ]
    await db.execute(
        insert(CatalogAnalyticsEvent)
        .values(rows)
        .on_conflict_do_nothing(index_elements=["event_id"])
    )
    await recheck_normal_session(identity, db)
    return True


async def lock_subject(db: AsyncSession, subject: str, *, wait: bool = True) -> bool:
    function = "pg_advisory_xact_lock" if wait else "pg_try_advisory_xact_lock"
    result = await db.scalar(
        text(f"SELECT {function}(hashtextextended(:key, 0))"),
        {"key": "promotion-attribution:" + subject},
    )
    return True if wait else bool(result)


async def consent_epoch(db: AsyncSession, subject: str) -> UUID | None:
    return await db.scalar(
        text("SELECT consent_epoch FROM promotion_attribution_consents WHERE subject=:subject"),
        {"subject": subject},
    )


async def consent_state(db: AsyncSession, subject: str) -> tuple[UUID | None, UUID | None]:
    row = (
        (
            await db.execute(
                text("""
            SELECT
              (SELECT consent_epoch FROM promotion_attribution_consents WHERE subject=:subject) AS epoch,
              (SELECT version FROM promotion_consent_withdrawal_fences
               WHERE subject=:subject AND expires_at > clock_timestamp()) AS version
        """),
                {"subject": subject},
            )
        )
        .mappings()
        .one()
    )
    return row["epoch"], row["version"]


def _state_context(epoch: UUID | None, version: UUID | None) -> dict[str, str | None]:
    return {"epoch": str(epoch) if epoch else None, "version": str(version) if version else None}


async def issue_consent_state_proof(
    db: AsyncSession, subject: str, identity: dict[str, Any]
) -> tuple[UUID | None, UUID | None, str, int]:
    # Anchor freshness before reading the snapshot: if this read is delayed,
    # it must not manufacture a later expiry for older state.
    issued_at = await promotion_intents.database_seconds(db)
    epoch, version = await consent_state(db, subject)
    await recheck_normal_session(identity, db)
    proof = await promotion_intents.issue_intent(
        db,
        subject,
        identity["session_id"],
        "consent_state",
        _state_context(epoch, version),
        issued_at=issued_at,
    )
    remaining = (
        issued_at
        + promotion_intents.INTENT_LIFETIME_SECONDS
        - await promotion_intents.database_seconds(db)
    )
    if not 0 < remaining <= promotion_intents.INTENT_LIFETIME_SECONDS:
        raise promotion_intents.PromotionIntentUnavailable("Consent state snapshot expired")
    # GET remains read-only; subsequent writes take a session-row fence.
    await recheck_normal_session(identity, db)
    return epoch, version, proof, remaining


async def prepare_consent_intent(
    db: AsyncSession,
    subject: str,
    enabled: bool,
    expected_epoch: UUID | None,
    expected_version: UUID | None,
    state_proof: str,
    identity: dict[str, Any],
) -> str:
    await lock_subject(db, subject)
    await lock_normal_session(identity, db)
    await promotion_intents.require_live_preparation_identity(db, identity)
    proof_context = await promotion_intents.verify_intent(
        db, state_proof, subject, identity["session_id"], "consent_state"
    )
    if proof_context != _state_context(expected_epoch, expected_version):
        raise InvalidPromotionIntent("Consent proof does not match expected state")
    epoch, version = await consent_state(db, subject)
    if (epoch, version) != (expected_epoch, expected_version):
        raise InvalidPromotionIntent("Consent state changed")
    await recheck_normal_session(identity, db)
    await promotion_intents.verify_intent(
        db, state_proof, subject, identity["session_id"], "consent_state"
    )
    token = await promotion_intents.issue_intent(
        db,
        subject,
        identity["session_id"],
        "consent",
        {"enabled": enabled, **_state_context(epoch, version)},
    )
    await recheck_normal_session(identity, db)
    await promotion_intents.verify_intent(
        db, state_proof, subject, identity["session_id"], "consent_state"
    )
    return token


async def set_consent(
    db: AsyncSession, subject: str, enabled: bool, intent_token: str, identity: dict[str, Any]
) -> tuple[UUID | None, UUID | None]:
    await lock_subject(db, subject)
    await lock_normal_session(identity, db)
    context = await promotion_intents.verify_intent(
        db, intent_token, subject, identity["session_id"], "consent"
    )
    epoch, version = await consent_state(db, subject)
    if context != {"enabled": enabled, **_state_context(epoch, version)}:
        raise InvalidPromotionIntent("Consent state changed")
    await recheck_normal_session(identity, db)
    await promotion_intents.verify_intent(
        db, intent_token, subject, identity["session_id"], "consent"
    )
    if enabled:
        await db.execute(
            text(
                "INSERT INTO promotion_attribution_consents(subject) VALUES (:subject) "
                "ON CONFLICT (subject) DO NOTHING"
            ),
            {"subject": subject},
        )
        epoch = await consent_epoch(db, subject)
    else:
        # Only withdrawal creates this bounded non-attribution safety marker.
        version = await db.scalar(
            text("""
            INSERT INTO promotion_consent_withdrawal_fences(subject) VALUES (:subject)
            ON CONFLICT (subject) DO UPDATE
            SET version=gen_random_uuid(), expires_at=clock_timestamp()+INTERVAL '29 days'
            RETURNING version
        """),
            {"subject": subject},
        )
        # Cascades are part of the same locked transaction as withdrawal.
        await db.execute(
            text("DELETE FROM promotion_attribution_consents WHERE subject=:subject"),
            {"subject": subject},
        )
        await db.execute(
            text("""
            DELETE FROM catalog_analytics_events
            WHERE buyer_id=(SELECT id FROM portal_users WHERE auth_user_id=:subject)
            AND event_type=ANY(CAST(:stages AS text[]))
        """),
            {"subject": subject, "stages": list(REFERRAL_STAGES)},
        )
        epoch = None
    # The upsert/cascade may itself have waited. Any expiry rolls back the
    # transaction before the successful response is committed.
    await recheck_normal_session(identity, db)
    await promotion_intents.verify_intent(
        db, intent_token, subject, identity["session_id"], "consent"
    )
    return epoch, version


async def _encounter_is_live(db: AsyncSession, observed_at: datetime) -> bool:
    return bool(
        await db.scalar(
            text("""
                SELECT CAST(:observed_at AS timestamptz) > clock_timestamp()-INTERVAL '30 days'
                   AND CAST(:observed_at AS timestamptz) <= clock_timestamp()
            """),
            {"observed_at": observed_at},
        )
    )


async def prepare_observation_intent(
    db: AsyncSession,
    subject: str,
    expected_epoch: UUID,
    revision_id: str,
    age_ms: int,
    identity: dict[str, Any],
) -> tuple[UUID, str]:
    # Anchor the approximate client age once, before the subject/session lock
    # waits. A retry must never obtain a newer timestamp for this capability.
    observed_at = await db.scalar(
        text("SELECT clock_timestamp() - CAST(:age_ms AS bigint) * INTERVAL '1 millisecond'"),
        {"age_ms": age_ms},
    )
    await lock_subject(db, subject)
    await lock_normal_session(identity, db)
    await promotion_intents.require_live_preparation_identity(db, identity)
    if await consent_epoch(db, subject) != expected_epoch:
        raise InvalidPromotionIntent("Consent changed")
    if not await _encounter_is_live(db, observed_at):
        raise InvalidPromotionIntent("Observation encounter expired or is in the future")
    # Callers cannot choose an old discarded ID when requesting a new token.
    observation_id = uuid4()
    token = await promotion_intents.issue_intent(
        db,
        subject,
        identity["session_id"],
        "observation",
        {
            "observation_id": str(observation_id),
            "epoch": str(expected_epoch),
            "revision_id": revision_id,
            "age_ms": age_ms,
            "observed_at": observed_at.isoformat(),
        },
    )
    await recheck_normal_session(identity, db)
    return observation_id, token


async def discard_observation(
    db: AsyncSession,
    subject: str,
    observation_id: str,
    expected_epoch: UUID,
    identity: dict[str, Any],
) -> None:
    await lock_subject(db, subject)
    await lock_normal_session(identity, db)
    if await consent_epoch(db, subject) != expected_epoch:
        return
    # A lost POST may still be in flight. Keep only its UUID, under the current
    # consent, so it cannot recreate the observation after this deletion.
    await db.execute(
        text("""
        INSERT INTO promotion_attribution_discards(subject,observation_id)
        SELECT subject,CAST(:observation_id AS uuid)
        FROM promotion_attribution_consents WHERE subject=:subject
        ON CONFLICT (subject,observation_id) DO NOTHING
    """),
        {"subject": subject, "observation_id": observation_id},
    )
    await recheck_normal_session(identity, db)
    await db.execute(
        text("""
        DELETE FROM promotion_attribution_conversions
        WHERE subject=:subject AND observation_id=CAST(:observation_id AS uuid)
    """),
        {"subject": subject, "observation_id": observation_id},
    )
    await db.execute(
        text("""
        DELETE FROM promotion_attribution_observations
        WHERE subject=:subject AND observation_id=CAST(:observation_id AS uuid)
    """),
        {"subject": subject, "observation_id": observation_id},
    )
    await recheck_normal_session(identity, db)


async def _verify_observation_intent(
    db: AsyncSession,
    subject: str,
    observation_id: str,
    revision_id: str,
    age_ms: int,
    expected_epoch: UUID,
    intent_token: str,
    identity: dict[str, Any],
) -> datetime:
    context = await promotion_intents.verify_intent(
        db, intent_token, subject, identity["session_id"], "observation"
    )
    observed_at_value = context.get("observed_at")
    if context != {
        "observation_id": observation_id,
        "epoch": str(expected_epoch),
        "revision_id": revision_id,
        "age_ms": age_ms,
        "observed_at": observed_at_value,
    } or not isinstance(observed_at_value, str):
        raise InvalidPromotionIntent("Observation intent does not match")
    try:
        observed_at = datetime.fromisoformat(observed_at_value)
    except ValueError as exc:
        raise InvalidPromotionIntent("Invalid observation encounter") from exc
    if observed_at.utcoffset() is None:
        raise InvalidPromotionIntent("Invalid observation encounter")
    return observed_at


async def observe(
    db: AsyncSession,
    subject: str,
    revision_id: str,
    observation_id: str,
    age_ms: int,
    expected_epoch: UUID,
    intent_token: str,
    identity: dict[str, Any],
) -> bool:
    await lock_subject(db, subject)
    observed_at = await _verify_observation_intent(
        db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
    )
    if await consent_epoch(db, subject) != expected_epoch:
        await lock_normal_session(identity, db)
        await _verify_observation_intent(
            db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
        )
        return False
    discarded = await db.scalar(
        text("""
        SELECT EXISTS (
            SELECT 1 FROM promotion_attribution_discards
            WHERE subject=:subject AND observation_id=CAST(:observation_id AS uuid)
        )
    """),
        {"subject": subject, "observation_id": observation_id},
    )
    if discarded:
        await lock_normal_session(identity, db)
        await _verify_observation_intent(
            db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
        )
        return False
    # Review/revocation locks this same revision row FOR UPDATE. Check the
    # decision only after acquiring the row lock, against server-side data.
    revision = await db.scalar(
        text("SELECT id FROM promotion_revisions WHERE id=:revision_id FOR SHARE"),
        {"revision_id": revision_id},
    )
    # Native sign-out does not take the policy lock. Lock the live session
    # after the revision wait, then reverify the proof after both waits.
    await lock_normal_session(identity, db)
    await _verify_observation_intent(
        db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
    )
    if revision is None:
        return False
    decision = await db.scalar(
        text(
            "SELECT action FROM promotion_decisions WHERE revision_id=:revision_id "
            "ORDER BY id DESC LIMIT 1"
        ),
        {"revision_id": revision_id},
    )
    if decision != "approved":
        await recheck_normal_session(identity, db)
        await _verify_observation_intent(
            db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
        )
        return False
    await recheck_normal_session(identity, db)
    await _verify_observation_intent(
        db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
    )
    inserted = await db.scalar(
        text("""
        INSERT INTO promotion_attribution_observations(observation_id,subject,revision_id,observed_at)
        SELECT CAST(:observation_id AS uuid),:subject,:revision_id,CAST(:observed_at AS timestamptz)
        WHERE CAST(:observed_at AS timestamptz) > clock_timestamp()-INTERVAL '30 days'
          AND CAST(:observed_at AS timestamptz) <= clock_timestamp()
        ON CONFLICT (subject,observation_id) DO NOTHING
        RETURNING observation_id
    """),
        {
            "subject": subject,
            "revision_id": revision_id,
            "observation_id": observation_id,
            "observed_at": observed_at,
        },
    )
    await recheck_normal_session(identity, db)
    await _verify_observation_intent(
        db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
    )
    if inserted is not None:
        # INSERT can wait on a concurrently deleted row after evaluating its
        # WHERE clause. Roll back if the encounter expired during that wait.
        if not await _encounter_is_live(db, observed_at):
            raise InvalidPromotionIntent("Observation encounter expired or is in the future")
        return True
    # A retry acknowledges only the same still-live observation. Never update
    # its time, accept a different revision, or revive an expired observation.
    existing = bool(
        await db.scalar(
            text("""
        SELECT EXISTS (
            SELECT 1 FROM promotion_attribution_observations
            WHERE subject=:subject AND observation_id=CAST(:observation_id AS uuid)
              AND revision_id=:revision_id AND observed_at=CAST(:observed_at AS timestamptz)
              AND observed_at > clock_timestamp()-INTERVAL '30 days'
              AND observed_at <= clock_timestamp()
        )
    """),
            {
                "subject": subject,
                "revision_id": revision_id,
                "observation_id": observation_id,
                "observed_at": observed_at,
            },
        )
    )
    await recheck_normal_session(identity, db)
    await _verify_observation_intent(
        db, subject, observation_id, revision_id, age_ms, expected_epoch, intent_token, identity
    )
    return existing


async def record_conversion(
    db: AsyncSession, subject: str, kind: Literal["registration", "order"], source_id: int
) -> None:
    await lock_subject(db, subject)
    # The decision query in the candidate selection is only a hint: it could
    # become stale while waiting for a reviewer. Lock the revision, then read
    # its latest decision in a new statement before attributing the conversion.
    for _ in range(8):
        candidate = (
            (
                await db.execute(
                    text("""
            SELECT o.revision_id,o.observation_id
            FROM promotion_attribution_observations o
            JOIN promotion_attribution_consents c ON c.subject=o.subject
            WHERE o.subject=:subject
              AND o.observed_at > clock_timestamp()-INTERVAL '30 days'
              AND o.observed_at <= clock_timestamp()
              AND (SELECT d.action FROM promotion_decisions d WHERE d.revision_id=o.revision_id
                   ORDER BY d.id DESC LIMIT 1)='approved'
            ORDER BY o.observed_at DESC,o.observation_id DESC LIMIT 1
        """),
                    {"subject": subject},
                )
            )
            .mappings()
            .one_or_none()
        )
        if candidate is None:
            return
        revision_id = candidate["revision_id"]
        await db.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:revision_id FOR SHARE"),
            {"revision_id": revision_id},
        )
        decision = await db.scalar(
            text(
                "SELECT action FROM promotion_decisions WHERE revision_id=:revision_id ORDER BY id DESC LIMIT 1"
            ),
            {"revision_id": revision_id},
        )
        if decision != "approved":
            continue
        await db.execute(
            text("""
            INSERT INTO promotion_attribution_conversions(subject,observation_id,revision_id,kind,source_id,occurred_at)
            SELECT o.subject,o.observation_id,o.revision_id,:kind,:source_id,clock_timestamp()
            FROM promotion_attribution_observations o
            JOIN promotion_attribution_consents c ON c.subject=o.subject
            WHERE o.subject=:subject AND o.observation_id=CAST(:observation_id AS uuid)
              AND o.observed_at > clock_timestamp()-INTERVAL '30 days'
              AND o.observed_at <= clock_timestamp()
            ON CONFLICT (kind,source_id) DO NOTHING
        """),
            {
                "subject": subject,
                "observation_id": str(candidate["observation_id"]),
                "kind": kind,
                "source_id": source_id,
            },
        )
        return


async def best_effort_conversion(
    db: AsyncSession,
    identity: dict[str, Any],
    kind: Literal["registration", "order"],
    source_id: int,
) -> None:
    subject = identity.get("sub")
    if (
        identity.get("support_session_id")
        or not isinstance(subject, str)
        or not 0 < len(subject) <= 128
    ):
        return
    # Flush business writes before opening the savepoint: a business flush
    # failure is never swallowed as an analytics failure.
    await db.flush()
    try:
        async with db.begin_nested():
            # Do not extend unrelated checkout operations' lock timeout. A
            # timeout rolls back to this savepoint and restores the setting.
            prior_timeout = await db.scalar(text("SHOW lock_timeout"))
            await db.execute(text("SELECT set_config('lock_timeout','1s',true)"))
            await record_conversion(db, subject, kind, source_id)
            await db.execute(
                text("SELECT set_config('lock_timeout',:previous,true)"),
                {"previous": prior_timeout},
            )
    except Exception as error:  # noqa: BLE001 - optional analytics is isolated by the savepoint
        log_event(
            action="promotion.attribution.unavailable",
            status=503,
            level="WARN",
            component="analytics",
            error_type=type(error).__name__,
            message="Promotion attribution could not be recorded",
        )
