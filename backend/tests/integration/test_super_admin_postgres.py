import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
import pytest
from app.modules.administration.schemas import LogEntryOut
from app.modules.notifications import outbox as outbox_service
from app.modules.notifications import worker as notifications_worker
from app.modules.orders.invoice_tokens import generate_invoice_token
from app.modules.reporting.cockpit_service import _fallback_activity_query
from app.platform.database.database import async_session, engine
from sqlalchemy import text

pytestmark = pytest.mark.integration
AUTH = {"Authorization": "Bearer super-token"}
STALE_AUTH = {"Authorization": "Bearer stale-super-token"}
BUYER_AUTH = {"Authorization": "Bearer buyer-token"}
ADMIN_AUTH = {"Authorization": "Bearer admin-token"}


@pytest.mark.asyncio
async def test_settings_inventory_activation_is_controlled_and_unrelated_settings_work(api_client):
    async with engine.begin() as connection:
        await connection.execute(
            text("UPDATE system_settings SET value='false'::json WHERE key='enable_inventory'")
        )
        await connection.execute(
            text(
                "INSERT INTO system_settings(key,value) VALUES ('buyer_maintenance_mode','false'::json)"
            )
        )
    payload = {
        "values": {"enable_inventory": True, "buyer_maintenance_mode": True},
        "reason": "Test safe activation",
        "confirmation": "APPLY SETTINGS",
    }
    denied = await api_client.patch("/api/super-admin/settings", headers=ADMIN_AUTH, json=payload)
    assert denied.status_code == 403
    blocked = await api_client.patch("/api/super-admin/settings", headers=AUTH, json=payload)
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "INVENTORY_ACTIVATION_REQUIRED"
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT value::text FROM system_settings WHERE key='enable_inventory'")
            )
            == "false"
        )
        assert (
            await connection.scalar(
                text("SELECT value::text FROM system_settings WHERE key='buyer_maintenance_mode'")
            )
            == "false"
        )
    payload["values"] = {"buyer_maintenance_mode": True}
    allowed = await api_client.patch("/api/super-admin/settings", headers=AUTH, json=payload)
    assert allowed.status_code == 200
    assert allowed.json()["values"]["buyer_maintenance_mode"] is True


@pytest.mark.asyncio
async def test_database_inspector_lists_allowlisted_records_and_audits_access(api_client):
    entities = await api_client.get("/api/super-admin/database/entities", headers=AUTH)
    assert entities.status_code == 200
    keys = {entity["key"] for entity in entities.json()["entities"]}
    assert {"users", "products", "orders", "audit_events", "auth_audit_logs"} <= keys
    assert {"auth_accounts", "auth_sessions", "auth_verifications", "idempotency_keys"}.isdisjoint(
        keys
    )

    records = await api_client.get(
        "/api/super-admin/database/entities/products/records?search=Integration&filter_field=active&filter_value=true&sort=sku&direction=asc",
        headers=AUTH,
    )
    assert records.status_code == 200
    payload = records.json()
    assert payload["totalCount"] == 1
    assert payload["items"][0]["values"]["sku"] == "INT-TEA"
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='super_admin_database_records_viewed'"
                )
            )
            == 1
        )


@pytest.mark.asyncio
async def test_image_enhancement_usage_reports_both_queues_for_an_inclusive_date_range(api_client):
    async with engine.begin() as connection:
        enhancement_id = await connection.scalar(
            text("SELECT id FROM product_image_enhancements LIMIT 1")
        )
        await connection.execute(
            text("""
            INSERT INTO product_image_jobs (enhancement_id,idempotency_key,status,attempts,created_at)
            VALUES (:enhancement,'usage-product-complete','completed',2,'2026-08-01T10:00:00Z'),
                   (:enhancement,'usage-product-failed','failed',1,'2026-08-17T10:00:00Z')
        """),
            {"enhancement": enhancement_id},
        )
        media_id = await connection.scalar(
            text("""
            INSERT INTO media_assets (filename,object_key,public_url,mime_type,size_bytes,created_at,updated_at)
            VALUES ('usage.png','usage-object.png','https://cdn.example.test/usage.png','image/png',100,'2026-08-10T10:00:00Z','2026-08-10T10:00:00Z')
            RETURNING id
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO media_asset_jobs (media_asset_id,status,attempts,created_at,updated_at)
            VALUES (:media_id,'completed',3,'2026-08-10T10:00:00Z','2026-08-10T10:00:00Z')
        """),
            {"media_id": media_id},
        )

    response = await api_client.get(
        "/api/super-admin/image-enhancements/usage?date_from=2026-08-01&date_to=2026-08-17",
        headers=AUTH,
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["dateFrom"] == "2026-08-01"
    assert payload["dateTo"] == "2026-08-17"
    assert payload["requested"] == 3
    assert payload["providerAttempts"] == 6
    assert payload["completed"] == 2
    assert payload["failed"] == 1
    assert payload["statusBreakdown"] == {"completed": 2, "failed": 1}
    assert next(item for item in payload["daily"] if item["date"] == "2026-08-10")["requested"] == 1

    invalid = await api_client.get(
        "/api/super-admin/image-enhancements/usage?date_from=2026-08-18&date_to=2026-08-17",
        headers=AUTH,
    )
    assert invalid.status_code == 422
    assert invalid.json()["detail"] == "INVALID_ENHANCEMENT_DATE_RANGE"


@pytest.mark.asyncio
async def test_communication_usage_reports_successful_email_and_sms_counts(api_client):
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO auth_audit_logs (event_type, outcome, metadata, created_at)
            VALUES ('communication_email_sent', 'success', '{"template":"order-approved"}'::jsonb, '2026-08-01T10:00:00Z'),
                   ('communication_email_sent', 'success', '{"template":"verify-email"}'::jsonb, '2026-08-15T12:00:00Z'),
                   ('communication_sms_sent', 'success', '{"purpose":"phone-verification"}'::jsonb, '2026-08-31T23:59:59Z'),
                   ('communication_email_sent', 'failure', '{"template":"order-approved"}'::jsonb, '2026-08-10T10:00:00Z'),
                   ('communication_sms_sent', 'failure', '{"purpose":"phone-verification"}'::jsonb, '2026-08-10T10:00:00Z'),
                   ('buyer_email_verification_requested', 'success', '{}'::jsonb, '2026-08-10T10:00:00Z'),
                   ('communication_email_sent', 'success', '{"template":"outside"}'::jsonb, '2026-07-31T23:59:59Z'),
                   ('communication_email_sent', 'success', '{"template":"outside"}'::jsonb, '2026-09-01T00:00:00Z')
        """)
        )

    # Test date range filtering
    response = await api_client.get(
        "/api/super-admin/communications/usage?date_from=2026-08-01&date_to=2026-08-31",
        headers=AUTH,
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["dateFrom"] == "2026-08-01"
    assert payload["dateTo"] == "2026-08-31"
    assert payload["emailSent"] == 2
    assert payload["smsSent"] == 1
    assert payload["totalSent"] == 3

    # Test month filtering
    month_res = await api_client.get(
        "/api/super-admin/communications/usage?month=2026-08",
        headers=AUTH,
    )
    assert month_res.status_code == 200
    month_payload = month_res.json()
    assert month_payload["dateFrom"] == "2026-08-01"
    assert month_payload["dateTo"] == "2026-08-31"
    assert month_payload["emailSent"] == 2
    assert month_payload["smsSent"] == 1
    assert month_payload["totalSent"] == 3

    # Test invalid date range (date_to < date_from)
    invalid_range = await api_client.get(
        "/api/super-admin/communications/usage?date_from=2026-08-20&date_to=2026-08-01",
        headers=AUTH,
    )
    assert invalid_range.status_code == 422
    assert invalid_range.json()["detail"] == "INVALID_COMMUNICATION_DATE_RANGE"

    # Test single-side range supplied
    single_side = await api_client.get(
        "/api/super-admin/communications/usage?date_from=2026-08-01",
        headers=AUTH,
    )
    assert single_side.status_code == 422
    assert single_side.json()["detail"] == "INVALID_COMMUNICATION_DATE_RANGE"

    # Test conflicting filters (month + date_from/date_to)
    conflict = await api_client.get(
        "/api/super-admin/communications/usage?month=2026-08&date_from=2026-08-01&date_to=2026-08-31",
        headers=AUTH,
    )
    assert conflict.status_code == 422
    assert conflict.json()["detail"] == "INVALID_COMMUNICATION_DATE_RANGE"

    # Test authorization: non-super-admin denied
    unauthorized = await api_client.get(
        "/api/super-admin/communications/usage",
        headers=BUYER_AUTH,
    )
    assert unauthorized.status_code in {401, 403}

    # Test audit log generation
    async with engine.connect() as connection:
        audit_count = await connection.scalar(
            text("""
            SELECT count(*) FROM auth_audit_logs WHERE event_type='super_admin_communication_usage_viewed'
        """)
        )
    assert audit_count >= 1


@pytest.mark.asyncio
async def test_mail_transactions_are_filterable_and_super_admin_only(api_client):
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO mail_transaction_events
                (provider_call_id,provider_email_id,provider,event_type,status,sender,recipient,
                 recipient_count,subject,template,delivery_key,details_json,provider_created_at,
                 occurred_at,attempt,received_at)
            VALUES
                ('call-int-delivered','email-int-1','usesend','email.delivered','DELIVERED',
                 'mail@alphatradecentre.com','buyer@example.test',1,'Order approved','order-status',
                 'email-outbox:integration','{}'::jsonb,'2026-08-22T08:00:00Z',
                 '2026-08-22T08:00:01Z',1,'2026-08-22T08:00:02Z'),
                ('call-int-bounced','email-int-2','usesend','email.bounced','BOUNCED',
                 'mail@alphatradecentre.com','invalid@example.test',1,'Account notice','buyer-status',
                 'email-outbox:integration-2','{"type":"Permanent","subType":"NoEmail"}'::jsonb,
                 '2026-08-22T09:00:00Z','2026-08-22T09:00:01Z',1,'2026-08-22T09:00:02Z')
            ON CONFLICT (provider_call_id) DO NOTHING
        """)
        )

    response = await api_client.get(
        "/api/super-admin/communications/transactions?search=buyer@example.test&date_from=2026-08-22&date_to=2026-08-22",
        headers=AUTH,
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["totalCount"] == 1
    assert payload["items"][0]["providerEmailId"] == "email-int-1"
    assert payload["items"][0]["eventType"] == "email.delivered"
    assert payload["eventCounts"]["email.delivered"] >= 1

    bounced = await api_client.get(
        "/api/super-admin/communications/transactions?event_type=email.bounced&date_from=2026-08-22&date_to=2026-08-22",
        headers=AUTH,
    )
    assert bounced.status_code == 200
    assert bounced.json()["items"][0]["details"]["subType"] == "NoEmail"

    denied = await api_client.get(
        "/api/super-admin/communications/transactions",
        headers=BUYER_AUTH,
    )
    assert denied.status_code in {401, 403}


@pytest.mark.asyncio
async def test_mail_retention_commits_each_batch_before_a_later_batch_failure(monkeypatch):
    marker = uuid4().hex
    first_call = f"cleanup-{marker}-1"
    second_call = f"cleanup-{marker}-2"
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO mail_transaction_events
                (provider_call_id,provider_email_id,provider,event_type,status,recipient,
                 recipient_count,provider_created_at,occurred_at,attempt,received_at)
            VALUES
                (:first_call,:first_email,'usesend','email.failed','FAILED',
                 'cleanup@example.test',1,'2025-01-01T00:00:00Z','2025-01-01T00:00:00Z',1,NOW()),
                (:second_call,:second_email,'usesend','email.failed','FAILED',
                 'cleanup@example.test',1,'2025-01-02T00:00:00Z','2025-01-02T00:00:00Z',1,NOW())
            ON CONFLICT (provider_call_id) DO NOTHING
        """),
            {
                "first_call": first_call,
                "first_email": f"email-{marker}-1",
                "second_call": second_call,
                "second_email": f"email-{marker}-2",
            },
        )

    original_cleanup = notifications_worker.delete_expired_mail_transaction_batch
    calls = 0

    async def fail_on_second_batch(session, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("second batch failed")
        return await original_cleanup(session, **kwargs)

    monkeypatch.setattr(
        notifications_worker, "delete_expired_mail_transaction_batch", fail_on_second_batch
    )
    with pytest.raises(RuntimeError, match="second batch failed"):
        await notifications_worker.run_mail_transaction_cleanup_cycle(
            retention_days=30,
            batch_size=1,
            max_batches=2,
            job_id="cleanup-integration-cycle",
        )

    async with engine.connect() as connection:
        remaining = await connection.scalar(
            text("""
            SELECT count(*) FROM mail_transaction_events
            WHERE provider_call_id IN (:first_call,:second_call)
        """),
            {"first_call": first_call, "second_call": second_call},
        )
    assert remaining == 1


@pytest.mark.asyncio
async def test_cockpit_summary_requires_super_admin_and_rejects_invalid_period(api_client):
    unauthorized = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?date_from=2026-08-01&date_to=2026-08-31",
        headers=BUYER_AUTH,
    )
    assert unauthorized.status_code in {401, 403}

    conflict = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?month=2026-08&date_from=2026-08-01&date_to=2026-08-31",
        headers=AUTH,
    )
    assert conflict.status_code == 422
    assert conflict.json()["detail"] == "PERIOD_FILTERS_CONFLICT"

    oversized = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?date_from=2025-01-01&date_to=2026-08-31",
        headers=AUTH,
    )
    assert oversized.status_code == 422
    assert oversized.json()["detail"] == "PERIOD_RANGE_TOO_LARGE"


@pytest.mark.asyncio
async def test_cockpit_aggregates_period_orders_and_provider_accepted_communications(api_client):
    before = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?date_from=2026-08-19&date_to=2026-08-19",
        headers=AUTH,
    )
    assert before.status_code == 200
    before_payload = before.json()
    before_commercial = sum(
        before_payload["orders"]["statusBreakdown"].get(status, 0)
        for status in ("submitted", "approved", "processing", "dispatched", "delivered")
    )

    async with engine.begin() as connection:
        buyer_id = await connection.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await connection.execute(
            text("""
            INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,currency,created_at)
            VALUES ('AT-COCKPIT-SUBMITTED',:buyer,100,'submitted',1,'Integration Buyer','Buyer','LKR','2026-08-19T10:00:00Z'),
                   ('AT-COCKPIT-REJECTED',:buyer,900,'rejected',1,'Integration Buyer','Buyer','LKR','2026-08-19T11:00:00Z')
        """),
            {"buyer": buyer_id},
        )
        await connection.execute(
            text("""
            INSERT INTO communication_delivery_events
                (delivery_key,channel,provider,source,purpose,accepted_at,created_at)
            VALUES ('cockpit-integration-email','email','test','backend','order','2026-08-19T12:00:00Z','2026-08-19T12:00:00Z')
            ON CONFLICT (delivery_key) DO NOTHING
        """)
        )

    after = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?date_from=2026-08-19&date_to=2026-08-19",
        headers=AUTH,
    )
    assert after.status_code == 200
    payload = after.json()
    after_commercial = sum(
        payload["orders"]["statusBreakdown"].get(status, 0)
        for status in ("submitted", "approved", "processing", "dispatched", "delivered")
    )
    assert payload["orders"]["duringPeriod"] >= before_payload["orders"]["duringPeriod"] + 2
    assert float(payload["orders"]["periodGrossOrderValue"]) == pytest.approx(
        float(before_payload["orders"]["periodGrossOrderValue"]) + 100
    )
    expected_average = (
        float(before_payload["orders"]["averageOrderValue"]) * before_commercial + 100
    ) / (after_commercial or 1)
    assert float(payload["orders"]["averageOrderValue"]) == pytest.approx(expected_average)
    assert (
        payload["operations"]["communications"]["emailSent"]
        >= before_payload["operations"]["communications"]["emailSent"] + 1
    )

    duplicate = await api_client.get(
        "/api/v1/super-admin/cockpit/summary?date_from=2026-08-19&date_to=2026-08-19",
        headers=AUTH,
    )
    assert (
        duplicate.json()["operations"]["communications"]["emailSent"]
        == payload["operations"]["communications"]["emailSent"]
    )

    admin_denied = await api_client.get(
        "/api/v1/super-admin/cockpit/summary",
        headers={"Authorization": "Bearer admin-token"},
    )
    assert admin_denied.status_code == 403


@pytest.mark.asyncio
async def test_cockpit_buyer_engagement_uses_active_population_and_period_orders(api_client):
    period_query = "?date_from=2026-08-19&date_to=2026-08-19"
    before = await api_client.get(
        f"/api/v1/super-admin/cockpit/summary{period_query}", headers=AUTH
    )
    assert before.status_code == 200
    baseline = before.json()["buyers"]

    async with engine.begin() as connection:
        buyer_rows = (
            (
                await connection.execute(
                    text("""
                INSERT INTO portal_users
                    (business_name,contact_name,email,auth_user_id,role,status,language_preference)
                VALUES
                    ('Active ordered','A','active-ordered@example.test','cockpit-active-ordered','buyer','active','en'),
                    ('Active without period order','B','active-no-order@example.test','cockpit-active-no-order','buyer','active','en'),
                    ('Suspended ordered','C','suspended-ordered@example.test','cockpit-suspended-ordered','buyer','suspended','en'),
                    ('Active ordered before period','D','active-old-order@example.test','cockpit-active-old-order','buyer','active','en'),
                    ('Active ordered at exclusive end','E','active-end-order@example.test','cockpit-active-end-order','buyer','active','en')
                RETURNING id, auth_user_id
                """)
                )
            )
            .mappings()
            .all()
        )
        ids = {row["auth_user_id"]: row["id"] for row in buyer_rows}
        await connection.execute(
            text("""
                INSERT INTO orders
                    (order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,currency,created_at)
                VALUES
                    ('AT-COCKPIT-ACTIVE-CANCELLED',:active_ordered,100,'cancelled',1,'Active ordered','A','LKR','2026-08-19T00:00:00Z'),
                    ('AT-COCKPIT-SUSPENDED-APPROVED',:suspended_ordered,100,'approved',1,'Suspended ordered','C','LKR','2026-08-19T13:00:00Z'),
                    ('AT-COCKPIT-ACTIVE-OLD',:active_old_order,100,'delivered',1,'Active old order','D','LKR','2026-08-18T23:59:59Z'),
                    ('AT-COCKPIT-ACTIVE-END',:active_end_order,100,'delivered',1,'Active order at exclusive end','E','LKR','2026-08-20T00:00:00Z')
            """),
            {
                "active_ordered": ids["cockpit-active-ordered"],
                "suspended_ordered": ids["cockpit-suspended-ordered"],
                "active_old_order": ids["cockpit-active-old-order"],
                "active_end_order": ids["cockpit-active-end-order"],
            },
        )

    after = await api_client.get(f"/api/v1/super-admin/cockpit/summary{period_query}", headers=AUTH)
    assert after.status_code == 200
    buyers = after.json()["buyers"]
    assert buyers["withOrdersDuringPeriod"] == baseline["withOrdersDuringPeriod"] + 2
    assert buyers["withoutRecentOrder"] == baseline["withoutRecentOrder"] + 3


@pytest.mark.asyncio
async def test_cockpit_activity_filters_routine_reads_before_the_twenty_event_limit(api_client):
    now = datetime(2099, 1, 1, tzinfo=timezone.utc)
    request_marker = str(uuid4())
    routine_reads = (
        "super_admin_cockpit_viewed",
        "super_admin_database_entities_viewed",
        "super_admin_database_records_viewed",
        "super_admin_log_sources_viewed",
        "super_admin_logs_query",
        "super_admin_log_trace_query",
    )
    async with engine.begin() as connection:
        await connection.execute(
            text("""
                INSERT INTO audit_events (event_type,created_at,request_id)
                VALUES ('order_status_changed',:material_at,:request_id)
            """),
            {"material_at": now - timedelta(minutes=2), "request_id": request_marker},
        )
        for index in range(30):
            await connection.execute(
                text("""
                    INSERT INTO audit_events (event_type,created_at,request_id)
                    VALUES (:event_type,:created_at,:request_id)
                """),
                {
                    "event_type": routine_reads[index % len(routine_reads)],
                    "created_at": now - timedelta(minutes=1) + timedelta(seconds=index),
                    "request_id": request_marker,
                },
            )

    response = await api_client.get("/api/v1/super-admin/cockpit/summary", headers=AUTH)
    assert response.status_code == 200
    events = response.json()["recentActivity"]
    assert any(event["eventType"] == "order_status_changed" for event in events)
    assert not any(event["eventType"] in routine_reads for event in events)
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT count(*) FROM audit_events WHERE request_id=:request_id"),
                {"request_id": request_marker},
            )
            == 31
        )
        fallback_rows = (await connection.execute(_fallback_activity_query())).all()
    assert fallback_rows[0][0] == "order_status_changed"
    assert not any(row[0] in routine_reads for row in fallback_rows)


@pytest.mark.asyncio
async def test_database_inspector_rejects_unknown_fields_entities_and_all_mutations(api_client):
    unknown = await api_client.get(
        "/api/super-admin/database/entities/auth_accounts/records", headers=AUTH
    )
    assert unknown.status_code == 404
    bad_filter = await api_client.get(
        "/api/super-admin/database/entities/users/records?filter_field=auth_user_id&filter_value=x",
        headers=AUTH,
    )
    assert bad_filter.status_code == 422
    bad_sort = await api_client.get(
        "/api/super-admin/database/entities/users/records?sort=password", headers=AUTH
    )
    assert bad_sort.status_code == 422
    post = await api_client.post(
        "/api/super-admin/database/entities/users/records", headers=AUTH, json={}
    )
    patch = await api_client.patch(
        "/api/super-admin/database/entities/users/records", headers=AUTH, json={}
    )
    delete = await api_client.delete(
        "/api/super-admin/database/entities/users/records", headers=AUTH
    )
    assert {post.status_code, patch.status_code, delete.status_code} == {405}


@pytest.mark.asyncio
async def test_database_inspector_redacts_sensitive_settings_and_requires_super_admin(api_client):
    async with engine.begin() as connection:
        await connection.execute(
            text(
                "INSERT INTO system_settings (key,value) VALUES ('image_enhancement_api_key','\"v1:encrypted\"'::jsonb)"
            )
        )
    denied = await api_client.get(
        "/api/super-admin/database/entities", headers={"Authorization": "Bearer admin-token"}
    )
    assert denied.status_code == 403
    records = await api_client.get(
        "/api/super-admin/database/entities/system_settings/records?filter_field=updated_by&filter_value=1",
        headers=AUTH,
    )
    assert records.status_code == 200
    unfiltered = await api_client.get(
        "/api/super-admin/database/entities/system_settings/records", headers=AUTH
    )
    secret = next(
        item for item in unfiltered.json()["items"] if item["id"] == "image_enhancement_api_key"
    )
    assert secret["values"]["value_json"] == "[redacted]"
    assert secret["redactedFields"] == ["value_json"]


@pytest.mark.asyncio
async def test_live_logs_use_incremental_cursor_deduplicate_window_and_audit(
    api_client, monkeypatch
):
    captured = {}

    async def fake_query_loki(**kwargs):
        captured.update(kwargs)
        if kwargs.get("level") not in (None, "info"):
            return []
        return [
            LogEntryOut(
                ts="1710000000000000000", service="app", level="info", message="old", labels={}
            ),
            LogEntryOut(
                ts="1710000001000000000",
                service="app",
                level="info",
                message="new",
                labels={"correlation_id": "trace-1"},
            ),
        ]

    monkeypatch.setattr("app.modules.administration.router._query_loki", fake_query_loki)
    initial = await api_client.get("/api/super-admin/logs?service=app", headers=AUTH)
    assert initial.status_code == 200
    response = await api_client.get(
        "/api/super-admin/logs?service=app&cursor=1710000000000000000",
        headers=AUTH,
    )
    assert response.status_code == 200
    payload = response.json()
    assert [row["message"] for row in payload["results"]] == ["new"]
    assert payload["cursor"] == "1710000001000000000"
    assert captured["service"] == "app"
    assert captured["date_from"].tzinfo is not None
    exported = await api_client.get(
        "/api/super-admin/logs/export?service=app&level=ERROR", headers=AUTH
    )
    assert exported.status_code == 200
    assert len(exported.json()["rows"]) == 2
    assert {row["level"] for row in exported.json()["rows"]} == {"info"}
    assert captured["level"] == "info"
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT count(*) FROM audit_events WHERE event_type='super_admin_logs_query'")
            )
            == 1
        )

    invalid = await api_client.get("/api/super-admin/logs?cursor=not-a-timestamp", headers=AUTH)
    assert invalid.status_code == 422
    assert invalid.json()["detail"] == "INVALID_LOG_CURSOR"


@pytest.mark.asyncio
async def test_mutations_require_fresh_step_up_confirmation_and_reason(api_client, monkeypatch):
    async def fake_invoke(*_args, payload):
        assert payload["cutoff"]
        return None

    monkeypatch.setattr("app.modules.administration.router.auth_invoke", fake_invoke)
    async with engine.begin() as connection:
        target_id = await connection.scalar(
            text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('Target','Target','target@example.test','target-auth','admin','active','en') RETURNING id
        """)
        )

    stale = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=STALE_AUTH,
        json={
            "status": "suspended",
            "reason": "Security review required",
            "confirmation": "target@example.test",
        },
    )
    assert stale.status_code == 403
    assert stale.json()["detail"] == "SUPER_ADMIN_STEP_UP_REQUIRED"

    mismatch = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={
            "status": "suspended",
            "reason": "Security review required",
            "confirmation": "wrong@example.test",
        },
    )
    assert mismatch.status_code == 422
    assert mismatch.json()["detail"] == "CONFIRMATION_MISMATCH"

    too_short = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={"status": "suspended", "reason": "short", "confirmation": "target@example.test"},
    )
    assert too_short.status_code == 422

    changed = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={
            "status": "suspended",
            "reason": "Security review required",
            "confirmation": "target@example.test",
        },
    )
    assert changed.status_code == 200
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT status FROM portal_users WHERE id=:id"), {"id": target_id}
            )
            == "suspended"
        )
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='super_admin_user_status_changed'"
                )
            )
            == 1
        )


@pytest.mark.asyncio
async def test_bulk_status_is_all_or_nothing_and_uses_one_revocation(api_client, monkeypatch):
    calls: list[list[str]] = []

    async def fake_batch(auth_user_ids, *, cutoffs):
        assert set(cutoffs) == set(auth_user_ids)
        assert all(datetime.fromisoformat(cutoff).tzinfo is not None for cutoff in cutoffs.values())
        calls.append(auth_user_ids)

    monkeypatch.setattr("app.modules.administration.router.revoke_sessions_batch", fake_batch)
    async with engine.begin() as connection:
        ids = (
            (
                await connection.execute(
                    text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('One','One','one@example.test','bulk-one','buyer','active','en'),
                   ('Two','Two','two@example.test','bulk-two','buyer','active','en') RETURNING id
        """)
                )
            )
            .scalars()
            .all()
        )
    response = await api_client.post(
        "/api/super-admin/users/bulk-status",
        headers=AUTH,
        json={
            "user_ids": ids,
            "status": "disabled",
            "reason": "Confirmed policy enforcement",
            "confirmation": "UPDATE 2 USERS",
        },
    )
    assert response.status_code == 200
    assert response.json() == {"updated": 2, "cleanup_status": "success"}
    assert calls == [["bulk-one", "bulk-two"]]
    async with engine.connect() as connection:
        assert (
            await connection.execute(
                text("SELECT status FROM portal_users WHERE id=ANY(:ids) ORDER BY id"), {"ids": ids}
            )
        ).scalars().all() == ["disabled", "disabled"]


@pytest.mark.asyncio
async def test_concurrent_demotion_preserves_one_active_super_admin(api_client, monkeypatch):
    async def fake_invoke(*_args, payload):
        assert payload["cutoff"]
        return None

    monkeypatch.setattr("app.modules.administration.router.auth_invoke", fake_invoke)
    async with engine.begin() as connection:
        targets = (
            (
                await connection.execute(
                    text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('Super One','One','super-one@example.test','super-one','super_admin','active','en'),
                   ('Super Two','Two','super-two@example.test','super-two','super_admin','active','en') RETURNING id,email
        """)
                )
            )
            .mappings()
            .all()
        )

    async def demote(target):
        return await api_client.patch(
            f"/api/super-admin/users/{target['id']}/role",
            headers=AUTH,
            json={
                "role": "admin",
                "reason": "Operator access consolidation",
                "confirmation": target["email"],
            },
        )

    responses = await asyncio.gather(*(demote(target) for target in targets))
    assert [response.status_code for response in responses] == [200, 200]
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM portal_users WHERE role='super_admin' AND status='active'"
                )
            )
            == 1
        )


@pytest.mark.asyncio
@pytest.mark.usefixtures("initialized_inventory_ledger")
async def test_legacy_order_without_unit_snapshot_cannot_be_silently_reallocated(api_client):
    async with engine.begin() as connection:
        buyer_id = await connection.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        product_id = await connection.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        order_id = await connection.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency,inventory_reservation_active) "
                "VALUES('AT-LEGACY-UNIT',:buyer,200,'rejected',1,'LKR',false) RETURNING id"
            ),
            {"buyer": buyer_id},
        )
        await connection.execute(
            text(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity) "
                "VALUES (:order,:product,2,100,0)"
            ),
            {"order": order_id, "product": product_id},
        )
    response = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision",
        headers=AUTH,
        json={
            "decision": "approved",
            "reason": "Review the legacy unknown unit",
            "confirmation": "AT-LEGACY-UNIT",
        },
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "INVENTORY_ALLOCATION_MISMATCH"
    )
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT status FROM orders WHERE id=:id"), {"id": order_id}
            )
            == "rejected"
        )
        assert (
            await connection.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product_id}
            )
            == 0
        )
        assert await connection.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0


@pytest.mark.asyncio
@pytest.mark.usefixtures("initialized_inventory_ledger")
async def test_eligible_order_override_commits_inventory_history_notification_outbox_and_audit(
    api_client,
):
    async with engine.begin() as connection:
        buyer_id = await connection.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        product_id = await connection.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        order_id = await connection.scalar(
            text("""
            INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,currency,inventory_reservation_active)
            VALUES ('AT-OVERRIDE-1',:buyer,200,'rejected',1,'Integration Buyer','Buyer','LKR',false) RETURNING id
        """),
            {"buyer": buyer_id},
        )
        await connection.execute(
            text(
                "INSERT INTO order_items (order_id,product_id,quantity,unit_price,fulfilled_quantity,price_unit,pieces_per_unit) VALUES (:order,:product,2,100,0,'each',1)"
            ),
            {"order": order_id, "product": product_id},
        )

    listing = await api_client.get("/api/super-admin/orders?search=AT-OVERRIDE-1", headers=AUTH)
    assert listing.status_code == 200
    assert listing.json()["items"][0]["impact"]["inventory"] == "reserve_stock"
    async with engine.connect() as connection:
        before_audit = await connection.scalar(text("SELECT count(*) FROM audit_events"))
    changed = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision",
        headers=AUTH,
        json={
            "decision": "approved",
            "reason": "Reviewed and approved after escalation",
            "confirmation": "AT-OVERRIDE-1",
        },
    )
    assert changed.status_code == 200
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product_id}
            )
            == 2
        )
        invoice_version = await connection.scalar(
            text("SELECT invoice_version FROM orders WHERE id=:id"), {"id": order_id}
        )
        assert invoice_version == 1
        assert await connection.scalar(text("SELECT count(*) FROM order_status_history")) == 1
        assert await connection.scalar(text("SELECT count(*) FROM notifications")) == 1
        assert await connection.scalar(text("SELECT count(*) FROM email_outbox")) == 1
        assert (
            await connection.scalar(text("SELECT count(*) FROM audit_events")) == before_audit + 3
        )
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_command_posted'"
                )
            )
            == 2
        )

    old_token = generate_invoice_token("AT-OVERRIDE-1", order_id, 1)
    rejected = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision",
        headers=AUTH,
        json={
            "decision": "rejected",
            "reason": "Approval reversed after escalation review",
            "confirmation": "AT-OVERRIDE-1",
        },
    )
    assert rejected.status_code == 200
    reapproved = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision",
        headers=AUTH,
        json={
            "decision": "approved",
            "reason": "Evidence resolved the escalation",
            "confirmation": "AT-OVERRIDE-1",
        },
    )
    assert reapproved.status_code == 200
    repeated_reapproval = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision",
        headers=AUTH,
        json={
            "decision": "approved",
            "reason": "Retry of the completed escalation decision",
            "confirmation": "AT-OVERRIDE-1",
        },
    )
    assert repeated_reapproval.status_code == 200

    async with engine.connect() as connection:
        order_state = (
            await connection.execute(
                text("SELECT status, invoice_version, invoice_revoked_at FROM orders WHERE id=:id"),
                {"id": order_id},
            )
        ).one()
        assert tuple(order_state) == ("approved", 2, None)
        assert (
            await connection.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product_id}
            )
            == 2
        )
        assert await connection.scalar(text("SELECT count(*) FROM order_status_history")) == 3
        assert await connection.scalar(text("SELECT count(*) FROM notifications")) == 3
        assert await connection.scalar(text("SELECT count(*) FROM email_outbox")) == 3
        assert (
            await connection.scalar(text("SELECT count(*) FROM audit_events")) == before_audit + 9
        )
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_command_posted'"
                )
            )
            == 4
        )

    stale_download = await api_client.get(f"/api/invoices/{old_token}")
    assert stale_download.status_code == 401
    current_token = generate_invoice_token("AT-OVERRIDE-1", order_id, 2)
    current_download = await api_client.get(f"/api/invoices/{current_token}")
    assert current_download.status_code == 200
    assert current_download.headers["cache-control"] == "private, no-store"


@pytest.mark.asyncio
async def test_super_admin_order_listing_includes_every_order_status_and_filters_status(api_client):
    buyer_id = None
    async with engine.begin() as connection:
        buyer_id = await connection.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await connection.execute(
            text("""
            INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,currency,inventory_reservation_active)
            VALUES
              ('AT-ALL-ORDERS-SUBMITTED',:buyer,100,'submitted',1,'Integration Buyer','Buyer','LKR',false),
              ('AT-ALL-ORDERS-APPROVED',:buyer,100,'approved',1,'Integration Buyer','Buyer','LKR',true),
              ('AT-ALL-ORDERS-REJECTED',:buyer,100,'rejected',1,'Integration Buyer','Buyer','LKR',false),
              ('AT-ALL-ORDERS-PROCESSING',:buyer,100,'processing',1,'Integration Buyer','Buyer','LKR',true),
              ('AT-ALL-ORDERS-DISPATCHED',:buyer,100,'dispatched',1,'Integration Buyer','Buyer','LKR',false),
              ('AT-ALL-ORDERS-DELIVERED',:buyer,100,'delivered',1,'Integration Buyer','Buyer','LKR',false),
              ('AT-ALL-ORDERS-CANCELLED',:buyer,100,'cancelled',1,'Integration Buyer','Buyer','LKR',false)
        """),
            {"buyer": buyer_id},
        )

    listing = await api_client.get("/api/super-admin/orders?search=AT-ALL-ORDERS-", headers=AUTH)
    assert listing.status_code == 200
    payload = listing.json()
    assert payload["totalCount"] == 7
    assert {item["status"] for item in payload["items"]} == {
        "submitted",
        "approved",
        "rejected",
        "processing",
        "dispatched",
        "delivered",
        "cancelled",
    }
    assert all(
        item["impact"] is None
        for item in payload["items"]
        if item["status"] not in {"approved", "rejected"}
    )
    assert all(
        item["impact"] is not None
        for item in payload["items"]
        if item["status"] in {"approved", "rejected"}
    )

    approved = await api_client.get(
        "/api/super-admin/orders?search=AT-ALL-ORDERS-&decision=approved", headers=AUTH
    )
    assert approved.status_code == 200
    assert approved.json()["totalCount"] == 1
    assert approved.json()["items"][0]["status"] == "approved"

    invalid = await api_client.get("/api/super-admin/orders?decision=not-a-status", headers=AUTH)
    assert invalid.status_code == 422
    assert invalid.json()["detail"] == "INVALID_ORDER_STATUS"


@pytest.mark.asyncio
async def test_audit_filters_and_csv_escape_formula_cells(api_client):
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO audit_events (event_type,actor_id,target_type,target_id,reason,created_at)
            VALUES ('formula_test',1,'user','=IMPORTXML(1)','+danger',:created)
        """),
            {"created": datetime.now(timezone.utc)},
        )
    filtered = await api_client.get(
        "/api/super-admin/audit-logs?source=business&event_type=formula_test&target=IMPORTXML",
        headers=AUTH,
    )
    assert filtered.status_code == 200
    assert filtered.json()["totalCount"] == 1
    exported = await api_client.get(
        "/api/super-admin/audit-logs/export?source=business&event_type=formula_test", headers=AUTH
    )
    assert exported.status_code == 200
    assert "'=IMPORTXML" in exported.text
    assert "'+danger" in exported.text

    json_exported = await api_client.get(
        "/api/super-admin/audit-logs/export?source=business&event_type=formula_test&format=json",
        headers=AUTH,
    )
    assert json_exported.status_code == 200
    assert json_exported.headers["content-type"].startswith("application/json")
    assert "filename=super-admin-audit.json" in json_exported.headers["content-disposition"]
    json_payload = json_exported.json()
    assert len(json_payload["rows"]) == 1
    assert json_payload["rows"][0]["source"] == "business"
    assert json_payload["rows"][0]["reason"] == "+danger"


@pytest.mark.asyncio
async def test_concurrent_outbox_workers_skip_locked_rows(monkeypatch):
    delivered: list[str] = []

    async def fake_send(_template, recipient, _data):
        await asyncio.sleep(0.02)
        delivered.append(recipient)

    monkeypatch.setattr(outbox_service, "send_business_mail", fake_send)
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO email_outbox (template,recipient,data,status,retry_count,next_attempt_at)
            VALUES ('test','one@example.test','{}','pending',0,NOW()),
                   ('test','two@example.test','{}','pending',0,NOW())
        """)
        )

    async def flush():
        return await outbox_service.flush_pending(max_items=2)

    counts = await asyncio.gather(flush(), flush())
    assert sum(counts) == 2
    assert sorted(delivered) == ["one@example.test", "two@example.test"]
    async with async_session() as session, session.begin():
        rows = (
            await session.execute(
                text(
                    "SELECT status, claimed_at FROM email_outbox WHERE recipient IN ('one@example.test', 'two@example.test')"
                )
            )
        ).all()
    assert [row[0] for row in rows] == ["sent", "sent"]
    assert all(row[1] is None for row in rows)


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_routes_enqueue_outbox_without_inline_send(api_client, monkeypatch):
    delivered: list[str] = []

    async def fake_send(template, recipient, _data):
        delivered.append(recipient)

    monkeypatch.setattr(outbox_service, "send_business_mail", fake_send)

    async with async_session() as session:
        product_id = await session.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    assert product_id is not None
    response = await api_client.post(
        "/api/orders",
        headers={**BUYER_AUTH, "Idempotency-Key": "outbox-route-inline-check"},
        json={"items": [{"product_id": product_id, "quantity": 1}]},
    )
    assert response.status_code == 200
    assert delivered == []

    async with async_session() as session, session.begin():
        status = await session.scalar(
            text(
                "SELECT status FROM email_outbox WHERE entity_type='order' AND entity_id=:entity_id"
            ),
            {"entity_id": response.json()["order_number"]},
        )
        assert status == "pending"

    delivered_count = await outbox_service.flush_pending(max_items=5)
    assert delivered_count == 2
    assert delivered == [
        "buyer@example.com",
        "admin@example.com",
    ]


@pytest.mark.asyncio
async def test_stale_processing_rows_are_recovered_before_flush(monkeypatch):
    delivered: list[str] = []

    async def fake_send(_template, recipient, _data):
        delivered.append(recipient)

    monkeypatch.setattr(outbox_service, "send_business_mail", fake_send)
    stale_time = datetime.now(timezone.utc) - timedelta(minutes=20)
    active_time = datetime.now(timezone.utc) - timedelta(minutes=2)

    async with async_session() as session, session.begin():
        await session.execute(
            text(
                """
                INSERT INTO email_outbox (template,recipient,data,status,retry_count,claimed_at)
                VALUES
                    ('test', 'stale@example.test', '{}', 'processing', 0, :stale),
                    ('test', 'active@example.test', '{}', 'processing', 0, :active),
                    ('test', 'pending@example.test', '{}', 'pending', 0, null)
                """
            ),
            {"stale": stale_time, "active": active_time},
        )
        await session.execute(
            text(
                "UPDATE email_outbox SET next_attempt_at = NOW() WHERE recipient='pending@example.test'"
            )
        )
        assert (
            await session.scalar(
                text("SELECT count(*) FROM email_outbox WHERE recipient='stale@example.test'")
            )
            == 1
        )
        assert (
            await session.scalar(
                text("SELECT count(*) FROM email_outbox WHERE recipient='active@example.test'")
            )
            == 1
        )

    sent = await outbox_service.flush_pending(max_items=2)
    assert sent == 2
    assert set(delivered) == {"stale@example.test", "pending@example.test"}

    async with async_session() as session, session.begin():
        rows = (
            await session.execute(
                text(
                    "SELECT recipient, status, retry_count, last_error FROM email_outbox WHERE recipient IN "
                    "('stale@example.test', 'active@example.test', 'pending@example.test')"
                    " ORDER BY recipient"
                )
            )
        ).all()
    statuses = {row[0]: tuple(row[1:]) for row in rows}
    assert dict(statuses) == {
        "active@example.test": ("processing", 0, None),
        "pending@example.test": ("sent", 0, None),
        "stale@example.test": ("sent", 1, None),
    }


@pytest.mark.asyncio
async def test_stale_sms_processing_rows_are_recovered_before_flush(monkeypatch):
    delivered: list[str] = []

    async def fake_send(recipient, _message, _purpose, **_kwargs):
        delivered.append(recipient)

    monkeypatch.setattr(outbox_service, "send_transactional_sms", fake_send)
    stale_time = datetime.now(timezone.utc) - timedelta(minutes=20)
    active_time = datetime.now(timezone.utc) - timedelta(minutes=2)
    async with async_session() as session, session.begin():
        await session.execute(
            text("""
            INSERT INTO sms_outbox (recipient,message,purpose,status,retry_count,claimed_at)
            VALUES
              ('+94770000001','stale','transactional','processing',0,:stale),
              ('+94770000002','active','transactional','processing',0,:active)
        """),
            {"stale": stale_time, "active": active_time},
        )

    sent = await outbox_service.flush_pending(max_items=2)
    assert sent == 1
    assert delivered == ["+94770000001"]
    async with async_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT recipient,status,retry_count,last_error FROM sms_outbox ORDER BY recipient"
                )
            )
        ).all()
    statuses = {row[0]: tuple(row[1:]) for row in rows}
    assert statuses == {
        "+94770000001": ("sent", 1, None),
        "+94770000002": ("processing", 0, None),
    }


@pytest.mark.asyncio
async def test_super_admin_manual_retry_requeues_failed_email_and_sms_atomically(api_client):
    async with async_session() as session, session.begin():
        await session.execute(
            text("""
            INSERT INTO email_outbox (template,recipient,data,status,retry_count,last_error)
            VALUES ('test','failed@example.test','{}','failed',5,'provider unavailable')
        """)
        )
        await session.execute(
            text("""
            INSERT INTO sms_outbox (recipient,message,purpose,status,retry_count,last_error)
            VALUES ('+94770000003','retry','transactional','failed',5,'provider unavailable')
        """)
        )

    response = await api_client.post(
        "/api/super-admin/maintenance/outbox/retry",
        headers=AUTH,
        json={
            "reason": "Provider is healthy and delivery state was reviewed",
            "confirmation": "RETRY OUTBOX",
        },
    )
    assert response.status_code == 200
    assert response.json() == {
        "retried": 2,
        "retried_email": 1,
        "retried_sms": 1,
        "delivered": 0,
    }
    async with async_session() as session:
        email = (
            await session.execute(text("SELECT status,retry_count,last_error FROM email_outbox"))
        ).one()
        sms = (
            await session.execute(text("SELECT status,retry_count,last_error FROM sms_outbox"))
        ).one()
        audits = await session.scalar(
            text("SELECT count(*) FROM audit_events WHERE event_type='super_admin_outbox_retry'")
        )
    assert tuple(email) == ("pending", 0, None)
    assert tuple(sms) == ("pending", 0, None)
    assert audits == 1


@pytest.mark.asyncio
async def test_health_probes_auth_and_storage_independently(api_client, monkeypatch):
    class FakeResponse:
        is_success = True
        status_code = 200

    class FakeClient:
        def __init__(self, *_args, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url):
            if "minio" in url:
                raise httpx.ReadTimeout("storage timeout")
            return FakeResponse()

    monkeypatch.setattr("app.modules.administration.router.httpx.AsyncClient", FakeClient)
    response = await api_client.get("/api/super-admin/system/health", headers=AUTH)
    assert response.status_code == 200
    assert response.json()["checks"]["auth_service"] == "ok"
    assert response.json()["checks"]["object_storage"] == "timeout"
    assert response.json()["checks"]["logs"] == "ok"
    assert response.json()["status"] == "degraded"
