from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from app.modules.administration.communications_router import mail_transactions
from fastapi import HTTPException
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user


def request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/v1/super-admin/communications/transactions",
            "headers": [(b"x-correlation-id", b"test-correlation")],
            "query_string": b"",
            "client": ("127.0.0.1", 8000),
            "server": ("test", 80),
        }
    )


@pytest.mark.asyncio
async def test_mail_transactions_apply_bounded_defaults_and_prefix_search():
    row = SimpleNamespace(
        id=1,
        provider_email_id="email-1",
        event_type="email.delivered",
        status="DELIVERED",
        sender="mail@example.com",
        recipient="buyer@example.com",
        recipient_count=1,
        subject="Order approved",
        template="order-status",
        delivery_key="delivery-1",
        correlation_id="corr-mail-1",
        details_json={"source": "usesend"},
        occurred_at=datetime(2026, 8, 22, tzinfo=timezone.utc),
        attempt=1,
    )
    session = FakeSession(
        [
            FakeResult(value=1),
            FakeResult(rows=[row]),
            FakeResult(rows=[("email.delivered", 1)]),
        ]
    )

    response = await mail_transactions(
        request(),
        session,
        make_user(user_id=7, role="super_admin"),
        search="buyer",
        date_from=None,
        date_to=None,
    )

    assert response.total_count == 1
    assert response.items[0].provider_email_id == "email-1"
    assert response.items[0].correlation_id == "corr-mail-1"
    assert response.next_page is None


@pytest.mark.asyncio
async def test_mail_transactions_support_exact_correlation_search():
    session = FakeSession(
        [
            FakeResult(value=0),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
        ]
    )

    await mail_transactions(
        request(),
        session,
        make_user(user_id=7, role="super_admin"),
        search="corr-mail-1",
        date_from=None,
        date_to=None,
    )

    filtered_statement = session.statements[0]
    assert "mail_transaction_events.correlation_id =" in str(filtered_statement)


@pytest.mark.asyncio
async def test_mail_transactions_reject_unknown_event_type():
    with pytest.raises(HTTPException) as exc_info:
        await mail_transactions(
            request(),
            FakeSession([]),
            make_user(user_id=7, role="super_admin"),
            event_type="email.unknown",
            date_from=None,
            date_to=None,
        )
    assert exc_info.value.detail == "INVALID_MAIL_EVENT_TYPE"
