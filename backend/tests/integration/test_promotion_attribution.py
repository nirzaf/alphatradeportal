"""Consented attribution against an isolated, migrated PostgreSQL database."""

import asyncio
import importlib
import time
from datetime import datetime, timedelta
from uuid import UUID, uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.analytics.promotion_attribution import (
    discard_observation,
    lock_subject,
    record_conversion,
    set_consent,
)
from app.modules.analytics.promotion_attribution import (
    observe as record_observation,
)
from app.modules.analytics.promotion_schemas import MAX_OBSERVATION_AGE_MS
from app.modules.analytics.retention import cleanup_promotion_attribution_batch
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session, engine
from sqlalchemy import text

from .test_postgres_flows import ADMIN_HEADERS, BUYER_HEADERS, scalar, submit

pytestmark = pytest.mark.integration
CONSENT = "/api/v1/analytics/promotion-consent"
OBSERVE = "/api/v1/analytics/promotion-observations"


def buyer_claims():
    return {
        "sub": "integration-buyer",
        "session_id": "legacy-ledger-buyer-session",
        "exp": int(time.time()) + 600,
    }


async def wait_for_database_lock(needle, task):
    try:
        async with async_session() as db:
            async with asyncio.timeout(5):
                while True:
                    waiting = await db.scalar(
                        text("""
                        SELECT EXISTS (
                            SELECT 1 FROM pg_stat_activity
                            WHERE datname=current_database() AND pid<>pg_backend_pid()
                              AND wait_event_type='Lock' AND position(:needle in query)>0
                        )
                    """),
                        {"needle": needle},
                    )
                    # PostgreSQL caches statistics for a transaction; release
                    # that snapshot before looking again for a new waiter.
                    await db.commit()
                    if waiting:
                        return
                    if task.done():
                        result = await task
                        pytest.fail(
                            f"Operation ended before waiting: {getattr(result, 'status_code', result)}"
                        )
                    await asyncio.sleep(0.02)
    except BaseException:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        raise


async def wait_for_database_second(target):
    async with async_session() as db:
        async with asyncio.timeout(8):
            while not await db.scalar(
                text("SELECT EXTRACT(EPOCH FROM clock_timestamp()) >= CAST(:target AS bigint)"),
                {"target": target},
            ):
                await asyncio.sleep(0.03)


async def delete_buyer_session():
    async with engine.begin() as db:
        result = await db.execute(
            text("DELETE FROM auth_sessions WHERE id='legacy-ledger-buyer-session'")
        )
        return result.rowcount


@pytest.fixture(autouse=True)
def intent_test_claims(reset_database, monkeypatch):
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token

    async def verifier(token):
        claims = await original(token)
        now = int(time.time())
        return {**claims, "iat": now, "exp": now + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verifier)


async def revision(factory):
    async with async_session.begin() as db:
        admin_id = await db.scalar(text("SELECT id FROM portal_users WHERE role='admin'"))
        return await factory(db, created_by=admin_id)


async def prepare_consent(client, headers, enabled, state=None):
    if state is None or "state_proof" not in state:
        response = await client.get(CONSENT, headers=headers)
        if response.status_code != 200:
            return response
        state = response.json()
    return await client.post(
        f"{CONSENT}/intents",
        headers=headers,
        json={
            "consented": enabled,
            "expected_epoch": state["consent_epoch"],
            "expected_withdrawal_version": state["withdrawal_version"],
            "state_proof": state["state_proof"],
        },
    )


async def change_consent(client, headers, enabled):
    prepared = await prepare_consent(client, headers, enabled)
    if prepared.status_code != 200:
        return prepared
    return await client.put(
        CONSENT,
        headers=headers,
        json={"consented": enabled, "intent_token": prepared.json()["intent_token"]},
    )


async def current_epoch(client, headers):
    response = await client.get(CONSENT, headers=headers)
    return response.json().get("consent_epoch") if response.status_code == 200 else None


async def prepare_observation(client, headers, epoch, revision_id, age_ms=0):
    response = await client.post(
        f"{OBSERVE}/intents",
        headers={**headers, "X-Promotion-Consent-Epoch": epoch},
        json={"revision_id": revision_id, "age_ms": age_ms},
    )
    if response.status_code == 200:
        tokens = getattr(client, "_promotion_test_tokens", {})
        payload = response.json()
        tokens[(headers.get("Authorization"), epoch, payload["observation_id"])] = payload[
            "intent_token"
        ]
        client._promotion_test_tokens = tokens
    return response


async def allocate_observation(client, headers, epoch, revision_id, age_ms=0):
    response = await prepare_observation(client, headers, epoch, revision_id, age_ms)
    assert response.status_code == 200, response.text
    payload = response.json()
    return payload["observation_id"], payload["intent_token"]


async def observe(
    client, headers, revision_id, observation_id=None, age_ms=0, epoch=None, token=None
):
    epoch = epoch or await current_epoch(client, headers) or str(uuid4())
    if token is None:
        tokens = getattr(client, "_promotion_test_tokens", {})
        token = tokens.get((headers.get("Authorization"), epoch, observation_id))
        if token is None:
            prepared = await prepare_observation(client, headers, epoch, revision_id, age_ms)
            if prepared.status_code != 200:
                return prepared
            token = prepared.json()["intent_token"]
            observation_id = observation_id or prepared.json()["observation_id"]
    return await client.post(
        OBSERVE,
        headers={**headers, "X-Promotion-Consent-Epoch": epoch},
        json={
            "revision_id": revision_id,
            "observation_id": observation_id,
            "age_ms": age_ms,
            "intent_token": token,
        },
    )


async def discard(client, headers, observation_id, epoch=None):
    epoch = epoch or await current_epoch(client, headers) or str(uuid4())
    return await client.delete(
        f"{OBSERVE}/{observation_id}", headers={**headers, "X-Promotion-Consent-Epoch": epoch}
    )


async def report(client, revision_id, headers=ADMIN_HEADERS):
    return await client.get(f"/api/v1/admin/analytics/promotions/{revision_id}", headers=headers)


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_opt_in_approval_latest_withdrawal_and_aggregate_permissions(
    api_client, approved_promotion_revision
):
    first = await revision(approved_promotion_revision)
    second = await revision(approved_promotion_revision)
    initial = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert initial["consented"] is False and initial["consent_epoch"] is None
    without_consent = await observe(api_client, BUYER_HEADERS, first)
    assert without_consent.status_code == 409
    assert without_consent.headers["cache-control"] == "no-store"
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    granted = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    assert granted["consented"] is True and granted["consent_epoch"]
    assert (
        await api_client.post(
            OBSERVE,
            headers={**BUYER_HEADERS, "X-Promotion-Consent-Epoch": granted["consent_epoch"]},
            json={
                "revision_id": first,
                "observation_id": str(uuid4()),
                "age_ms": 0,
                "product_id": 1,
            },
        )
    ).status_code == 422
    assert (await observe(api_client, BUYER_HEADERS, str(uuid4()))).json() == {"accepted": False}
    prior_observation, _ = await allocate_observation(
        api_client, BUYER_HEADERS, granted["consent_epoch"], first
    )
    assert (await observe(api_client, BUYER_HEADERS, first, prior_observation)).json() == {
        "accepted": True
    }
    assert (await observe(api_client, BUYER_HEADERS, second, prior_observation)).status_code == 409
    assert (await observe(api_client, BUYER_HEADERS, first)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, second)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, first, prior_observation)).json() == {
        "accepted": True
    }
    async with async_session.begin() as db:
        await record_conversion(db, "integration-buyer", "order", 99)
    first_report = await report(api_client, first)
    second_report = await report(api_client, second)
    assert first_report.json() == {
        "revision_id": first,
        "observations": 1,
        "registrations": 0,
        "orders": 0,
    }
    assert second_report.json() == {
        "revision_id": second,
        "observations": 1,
        "registrations": 0,
        "orders": 1,
    }
    assert (await report(api_client, first, BUYER_HEADERS)).status_code == 403
    assert (
        await report(api_client, first, {"Authorization": "Bearer super-token"})
    ).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE permission_code='reports.read' AND access_role_id=(SELECT id FROM access_roles WHERE key='system_admin')"
            )
        )
    assert (await report(api_client, first)).status_code == 403
    withdrawn = (await change_consent(api_client, BUYER_HEADERS, False)).json()
    assert withdrawn["consented"] is False and withdrawn["consent_epoch"] is None
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0


async def add_preprofile(monkeypatch, *, subject="fresh-buyer"):
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified) VALUES (:id,'Buyer',:email,true,'+94771234567',true)"
            ),
            {"id": subject, "email": subject + "@example.test"},
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES (:session,:id,:token,NOW()+INTERVAL '1 day',NOW())"
            ),
            {"id": subject, "session": subject + "-session", "token": subject + "-token"},
        )

    async def verifier(token):
        if token == subject + "-token":
            now = int(time.time())
            return {
                "sub": subject,
                "session_id": subject + "-session",
                "iat": now,
                "exp": now + 600,
                "phone_number_verified": True,
                "phone_number": "+94771234567",
            }
        return await original(token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verifier)
    return {"Authorization": "Bearer " + subject + "-token"}


PROFILE = {
    "business_name": "New shop",
    "contact_name": "Buyer",
    "province": "Western",
    "district": "Colombo",
    "city": "Bambalapitiya",
    "language_preference": "en",
}


async def test_verified_preprofile_registration_replay_and_session_denial(
    api_client, monkeypatch, approved_promotion_revision
):
    headers = await add_preprofile(monkeypatch)
    promo = await revision(approved_promotion_revision)
    consent = await change_consent(api_client, headers, True)
    assert consent.status_code == 200
    epoch = consent.json()["consent_epoch"]
    assert (await observe(api_client, headers, promo)).status_code == 200
    created = await api_client.post("/api/v1/onboarding/profile", headers=headers, json=PROFILE)
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "pending_approval"
    assert (
        await api_client.post("/api/v1/onboarding/profile", headers=headers, json=PROFILE)
    ).status_code == 201
    assert (await report(api_client, promo)).json()["registrations"] == 1
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='fresh-buyer-session'"))
    assert (await change_consent(api_client, headers, False)).status_code == 401
    assert (await discard(api_client, headers, str(uuid4()), epoch)).status_code == 401


async def test_preprofile_analytics_failure_preserves_submission(
    api_client, monkeypatch, approved_promotion_revision
):
    import app.modules.analytics.promotion_attribution as attribution

    headers = await add_preprofile(monkeypatch)
    promo = await revision(approved_promotion_revision)
    await change_consent(api_client, headers, True)
    await observe(api_client, headers, promo)

    async def broken(db, *_args):
        await db.execute(text("SELECT 1/0"))

    monkeypatch.setattr(attribution, "record_conversion", broken)
    result = await api_client.post("/api/v1/onboarding/profile", headers=headers, json=PROFILE)
    assert result.status_code == 201, result.text
    assert result.json()["status"] == "pending_approval"
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0


async def test_preprofile_requires_current_verified_phone(api_client, monkeypatch):
    headers = await add_preprofile(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE auth_users SET phone_number_verified=false WHERE id='fresh-buyer'")
        )
    assert (await change_consent(api_client, headers, True)).status_code == 403
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_consent_does_not_transfer_between_buyers(
    api_client, monkeypatch, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    await change_consent(api_client, BUYER_HEADERS, True)
    await observe(api_client, BUYER_HEADERS, promo)
    second = await add_preprofile(monkeypatch)
    other_state = (await api_client.get(CONSENT, headers=second)).json()
    assert other_state["consented"] is False and other_state["consent_epoch"] is None
    assert (await observe(api_client, second, promo)).status_code == 409
    result = await api_client.post("/api/v1/onboarding/profile", headers=second, json=PROFILE)
    assert result.status_code == 201, result.text
    assert (await report(api_client, promo)).json() == {
        "revision_id": promo,
        "observations": 1,
        "registrations": 0,
        "orders": 0,
    }


async def test_report_rechecks_permission_after_policy_lock(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    async with async_session() as db:
        await policy_lock(db, exclusive=True)
        pending = asyncio.create_task(report(api_client, promo))
        await asyncio.sleep(0.1)
        assert not pending.done()
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE permission_code='reports.read' AND access_role_id=(SELECT id FROM access_roles WHERE key='system_admin')"
            )
        )
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 403


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_checkout_idempotency_and_later_cancellation(api_client, approved_promotion_revision):
    promo = await revision(approved_promotion_revision)
    assert (await change_consent(api_client, BUYER_HEADERS, True)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, promo)).status_code == 200
    first, replay = await asyncio.gather(
        submit(api_client, quantity=1, key="promotion-test-key"),
        submit(api_client, quantity=1, key="promotion-test-key"),
    )
    assert first.status_code == replay.status_code == 200, (first.text, replay.text)
    assert first.json()["order_number"] == replay.json()["order_number"]
    order_number = first.json()["order_number"]
    cancelled = await api_client.post(
        f"/api/v1/orders/{order_number}/cancel",
        headers=BUYER_HEADERS,
        json={"reason": "No longer needed"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert (await report(api_client, promo)).json()["orders"] == 1
    assert (
        await scalar("SELECT count(*) FROM promotion_attribution_conversions WHERE kind='order'")
        == 1
    )
    second = await submit(api_client, quantity=1, key="promotion-rejected-order")
    assert second.status_code == 200, second.text
    async with async_session() as db:
        order_id = await db.scalar(
            text("SELECT id FROM orders WHERE order_number=:number"),
            {"number": second.json()["order_number"]},
        )
    rejected = await api_client.post(
        f"/api/v1/admin/orders/{order_id}/reject",
        headers=ADMIN_HEADERS,
        json={"reason": "Not approved"},
    )
    assert rejected.status_code == 200, rejected.text
    assert (await report(api_client, promo)).json()["orders"] == 2


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_revocation_wins_over_waiting_observation_but_preserves_earlier_capture(
    api_client, approved_promotion_revision
):
    fallback = await revision(approved_promotion_revision)
    promo = await revision(approved_promotion_revision)
    await change_consent(api_client, BUYER_HEADERS, True)
    assert (await observe(api_client, BUYER_HEADERS, fallback)).json() == {"accepted": True}
    previous_id, _ = await allocate_observation(
        api_client, BUYER_HEADERS, await current_epoch(api_client, BUYER_HEADERS), promo
    )
    assert (await observe(api_client, BUYER_HEADERS, promo, previous_id)).json() == {
        "accepted": True
    }
    async with async_session.begin() as db:
        await record_conversion(db, "integration-buyer", "order", 110)
    async with async_session() as db:
        await db.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": promo}
        )
        await db.execute(
            text("""
            INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason)
            SELECT CAST(:operation AS uuid),repeat('f',64),draft_id,id,
                   (SELECT id FROM portal_users WHERE role='super_admin'), 'revoked','Revoked in test'
            FROM promotion_revisions WHERE id=:id
        """),
            {"operation": str(uuid4()), "id": promo},
        )
        pending = asyncio.create_task(observe(api_client, BUYER_HEADERS, promo))
        await asyncio.sleep(0.1)
        assert not pending.done()
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).json() == {"accepted": False}
    assert (await observe(api_client, BUYER_HEADERS, promo, previous_id)).json() == {
        "accepted": False
    }
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 2
    async with async_session.begin() as db:
        await record_conversion(db, "integration-buyer", "order", 111)
    assert (await report(api_client, promo)).json()["orders"] == 1
    assert (await report(api_client, fallback)).json()["orders"] == 1


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_conversion_rechecks_approval_after_waiting_for_revocation(
    api_client, approved_promotion_revision
):
    fallback = await revision(approved_promotion_revision)
    latest = await revision(approved_promotion_revision)
    await change_consent(api_client, BUYER_HEADERS, True)
    await observe(api_client, BUYER_HEADERS, fallback)
    await observe(api_client, BUYER_HEADERS, latest)

    async def convert():
        async with async_session.begin() as db:
            await record_conversion(db, "integration-buyer", "order", 112)

    async with async_session() as db:
        await db.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": latest}
        )
        await db.execute(
            text("""
            INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason)
            SELECT CAST(:operation AS uuid),repeat('f',64),draft_id,id,
                   (SELECT id FROM portal_users WHERE role='super_admin'), 'revoked','Revoked in test'
            FROM promotion_revisions WHERE id=:id
        """),
            {"operation": str(uuid4()), "id": latest},
        )
        pending = asyncio.create_task(convert())
        await asyncio.sleep(0.1)
        assert not pending.done()
        await db.commit()
        await asyncio.wait_for(pending, timeout=5)
    assert (await report(api_client, latest)).json()["orders"] == 0
    assert (await report(api_client, fallback)).json()["orders"] == 1


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_savepoint_failure_does_not_break_checkout_and_later_rollback_drops_conversion(
    api_client, monkeypatch, approved_promotion_revision
):
    import app.modules.analytics.promotion_attribution as attribution
    import app.modules.orders.router as orders

    promo = await revision(approved_promotion_revision)
    assert (await change_consent(api_client, BUYER_HEADERS, True)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, promo)).status_code == 200
    original_record = attribution.record_conversion

    async def broken(db, *_args):
        await db.execute(text("SELECT 1/0"))

    monkeypatch.setattr(attribution, "record_conversion", broken)
    succeeded = await submit(api_client, quantity=1, key="analytics-failure")
    assert succeeded.status_code == 200, succeeded.text
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0
    monkeypatch.setattr(attribution, "record_conversion", original_record)
    original_log = orders.log_event

    def break_after_conversion(**kwargs):
        if kwargs.get("action") == "email.outbox.queued":
            raise RuntimeError("test rollback")
        return original_log(**kwargs)

    monkeypatch.setattr(orders, "log_event", break_after_conversion)
    assert (await submit(api_client, quantity=1, key="analytics-rollback")).status_code == 500
    assert await scalar("SELECT count(*) FROM orders") == 1
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_30_day_window_and_bounded_cleanup(api_client, approved_promotion_revision):
    promo = await revision(approved_promotion_revision)
    assert (await change_consent(api_client, BUYER_HEADERS, True)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, promo)).status_code == 200
    assert (await observe(api_client, BUYER_HEADERS, promo)).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_observations SET observed_at=clock_timestamp()-INTERVAL '30 days 1 second'"
            )
        )
        await record_conversion(db, "integration-buyer", "order", 100)
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0
    assert (await report(api_client, promo)).json()["observations"] == 0
    async with async_session.begin() as db:
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 1
    async with async_session.begin() as db:
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    assert (await observe(api_client, BUYER_HEADERS, promo)).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_observations SET observed_at=clock_timestamp()-INTERVAL '29 days 23 hours'"
            )
        )
        await record_conversion(db, "integration-buyer", "order", 101)
    assert (await report(api_client, promo)).json()["orders"] == 1
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_conversions SET occurred_at=clock_timestamp()-INTERVAL '30 days'"
            )
        )
    assert (await report(api_client, promo)).json()["orders"] == 0
    async with async_session.begin() as db:
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_withdrawal_serializes_with_observation(api_client, approved_promotion_revision):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    await observe(api_client, BUYER_HEADERS, promo)
    observation_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        await db.execute(
            text("DELETE FROM promotion_attribution_consents WHERE subject='integration-buyer'")
        )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await asyncio.sleep(0.1)
        assert not pending.done()
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).json() == {"accepted": False}
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_withdrawal_serializes_with_conversion(api_client, approved_promotion_revision):
    promo = await revision(approved_promotion_revision)
    await change_consent(api_client, BUYER_HEADERS, True)
    await observe(api_client, BUYER_HEADERS, promo)
    async with async_session() as db:
        await record_conversion(db, "integration-buyer", "order", 300)
        withdrawing = asyncio.create_task(change_consent(api_client, BUYER_HEADERS, False))
        await asyncio.sleep(0.1)
        assert not withdrawing.done()
        await db.commit()
        assert (await asyncio.wait_for(withdrawing, timeout=5)).status_code == 200
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_support_denied_and_busy_withdrawal_does_not_block_order(
    api_client, monkeypatch, approved_promotion_revision, initialized_inventory_ledger
):
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token

    async def verifier(token):
        if token == "support-test-token":
            return {
                "sub": "integration-buyer",
                "support_session_id": str(uuid4()),
                "support_actor_id": 5,
                "support_role": "buyer",
                "support_target_id": 1,
            }
        return await original(token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verifier)
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    await observe(api_client, BUYER_HEADERS, promo)
    support = {"Authorization": "Bearer support-test-token"}
    assert (await change_consent(api_client, support, False)).status_code == 403
    assert (await observe(api_client, support, promo)).status_code == 403
    assert (await discard(api_client, support, str(uuid4()))).status_code == 403
    assert (await discard(api_client, ADMIN_HEADERS, str(uuid4()), epoch)).status_code == 403
    assert (
        await discard(api_client, {"Authorization": "Bearer super-token"}, str(uuid4()), epoch)
    ).status_code == 403
    assert (await report(api_client, promo, support)).status_code == 403
    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        await db.execute(
            text("DELETE FROM promotion_attribution_consents WHERE subject='integration-buyer'")
        )
        order = await asyncio.wait_for(
            submit(api_client, quantity=1, key="withdrawal-race"), timeout=10
        )
        assert order.status_code == 200, order.text
        await db.commit()
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_age_selects_latest_encounter_and_retry_does_not_extend_retention(
    api_client, approved_promotion_revision
):
    most_recent = await revision(approved_promotion_revision)
    older = await revision(approved_promotion_revision)
    consent = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    epoch = consent["consent_epoch"]
    most_recent_id, _ = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, most_recent, 86_400_000
    )
    assert (
        await observe(api_client, BUYER_HEADERS, most_recent, most_recent_id, 86_400_000, epoch)
    ).json() == {"accepted": True}
    assert (
        await observe(api_client, BUYER_HEADERS, older, age_ms=7 * 86_400_000, epoch=epoch)
    ).json() == {"accepted": True}
    async with async_session() as db:
        row = (
            (
                await db.execute(
                    text("""
                SELECT observed_at,clock_timestamp() AS now
                FROM promotion_attribution_observations
                WHERE subject='integration-buyer' AND observation_id=CAST(:id AS uuid)
            """),
                    {"id": most_recent_id},
                )
            )
            .mappings()
            .one()
        )
    original_time = row["observed_at"]
    assert 86_400 <= (row["now"] - original_time).total_seconds() < 86_405
    assert (
        await observe(api_client, BUYER_HEADERS, most_recent, most_recent_id, 0, epoch)
    ).status_code == 409
    assert (
        await observe(api_client, BUYER_HEADERS, most_recent, most_recent_id, 86_400_000, epoch)
    ).json() == {"accepted": True}
    async with async_session.begin() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT observed_at FROM promotion_attribution_observations WHERE observation_id=CAST(:id AS uuid)"
                ),
                {"id": most_recent_id},
            )
            == original_time
        )
        await record_conversion(db, "integration-buyer", "order", 401)
    assert (await report(api_client, most_recent)).json()["orders"] == 1
    assert (await report(api_client, older)).json()["orders"] == 0

    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_observations SET observed_at=clock_timestamp()-INTERVAL '30 days 1 second' WHERE observation_id=CAST(:id AS uuid)"
            ),
            {"id": most_recent_id},
        )
    assert (
        await observe(api_client, BUYER_HEADERS, most_recent, most_recent_id, 86_400_000, epoch)
    ).json() == {"accepted": False}
    async with async_session.begin() as db:
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    # Conversion retention is independent; it remains deletable even after the
    # observation's original encounter time has expired.
    assert (await report(api_client, most_recent)).json()["orders"] == 1
    assert (await discard(api_client, BUYER_HEADERS, most_recent_id, epoch)).status_code == 204
    assert (await report(api_client, most_recent)).json()["orders"] == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_prepared_encounter_time_and_revision_are_fixed_across_retries(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    other_promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    age_ms = 60_000
    observation_id, token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo, age_ms
    )
    async with async_session() as db:
        prepared_by = await db.scalar(text("SELECT clock_timestamp()"))
    await asyncio.sleep(0.3)
    result = await observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
    assert result.json() == {"accepted": True}
    async with async_session() as db:
        row = (
            (
                await db.execute(
                    text("""
                    SELECT observed_at, clock_timestamp() AS now
                    FROM promotion_attribution_observations WHERE observation_id=CAST(:id AS uuid)
                """),
                    {"id": observation_id},
                )
            )
            .mappings()
            .one()
        )
    observed_at = row["observed_at"]
    assert observed_at + timedelta(milliseconds=age_ms) <= prepared_by
    assert row["now"] - observed_at >= timedelta(milliseconds=age_ms + 250)
    assert (
        await observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
    ).json() == {"accepted": True}
    assert (
        await observe(api_client, BUYER_HEADERS, other_promo, observation_id, age_ms, epoch, token)
    ).status_code == 409
    assert (
        await observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms - 1, epoch, token)
    ).status_code == 409
    async with async_session() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT observed_at FROM promotion_attribution_observations WHERE observation_id=CAST(:id AS uuid)"
                ),
                {"id": observation_id},
            )
            == observed_at
        )


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_preparation_wait_does_not_extend_the_encounter_window(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(
            prepare_observation(
                api_client, BUYER_HEADERS, epoch, promo, MAX_OBSERVATION_AGE_MS - 500
            )
        )
        await wait_for_database_lock("pg_advisory_xact_lock(hashtextextended", pending)
        await asyncio.sleep(0.8)
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_expired_observation_cannot_be_revived_by_replaying_its_live_intent(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    age_ms = MAX_OBSERVATION_AGE_MS - 3_000
    observation_id, token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo, age_ms
    )
    first = await observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
    assert first.json() == {"accepted": True}

    async with async_session() as db:
        async with asyncio.timeout(8):
            while not await db.scalar(
                text("""
                SELECT observed_at <= clock_timestamp()-INTERVAL '30 days'
                FROM promotion_attribution_observations
                WHERE observation_id=CAST(:id AS uuid)
            """),
                {"id": observation_id},
            ):
                await asyncio.sleep(0.05)
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
        await db.commit()

    # Prove the capability itself is still live after physical cleanup.
    from app.modules.analytics.promotion_intents import verify_intent

    async with async_session() as db:
        await verify_intent(
            db, token, "integration-buyer", "legacy-ledger-buyer-session", "observation"
        )
    unchanged = await observe(
        api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token
    )
    assert unchanged.json() == {"accepted": False}
    # Claiming the encounter happened just now cannot revive the same proof.
    replay = await observe(api_client, BUYER_HEADERS, promo, observation_id, 0, epoch, token)
    assert replay.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_age_and_epoch_boundaries_are_rejected_without_side_effects(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    consent = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    epoch = consent["consent_epoch"]
    for age in (-1, MAX_OBSERVATION_AGE_MS, MAX_OBSERVATION_AGE_MS + 1, True, 0.5, "1"):
        response = await observe(api_client, BUYER_HEADERS, promo, age_ms=age, epoch=epoch)
        assert response.status_code == 422, response.text
    no_age = await api_client.post(
        OBSERVE,
        headers={**BUYER_HEADERS, "X-Promotion-Consent-Epoch": epoch},
        json={"revision_id": promo, "observation_id": str(uuid4())},
    )
    assert no_age.status_code == 422
    no_epoch = await api_client.post(
        OBSERVE,
        headers=BUYER_HEADERS,
        json={"revision_id": promo, "observation_id": str(uuid4()), "age_ms": 0},
    )
    assert no_epoch.status_code == 422
    assert (
        await api_client.delete(f"{OBSERVE}/{uuid4()}", headers=BUYER_HEADERS)
    ).status_code == 422
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    assert (
        await observe(
            api_client, BUYER_HEADERS, promo, age_ms=MAX_OBSERVATION_AGE_MS - 10_000, epoch=epoch
        )
    ).json() == {"accepted": True}
    assert (
        await scalar(
            "SELECT count(*) FROM promotion_attribution_observations WHERE observed_at > clock_timestamp()"
        )
        == 0
    )


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_observation_that_expires_waiting_for_subject_lock_is_rejected(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo, MAX_OBSERVATION_AGE_MS - 500
    )
    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(
            observe(
                api_client,
                BUYER_HEADERS,
                promo,
                observation_id,
                age_ms=MAX_OBSERVATION_AGE_MS - 500,
                epoch=epoch,
                token=token,
            )
        )
        await asyncio.sleep(0.8)
        assert not pending.done()
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).json() == {"accepted": False}
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_anchored_encounter_expires_while_waiting_for_revision_lock(
    api_client, approved_promotion_revision
):
    from app.modules.analytics.promotion_intents import verify_intent

    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    age_ms = MAX_OBSERVATION_AGE_MS - 5_000
    observation_id, token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo, age_ms
    )
    async with async_session() as db:
        context = await verify_intent(
            db, token, "integration-buyer", "legacy-ledger-buyer-session", "observation"
        )
        expires = await db.scalar(
            text("SELECT EXTRACT(EPOCH FROM CAST(:observed_at AS timestamptz)+INTERVAL '30 days')"),
            {"observed_at": datetime.fromisoformat(context["observed_at"])},
        )
    async with async_session() as blocker:
        await blocker.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": promo}
        )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
        )
        await wait_for_database_lock("FROM promotion_revisions", pending)
        await wait_for_database_second(int(expires) + 1)
        await blocker.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.json() == {"accepted": False}
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_encounter_expiring_during_concurrent_observation_delete_cannot_reappear(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    age_ms = MAX_OBSERVATION_AGE_MS - 5_000
    observation_id, token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo, age_ms
    )
    first = await observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
    assert first.json() == {"accepted": True}

    async with async_session() as deleting:
        expires = await deleting.scalar(
            text("""
                DELETE FROM promotion_attribution_observations
                WHERE observation_id=CAST(:id AS uuid)
                RETURNING EXTRACT(EPOCH FROM observed_at + INTERVAL '30 days')
            """),
            {"id": observation_id},
        )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, age_ms, epoch, token)
        )
        await wait_for_database_lock("INSERT INTO promotion_attribution_observations", pending)
        await wait_for_database_second(int(expires) + 1)
        await deleting.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_discard_is_subject_scoped_idempotent_and_preserves_other_history(
    api_client, monkeypatch, approved_promotion_revision
):
    first, second = (
        await revision(approved_promotion_revision),
        await revision(approved_promotion_revision),
    )
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    old_id, _ = await allocate_observation(api_client, BUYER_HEADERS, epoch, first)
    lost_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, second)
    await observe(api_client, BUYER_HEADERS, first, old_id, epoch=epoch)
    async with async_session.begin() as db:
        await record_conversion(db, "integration-buyer", "order", 410)
    await observe(api_client, BUYER_HEADERS, second, lost_id, epoch=epoch)
    async with async_session.begin() as db:
        await record_conversion(db, "integration-buyer", "order", 411)
        await record_conversion(db, "integration-buyer", "registration", 412)

    other = await add_preprofile(monkeypatch)
    other_epoch = (await change_consent(api_client, other, True)).json()["consent_epoch"]
    other_id, _ = await allocate_observation(api_client, other, other_epoch, second)
    assert (await observe(api_client, other, second, other_id, epoch=other_epoch)).json() == {
        "accepted": True
    }
    async with async_session.begin() as db:
        await record_conversion(db, "fresh-buyer", "order", 413)
    assert (await discard(api_client, other, old_id, other_epoch)).status_code == 204
    assert (await report(api_client, first)).json()["orders"] == 1
    assert (await discard(api_client, other, lost_id, other_epoch)).status_code == 204
    assert (await report(api_client, second)).json()["orders"] == 2
    assert (await discard(api_client, other, other_id, other_epoch)).status_code == 204
    assert (await report(api_client, second)).json()["orders"] == 1

    response = await discard(api_client, BUYER_HEADERS, lost_id, epoch)
    assert response.status_code == 204 and response.content == b""
    assert response.headers["cache-control"] == "no-store"
    assert (await discard(api_client, BUYER_HEADERS, lost_id, epoch)).status_code == 204
    assert (await current_epoch(api_client, BUYER_HEADERS)) == epoch
    assert (await report(api_client, first)).json()["orders"] == 1
    assert (await report(api_client, second)).json()["orders"] == 0
    assert (await report(api_client, second)).json()["registrations"] == 0
    assert (
        await observe(api_client, BUYER_HEADERS, second, lost_id, epoch=epoch, token=token)
    ).json() == {"accepted": False}


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_withdraw_reconsent_invalidates_old_post_and_delete_epochs(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    first = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    epoch = first["consent_epoch"]
    lost_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    assert (await change_consent(api_client, BUYER_HEADERS, True)).json() == first
    assert (await discard(api_client, BUYER_HEADERS, lost_id, epoch)).status_code == 204
    assert await scalar("SELECT count(*) FROM promotion_attribution_discards") == 1
    withdrawn = await change_consent(api_client, BUYER_HEADERS, False)
    assert withdrawn.json()["consented"] is False and withdrawn.json()["consent_epoch"] is None
    assert await scalar("SELECT count(*) FROM promotion_attribution_discards") == 0
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0
    next_epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    assert next_epoch != epoch
    assert (
        await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch, token=token)
    ).json() == {"accepted": False}
    next_id, _ = await allocate_observation(api_client, BUYER_HEADERS, next_epoch, promo)
    assert (await observe(api_client, BUYER_HEADERS, promo, next_id, epoch=next_epoch)).json() == {
        "accepted": True
    }
    assert (await discard(api_client, BUYER_HEADERS, next_id, epoch)).status_code == 204
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 1
    assert await scalar("SELECT count(*) FROM promotion_attribution_discards") == 0
    assert (await discard(api_client, BUYER_HEADERS, next_id, next_epoch)).status_code == 204
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_discards SET discarded_at=clock_timestamp()-INTERVAL '30 days 1 second'"
            )
        )
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    assert await scalar("SELECT count(*) FROM promotion_attribution_discards") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_consent_get_without_choice_does_not_store_attribution(api_client):
    from app.main import app
    from app.platform.database.database import get_db

    async def read_only_db():
        async with async_session() as db:
            await db.execute(text("SET TRANSACTION READ ONLY"))
            yield db

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = read_only_db
    try:
        for _ in range(2):
            response = await api_client.get(CONSENT, headers=BUYER_HEADERS)
            assert response.json()["consented"] is False
            assert response.json()["consent_epoch"] is None
            assert response.json()["withdrawal_version"] is None
            assert response.json()["state_proof"]
            assert 0 < response.json()["state_proof_expires_in"] <= 900
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
    for table in (
        "promotion_attribution_consents",
        "promotion_attribution_observations",
        "promotion_attribution_conversions",
        "promotion_attribution_discards",
        "promotion_consent_withdrawal_fences",
    ):
        assert await scalar(f"SELECT count(*) FROM {table}") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_withdrawal_marker_is_minimal_and_only_created_after_withdrawal(api_client):
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    prepared = await prepare_consent(api_client, BUYER_HEADERS, True, state)
    assert prepared.status_code == 200
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 0
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    grant = await api_client.put(
        CONSENT,
        headers=BUYER_HEADERS,
        json={"consented": True, "intent_token": prepared.json()["intent_token"]},
    )
    assert grant.status_code == 200
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 0
    granted = grant.json()
    withdrawal = await prepare_consent(api_client, BUYER_HEADERS, False, granted)
    response = await api_client.put(
        CONSENT,
        headers=BUYER_HEADERS,
        json={"consented": False, "intent_token": withdrawal.json()["intent_token"]},
    )
    assert response.status_code == 200
    withdrawn = response.json()
    assert withdrawn["consented"] is False and withdrawn["consent_epoch"] is None
    assert UUID(withdrawn["withdrawal_version"])
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    async with async_session() as db:
        columns = (
            (
                await db.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='promotion_consent_withdrawal_fences' ORDER BY ordinal_position"
                    )
                )
            )
            .scalars()
            .all()
        )
        remaining = await db.scalar(
            text(
                "SELECT extract(epoch FROM expires_at-clock_timestamp()) FROM promotion_consent_withdrawal_fences WHERE subject='integration-buyer'"
            )
        )
    assert columns == ["subject", "version", "expires_at"]
    assert 29 * 24 * 60 * 60 - 5 <= remaining <= 29 * 24 * 60 * 60
    # The normal five-minute worker cadence fits comfortably inside 30 days.
    assert remaining + 5 * 60 < 30 * 24 * 60 * 60
    second_tab = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert {key: second_tab[key] for key in withdrawn} == withdrawn
    assert (await prepare_consent(api_client, BUYER_HEADERS, True, state)).status_code == 409
    regrant = await change_consent(api_client, BUYER_HEADERS, True)
    assert regrant.status_code == 200
    assert regrant.json()["withdrawal_version"] == withdrawn["withdrawal_version"]
    stale_withdrawal = await api_client.put(
        CONSENT,
        headers=BUYER_HEADERS,
        json={"consented": False, "intent_token": withdrawal.json()["intent_token"]},
    )
    assert stale_withdrawal.status_code == 409
    assert (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()["consented"] is True
    second_withdrawal = await change_consent(api_client, BUYER_HEADERS, False)
    assert second_withdrawal.status_code == 200
    assert second_withdrawal.json()["withdrawal_version"] != withdrawn["withdrawal_version"]
    async with async_session() as db:
        renewed_remaining = await db.scalar(
            text(
                "SELECT extract(epoch FROM expires_at-clock_timestamp()) FROM promotion_consent_withdrawal_fences WHERE subject='integration-buyer'"
            )
        )
    assert 29 * 24 * 60 * 60 - 5 <= renewed_remaining <= 29 * 24 * 60 * 60
    assert renewed_remaining + 5 * 60 < 30 * 24 * 60 * 60


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_intent_signing_without_configured_secret_fails_closed(api_client, monkeypatch):
    from app.platform.settings.config import settings

    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    monkeypatch.setattr(settings, "invoice_signing_secret", "")
    result = await prepare_consent(api_client, BUYER_HEADERS, True, state)
    assert result.status_code == 503
    assert result.headers["cache-control"] == "no-store"
    assert (await api_client.get(CONSENT, headers=BUYER_HEADERS)).status_code == 503
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_expired_withdrawal_marker_is_logically_ignored_before_physical_cleanup(api_client):
    assert (await change_consent(api_client, BUYER_HEADERS, False)).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_consent_withdrawal_fences SET expires_at=clock_timestamp()-INTERVAL '5 minutes'"
            )
        )
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert state["withdrawal_version"] is None
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 1
    async with async_session.begin() as db:
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_expired_observation_proof_is_rechecked_after_subject_lock(
    api_client, monkeypatch, approved_promotion_revision
):
    from app.modules.analytics import promotion_intents

    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    clock = promotion_intents.database_seconds

    async def after_expiry(db):
        return await clock(db) + promotion_intents.INTENT_LIFETIME_SECONDS + 1

    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await asyncio.sleep(0.1)
        assert not pending.done()
        monkeypatch.setattr(promotion_intents, "database_seconds", after_expiry)
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_observation_proof_cannot_cross_subject_purpose_or_uuid(
    api_client, monkeypatch, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    other = await add_preprofile(monkeypatch)
    other_epoch = (await change_consent(api_client, other, True)).json()["consent_epoch"]
    assert (
        await observe(api_client, other, promo, observation_id, epoch=other_epoch, token=token)
    ).status_code == 409
    assert (
        await observe(api_client, BUYER_HEADERS, promo, str(uuid4()), epoch=epoch, token=token)
    ).status_code == 409
    assert (
        await observe(
            api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token + "x"
        )
    ).status_code == 409
    assert (
        await api_client.put(
            CONSENT, headers=BUYER_HEADERS, json={"consented": True, "intent_token": token}
        )
    ).status_code == 409
    from app.platform.auth import jwt_verifier

    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('alternate-buyer-session','integration-buyer','alternate-test-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    verifier = jwt_verifier.verify_access_token

    async def alternate_session(access_token):
        if access_token == "alternate-buyer-token":
            return {**await verifier("buyer-token"), "session_id": "alternate-buyer-session"}
        return await verifier(access_token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", alternate_session)
    assert (
        await observe(
            api_client,
            {"Authorization": "Bearer alternate-buyer-token"},
            promo,
            observation_id,
            epoch=epoch,
            token=token,
        )
    ).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_delayed_grant_must_not_restore_withdrawn_consent(api_client):
    await change_consent(api_client, BUYER_HEADERS, True)
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    grant = (await prepare_consent(api_client, BUYER_HEADERS, True, state)).json()["intent_token"]
    withdrawal = (await prepare_consent(api_client, BUYER_HEADERS, False, state)).json()[
        "intent_token"
    ]
    async with async_session() as db:
        await set_consent(db, "integration-buyer", False, withdrawal, buyer_claims())
        pending = asyncio.create_task(
            api_client.put(
                CONSENT, headers=BUYER_HEADERS, json={"consented": True, "intent_token": grant}
            )
        )
        await asyncio.sleep(0.1)
        assert not pending.done()
        await db.commit()
        response = await asyncio.wait_for(pending, timeout=5)
        assert response.status_code == 409
    assert (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()["consented"] is False


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_grant_remains_expired_after_withdrawal_marker_cleanup(api_client, monkeypatch):
    from app.modules.analytics import promotion_intents
    from app.platform.auth import jwt_verifier

    initial = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    grant = (await prepare_consent(api_client, BUYER_HEADERS, True, initial)).json()["intent_token"]
    withdrawal = (await prepare_consent(api_client, BUYER_HEADERS, False, initial)).json()[
        "intent_token"
    ]
    assert (
        await api_client.put(
            CONSENT,
            headers=BUYER_HEADERS,
            json={"consented": False, "intent_token": withdrawal},
        )
    ).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_consent_withdrawal_fences SET expires_at=clock_timestamp()-INTERVAL '1 second'"
            )
        )
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    clock = promotion_intents.database_seconds

    async def after_retention(db):
        return await clock(db) + 31 * 24 * 60 * 60

    monkeypatch.setattr(promotion_intents, "database_seconds", after_retention)
    stale = await api_client.put(
        CONSENT, headers=BUYER_HEADERS, json={"consented": True, "intent_token": grant}
    )
    assert stale.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    verifier = jwt_verifier.verify_access_token

    async def refreshed_identity(access_token):
        claims = await verifier(access_token)
        now = int(time.time()) + 31 * 24 * 60 * 60
        return {**claims, "iat": now, "exp": now + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", refreshed_identity)
    assert (await change_consent(api_client, BUYER_HEADERS, True)).json()["consented"] is True


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_stale_state_proof_rejected_after_marker_expiry_with_refreshed_jwt(
    api_client, monkeypatch
):
    from app.modules.analytics import promotion_intents
    from app.platform.auth import jwt_verifier

    stale_state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert stale_state["consent_epoch"] is None and stale_state["withdrawal_version"] is None
    assert (await change_consent(api_client, BUYER_HEADERS, False)).status_code == 200
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_consent_withdrawal_fences SET expires_at=clock_timestamp()-INTERVAL '1 second'"
            )
        )
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    clock = promotion_intents.database_seconds

    async def after_retention(db):
        return await clock(db) + 30 * 24 * 60 * 60

    monkeypatch.setattr(promotion_intents, "database_seconds", after_retention)
    verifier = jwt_verifier.verify_access_token

    async def refreshed_identity(access_token):
        claims = await verifier(access_token)
        now = int(time.time()) + 30 * 24 * 60 * 60
        return {**claims, "iat": now, "exp": now + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", refreshed_identity)
    fresh_state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert fresh_state["consent_epoch"] is None and fresh_state["withdrawal_version"] is None
    assert (await prepare_consent(api_client, BUYER_HEADERS, True, stale_state)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    fresh_intent = await prepare_consent(api_client, BUYER_HEADERS, True, fresh_state)
    assert fresh_intent.status_code == 200
    granted = await api_client.put(
        CONSENT,
        headers=BUYER_HEADERS,
        json={"consented": True, "intent_token": fresh_intent.json()["intent_token"]},
    )
    assert granted.status_code == 200 and granted.json()["consented"] is True


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_consent_state_proof_expiry_is_checked_after_subject_lock(api_client, monkeypatch):
    from app.modules.analytics import promotion_intents

    clock = promotion_intents.database_seconds

    async def nearly_expired_snapshot(db):
        return await clock(db) - promotion_intents.INTENT_LIFETIME_SECONDS + 1

    monkeypatch.setattr(promotion_intents, "database_seconds", nearly_expired_snapshot)
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    monkeypatch.setattr(promotion_intents, "database_seconds", clock)
    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(prepare_consent(api_client, BUYER_HEADERS, True, state))
        await asyncio.sleep(1.5)
        assert not pending.done()
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_delayed_state_read_cannot_extend_proof_lifetime(api_client, monkeypatch):
    from app.modules.analytics import promotion_attribution, promotion_intents

    clock = promotion_intents.database_seconds
    read_state = promotion_attribution.consent_state
    advanced = False

    async def controlled_clock(db):
        return await clock(db) + (promotion_intents.INTENT_LIFETIME_SECONDS + 1 if advanced else 0)

    async def delayed_state(db, subject):
        nonlocal advanced
        state = await read_state(db, subject)
        advanced = True
        return state

    monkeypatch.setattr(promotion_intents, "database_seconds", controlled_clock)
    monkeypatch.setattr(promotion_attribution, "consent_state", delayed_state)
    response = await api_client.get(CONSENT, headers=BUYER_HEADERS)
    assert response.status_code == 503
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_consent_state_proof_binds_subject_session_and_exact_state(api_client, monkeypatch):
    from app.platform.auth import jwt_verifier

    original = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    assert (await change_consent(api_client, BUYER_HEADERS, False)).status_code == 200
    current = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    changed_context = {**current, "state_proof": original["state_proof"]}
    assert (
        await prepare_consent(api_client, BUYER_HEADERS, True, changed_context)
    ).status_code == 409
    tampered = {**current, "state_proof": current["state_proof"] + "x"}
    assert (await prepare_consent(api_client, BUYER_HEADERS, True, tampered)).status_code == 409
    other = await add_preprofile(monkeypatch)
    assert (await prepare_consent(api_client, other, True, original)).status_code == 409
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('proof-other-session','integration-buyer','proof-other-token',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    verifier = jwt_verifier.verify_access_token

    async def different_session(access_token):
        if access_token == "proof-session-token":
            return {**await verifier("buyer-token"), "session_id": "proof-other-session"}
        return await verifier(access_token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", different_session)
    other_session = {"Authorization": "Bearer proof-session-token"}
    assert (await prepare_consent(api_client, other_session, True, current)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_expired_consent_proof_is_rechecked_after_subject_lock(api_client, monkeypatch):
    from app.modules.analytics import promotion_intents

    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    token = (await prepare_consent(api_client, BUYER_HEADERS, True, state)).json()["intent_token"]
    clock = promotion_intents.database_seconds

    async def after_expiry(db):
        return await clock(db) + promotion_intents.INTENT_LIFETIME_SECONDS + 1

    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(
            api_client.put(
                CONSENT, headers=BUYER_HEADERS, json={"consented": True, "intent_token": token}
            )
        )
        await asyncio.sleep(0.1)
        assert not pending.done()
        monkeypatch.setattr(promotion_intents, "database_seconds", after_expiry)
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_preparation_cannot_outlive_its_original_session_proof(api_client, monkeypatch):
    from app.modules.analytics import promotion_intents
    from app.platform.auth import jwt_verifier

    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    verifier = jwt_verifier.verify_access_token
    now = int(time.time())

    async def expiring_identity(access_token):
        return {**await verifier(access_token), "iat": now, "exp": now + 2}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", expiring_identity)
    clock = promotion_intents.database_seconds

    async def after_expiry(db):
        return await clock(db) + 3

    async with async_session() as db:
        await lock_subject(db, "integration-buyer")
        pending = asyncio.create_task(prepare_consent(api_client, BUYER_HEADERS, True, state))
        await asyncio.sleep(0.1)
        assert not pending.done()
        monkeypatch.setattr(promotion_intents, "database_seconds", after_expiry)
        await db.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0
    assert await scalar("SELECT count(*) FROM promotion_consent_withdrawal_fences") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_discard_must_not_revive_after_marker_expiry(
    api_client, monkeypatch, approved_promotion_revision
):
    from app.modules.analytics import promotion_intents
    from app.platform.auth import jwt_verifier

    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    lost_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    assert (await discard(api_client, BUYER_HEADERS, lost_id, epoch)).status_code == 204
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE promotion_attribution_discards SET discarded_at=clock_timestamp()-INTERVAL '30 days 1 second'"
            )
        )
        assert await cleanup_promotion_attribution_batch(db, batch_size=1) == 1
    database_seconds = promotion_intents.database_seconds

    async def after_retention(db):
        return await database_seconds(db) + 31 * 24 * 60 * 60

    monkeypatch.setattr(promotion_intents, "database_seconds", after_retention)
    result = await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch, token=token)
    assert result.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    verifier = jwt_verifier.verify_access_token

    async def refreshed_identity(access_token):
        claims = await verifier(access_token)
        now = int(time.time()) + 31 * 24 * 60 * 60
        return {**claims, "iat": now, "exp": now + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", refreshed_identity)
    chosen = await api_client.post(
        f"{OBSERVE}/intents",
        headers={**BUYER_HEADERS, "X-Promotion-Consent-Epoch": epoch},
        json={"observation_id": lost_id, "revision_id": promo, "age_ms": 0},
    )
    assert chosen.status_code == 422
    new_id, new_token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    assert new_id != lost_id
    assert (
        await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch, token=new_token)
    ).status_code == 409
    assert (
        await observe(api_client, BUYER_HEADERS, promo, new_id, epoch=epoch, token=new_token)
    ).json() == {"accepted": True}


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_discard_serializes_with_inflight_post_and_conversions(
    api_client, approved_promotion_revision
):
    fallback, promo = (
        await revision(approved_promotion_revision),
        await revision(approved_promotion_revision),
    )
    consent = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    epoch = consent["consent_epoch"]
    assert (await observe(api_client, BUYER_HEADERS, fallback, epoch=epoch)).json() == {
        "accepted": True
    }
    lost_id, _ = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    assert (await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch)).json() == {
        "accepted": True
    }
    # Conversion wins the lock; a waiting DELETE must remove its conversion.
    async with async_session() as db:
        await record_conversion(db, "integration-buyer", "order", 420)
        pending_delete = asyncio.create_task(discard(api_client, BUYER_HEADERS, lost_id, epoch))
        await asyncio.sleep(0.1)
        assert not pending_delete.done()
        await db.commit()
        assert (await asyncio.wait_for(pending_delete, timeout=5)).status_code == 204
    assert (await report(api_client, promo)).json()["orders"] == 0

    # DELETE wins the lock; a late POST cannot recreate it, and a later
    # conversion must select the remaining eligible observation instead.
    late_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    async with async_session() as db:
        await discard_observation(db, "integration-buyer", late_id, UUID(epoch), buyer_claims())
        pending_post = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, late_id, epoch=epoch, token=token)
        )

        async def convert():
            async with async_session.begin() as conversion_db:
                await record_conversion(conversion_db, "integration-buyer", "order", 421)

        pending_conversion = asyncio.create_task(convert())
        await asyncio.sleep(0.1)
        assert not pending_post.done() and not pending_conversion.done()
        await db.commit()
        assert (await asyncio.wait_for(pending_post, timeout=5)).json() == {"accepted": False}
        await asyncio.wait_for(pending_conversion, timeout=5)
    assert (await report(api_client, promo)).json()["orders"] == 0
    assert (await report(api_client, fallback)).json()["orders"] == 1


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_discard_waits_for_inflight_post_then_removes_it(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    consent = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    epoch = consent["consent_epoch"]
    lost_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    async with async_session() as db:
        assert await record_observation(
            db,
            "integration-buyer",
            promo,
            lost_id,
            0,
            UUID(epoch),
            token,
            buyer_claims(),
        )
        pending_delete = asyncio.create_task(discard(api_client, BUYER_HEADERS, lost_id, epoch))
        await asyncio.sleep(0.1)
        assert not pending_delete.done()
        await db.commit()
        assert (await asyncio.wait_for(pending_delete, timeout=5)).status_code == 204
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0
    assert (
        await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch, token=token)
    ).json() == {"accepted": False}


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_busy_discard_does_not_block_checkout(api_client, approved_promotion_revision):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    lost_id, _ = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    await observe(api_client, BUYER_HEADERS, promo, lost_id, epoch=epoch)
    async with async_session() as db:
        await discard_observation(db, "integration-buyer", lost_id, UUID(epoch), buyer_claims())
        order = await asyncio.wait_for(
            submit(api_client, quantity=1, key="discard-race"), timeout=10
        )
        assert order.status_code == 200, order.text
        await db.commit()
    assert await scalar("SELECT count(*) FROM promotion_attribution_conversions") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_observation_proof_expires_during_real_revision_lock_wait(
    api_client, approved_promotion_revision
):
    from app.modules.analytics import promotion_intents

    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, prepared_token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo
    )
    async with async_session() as revision_lock:
        await revision_lock.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": promo}
        )
        async with async_session() as issue_db:
            now = await promotion_intents.database_seconds(issue_db)
            context = await promotion_intents.verify_intent(
                issue_db,
                prepared_token,
                "integration-buyer",
                "legacy-ledger-buyer-session",
                "observation",
            )
            token = await promotion_intents.issue_intent(
                issue_db,
                "integration-buyer",
                "legacy-ledger-buyer-session",
                "observation",
                context,
                issued_at=now - promotion_intents.INTENT_LIFETIME_SECONDS + 3,
            )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await wait_for_database_lock("FROM promotion_revisions", pending)
        assert not pending.done()
        await wait_for_database_second(now + 3)
        await revision_lock.commit()
        response = await asyncio.wait_for(pending, timeout=5)
    assert response.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.parametrize(
    "operation",
    ["prepare_consent", "prepare_observation", "grant", "withdraw", "observe", "discard"],
)
@pytest.mark.usefixtures("legacy_buyer_session")
async def test_signout_wins_while_promotion_operation_waits_for_subject(
    api_client, approved_promotion_revision, operation
):
    promo = await revision(approved_promotion_revision)
    if operation in {"prepare_consent", "grant"}:
        state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
        if operation == "prepare_consent":

            async def request():
                return await prepare_consent(api_client, BUYER_HEADERS, True, state)
        else:
            token = (await prepare_consent(api_client, BUYER_HEADERS, True, state)).json()[
                "intent_token"
            ]

            async def request():
                return await api_client.put(
                    CONSENT, headers=BUYER_HEADERS, json={"consented": True, "intent_token": token}
                )
    else:
        consent = (await change_consent(api_client, BUYER_HEADERS, True)).json()
        epoch = consent["consent_epoch"]
        if operation == "prepare_observation":

            async def request():
                return await prepare_observation(api_client, BUYER_HEADERS, epoch, promo)
        elif operation == "withdraw":
            state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
            token = (await prepare_consent(api_client, BUYER_HEADERS, False, state)).json()[
                "intent_token"
            ]

            async def request():
                return await api_client.put(
                    CONSENT, headers=BUYER_HEADERS, json={"consented": False, "intent_token": token}
                )
        else:
            observation_id, token = await allocate_observation(
                api_client, BUYER_HEADERS, epoch, promo
            )
            if operation == "observe":

                async def request():
                    return await observe(
                        api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token
                    )
            else:
                assert (
                    await observe(
                        api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token
                    )
                ).json() == {"accepted": True}

                async def request():
                    return await discard(api_client, BUYER_HEADERS, observation_id, epoch)

    tables = (
        "promotion_attribution_consents",
        "promotion_attribution_observations",
        "promotion_attribution_conversions",
        "promotion_attribution_discards",
        "promotion_consent_withdrawal_fences",
    )
    before = [await scalar(f"SELECT count(*) FROM {table}") for table in tables]
    async with async_session() as blocker:
        await lock_subject(blocker, "integration-buyer")
        pending = asyncio.create_task(request())
        await wait_for_database_lock("pg_advisory_xact_lock(hashtextextended", pending)
        assert not pending.done()
        assert await asyncio.wait_for(delete_buyer_session(), timeout=5) == 1
        await blocker.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 401
    assert [await scalar(f"SELECT count(*) FROM {table}") for table in tables] == before


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_signout_wins_while_observation_waits_for_revision(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    async with async_session() as blocker:
        await blocker.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": promo}
        )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await wait_for_database_lock("FROM promotion_revisions", pending)
        assert await asyncio.wait_for(delete_buyer_session(), timeout=5) == 1
        await blocker.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 401
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_uncommitted_signout_blocks_session_fence_then_denies_preparation(api_client):
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    async with async_session() as signout:
        await signout.execute(
            text("DELETE FROM auth_sessions WHERE id='legacy-ledger-buyer-session'")
        )
        pending = asyncio.create_task(prepare_consent(api_client, BUYER_HEADERS, True, state))
        await wait_for_database_lock("FROM auth_sessions WHERE id=", pending)
        await signout.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 401
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_observation_proof_expires_during_real_session_lock_wait(
    api_client, approved_promotion_revision
):
    from app.modules.analytics import promotion_intents

    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, prepared_token = await allocate_observation(
        api_client, BUYER_HEADERS, epoch, promo
    )
    async with async_session() as session_lock:
        await session_lock.execute(
            text("SELECT id FROM auth_sessions WHERE id='legacy-ledger-buyer-session' FOR UPDATE")
        )
        async with async_session() as issue_db:
            now = await promotion_intents.database_seconds(issue_db)
            context = await promotion_intents.verify_intent(
                issue_db,
                prepared_token,
                "integration-buyer",
                "legacy-ledger-buyer-session",
                "observation",
            )
            token = await promotion_intents.issue_intent(
                issue_db,
                "integration-buyer",
                "legacy-ledger-buyer-session",
                "observation",
                context,
                issued_at=now - promotion_intents.INTENT_LIFETIME_SECONDS + 3,
            )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await wait_for_database_lock("FROM auth_sessions WHERE id=", pending)
        await wait_for_database_second(now + 3)
        await session_lock.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 409
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_database_session_expiry_during_revision_wait_is_rejected(
    api_client, approved_promotion_revision
):
    promo = await revision(approved_promotion_revision)
    epoch = (await change_consent(api_client, BUYER_HEADERS, True)).json()["consent_epoch"]
    observation_id, token = await allocate_observation(api_client, BUYER_HEADERS, epoch, promo)
    async with async_session() as blocker:
        await blocker.execute(
            text("SELECT id FROM promotion_revisions WHERE id=:id FOR UPDATE"), {"id": promo}
        )
        async with engine.begin() as db:
            expires = await db.scalar(
                text(
                    "UPDATE auth_sessions SET expires_at=clock_timestamp()+INTERVAL '3 seconds' WHERE id='legacy-ledger-buyer-session' RETURNING EXTRACT(EPOCH FROM expires_at)"
                )
            )
        pending = asyncio.create_task(
            observe(api_client, BUYER_HEADERS, promo, observation_id, epoch=epoch, token=token)
        )
        await wait_for_database_lock("FROM promotion_revisions", pending)
        await wait_for_database_second(int(expires) + 1)
        await blocker.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 401
    assert await scalar("SELECT count(*) FROM promotion_attribution_observations") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_signout_waits_for_fenced_consent_transaction(api_client):
    assert (await change_consent(api_client, BUYER_HEADERS, False)).status_code == 200
    assert (await change_consent(api_client, BUYER_HEADERS, True)).status_code == 200
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    token = (await prepare_consent(api_client, BUYER_HEADERS, False, state)).json()["intent_token"]
    async with async_session() as blocker:
        await blocker.execute(
            text(
                "SELECT subject FROM promotion_consent_withdrawal_fences WHERE subject='integration-buyer' FOR UPDATE"
            )
        )
        pending = asyncio.create_task(
            api_client.put(
                CONSENT, headers=BUYER_HEADERS, json={"consented": False, "intent_token": token}
            )
        )
        await wait_for_database_lock("INSERT INTO promotion_consent_withdrawal_fences", pending)
        signout = asyncio.create_task(delete_buyer_session())
        await wait_for_database_lock("DELETE FROM auth_sessions", signout)
        assert not signout.done()
        await blocker.commit()
        assert (await asyncio.wait_for(pending, timeout=5)).status_code == 200
        assert await asyncio.wait_for(signout, timeout=5) == 1
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 0


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_jwt_expiry_during_consent_write_rolls_back(api_client, monkeypatch):
    from app.platform.auth import jwt_verifier

    assert (await change_consent(api_client, BUYER_HEADERS, False)).status_code == 200
    assert (await change_consent(api_client, BUYER_HEADERS, True)).status_code == 200
    state = (await api_client.get(CONSENT, headers=BUYER_HEADERS)).json()
    token = (await prepare_consent(api_client, BUYER_HEADERS, False, state)).json()["intent_token"]
    verifier = jwt_verifier.verify_access_token
    expires = int(time.time()) + 4

    async def expiring_identity(access_token):
        return {**await verifier(access_token), "exp": expires}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", expiring_identity)
    async with async_session() as blocker:
        before = await blocker.scalar(
            text(
                "SELECT version FROM promotion_consent_withdrawal_fences WHERE subject='integration-buyer' FOR UPDATE"
            )
        )
        pending = asyncio.create_task(
            api_client.put(
                CONSENT, headers=BUYER_HEADERS, json={"consented": False, "intent_token": token}
            )
        )
        await wait_for_database_lock("INSERT INTO promotion_consent_withdrawal_fences", pending)
        await wait_for_database_second(expires)
        await blocker.commit()
        result = await asyncio.wait_for(pending, timeout=5)
    assert result.status_code == 401
    assert await scalar("SELECT count(*) FROM promotion_attribution_consents") == 1
    async with async_session() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT version FROM promotion_consent_withdrawal_fences WHERE subject='integration-buyer'"
                )
            )
            == before
        )


async def test_migration_downgrade_and_reupgrade_preserve_rows():
    migration = importlib.import_module("app.migrations.versions.074_promotion_attribution")
    schema = "promotion_attribution_" + uuid4().hex
    async with engine.connect() as connection:
        transaction = await connection.begin()
        try:
            await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            await connection.execute(
                text("CREATE TABLE promotion_revisions(id VARCHAR(36) PRIMARY KEY)")
            )
            await connection.execute(text("CREATE TABLE existing_073_fact(id INTEGER PRIMARY KEY)"))
            await connection.execute(text("INSERT INTO existing_073_fact(id) VALUES (73)"))

            def run(sync_connection, step):
                with Operations.context(MigrationContext.configure(sync_connection)):
                    step()

            await connection.run_sync(run, migration.upgrade)
            for table in (
                "promotion_consent_withdrawal_fences",
                "promotion_attribution_consents",
                "promotion_attribution_observations",
                "promotion_attribution_discards",
                "promotion_attribution_conversions",
            ):
                assert await connection.scalar(text(f"SELECT count(*) FROM {table}")) == 0
            await connection.execute(
                text(
                    "INSERT INTO promotion_consent_withdrawal_fences(subject) VALUES ('synthetic')"
                )
            )
            await connection.execute(
                text("INSERT INTO promotion_attribution_consents(subject) VALUES ('synthetic')")
            )
            await connection.execute(
                text("INSERT INTO promotion_revisions(id) VALUES ('synthetic-revision')")
            )
            observation_id = str(uuid4())
            await connection.execute(
                text(
                    "INSERT INTO promotion_attribution_observations(observation_id,subject,revision_id) VALUES (CAST(:id AS uuid),'synthetic','synthetic-revision')"
                ),
                {"id": observation_id},
            )
            await connection.execute(
                text(
                    "INSERT INTO promotion_attribution_conversions(subject,observation_id,revision_id,kind,source_id) VALUES ('synthetic',CAST(:id AS uuid),'synthetic-revision','order',1)"
                ),
                {"id": observation_id},
            )
            await connection.execute(
                text(
                    "INSERT INTO promotion_attribution_discards(subject,observation_id) VALUES ('synthetic',CAST(:id AS uuid))"
                ),
                {"id": str(uuid4())},
            )
            await connection.run_sync(run, migration.downgrade)
            await connection.run_sync(run, migration.upgrade)
            assert (
                await connection.scalar(text("SELECT count(*) FROM promotion_attribution_consents"))
                == 1
            )
            assert (
                await connection.scalar(
                    text("SELECT count(*) FROM promotion_consent_withdrawal_fences")
                )
                == 1
            )
            assert (
                await connection.scalar(
                    text("SELECT count(*) FROM promotion_attribution_observations")
                )
                == 1
            )
            assert (
                await connection.scalar(
                    text("SELECT count(*) FROM promotion_attribution_conversions")
                )
                == 1
            )
            assert (
                await connection.scalar(text("SELECT count(*) FROM promotion_attribution_discards"))
                == 1
            )
            assert (
                str(
                    await connection.scalar(
                        text("SELECT observation_id FROM promotion_attribution_conversions")
                    )
                )
                == observation_id
            )
            assert await connection.scalar(text("SELECT id FROM existing_073_fact")) == 73
        finally:
            await transaction.rollback()


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_referral_stages_never_accept_contacts_and_follow_consent(api_client):
    route = "/api/v1/analytics/referral-progress"
    payload = {
        "journey_id": str(uuid4()),
        "product_id": 1,
        "stages": [
            "facebook_product_visit",
            "registration_started",
            "otp_completed",
            "registration_completed",
            "product_reopened",
            "referral_cart_added",
            "referral_checkout_started",
            "delivery_completed",
            "referral_order_submitted",
        ],
    }
    headers = {**BUYER_HEADERS, "X-Promotion-Consent-Epoch": str(uuid4())}
    assert (await api_client.post(route, headers=headers, json=payload)).status_code == 409
    assert (
        await api_client.post(
            route, headers=headers, json={**payload, "password": "must-not-enter-analytics"}
        )
    ).status_code == 422
    grant = (await change_consent(api_client, BUYER_HEADERS, True)).json()
    headers["X-Promotion-Consent-Epoch"] = grant["consent_epoch"]
    for _ in range(2):
        assert (await api_client.post(route, headers=headers, json=payload)).status_code == 204
    statement = "SELECT count(*) FROM catalog_analytics_events WHERE product_id=1"
    assert await scalar(statement) == 9
    assert (
        await scalar(
            "SELECT count(DISTINCT session_id) FROM catalog_analytics_events WHERE product_id=1"
        )
        == 1
    )
    await change_consent(api_client, BUYER_HEADERS, False)
    assert await scalar(statement) == 0
    await change_consent(api_client, BUYER_HEADERS, True)
    assert (await api_client.post(route, headers=headers, json=payload)).status_code == 409
    assert await scalar(statement) == 0


async def test_minimal_profile_concurrent_replay_and_pending_self_edit(api_client, monkeypatch):
    headers = await add_preprofile(monkeypatch)
    path = "/api/v1/onboarding/profile"
    first, second = await asyncio.gather(
        *(api_client.post(path, headers=headers, json={}) for _ in range(2))
    )
    assert first.status_code == second.status_code == 201
    assert first.json()["status"] == second.json()["status"] == "pending_approval"
    assert (
        await scalar(
            "SELECT count(*) FROM portal_users WHERE auth_user_id='fresh-buyer' AND contact_name IS NULL AND business_name IS NULL AND email IS NULL"
        )
        == 1
    )
    assert (
        await scalar(
            "SELECT count(*) FROM auth_audit_logs WHERE auth_user_id='fresh-buyer' AND event_type='buyer_application_received'"
        )
        == 1
    )
    assert (await api_client.get("/api/v1/users/active", headers=headers)).status_code == 403
    edit = "/api/v1/users/me/profile"
    for field in ("role", "status", "phone", "email", "pricing"):
        assert (
            await api_client.patch(edit, headers=headers, json={field: "changed"})
        ).status_code == 422
    response = await api_client.patch(edit, headers=headers, json={"contact_name": "Recipient"})
    assert response.status_code == 200
    assert response.json()["contact_name"] == "Recipient"
    assert response.json()["status"] == "pending_approval"
    assert (await api_client.post(path, headers=headers, json={})).status_code == 201
