"""Unit and integration tests for invoice PDF generation, 7-day token security, and Text.lk SMS outbox."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.media.public import InvoiceCacheAssetClaim
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.invoice_cleanup import cache_pending_invoices, cleanup_archived_invoices
from app.modules.orders.invoice_generator import (
    _invoice_selling_unit_label,
    generate_order_invoice_pdf,
)
from app.modules.orders.invoice_tokens import (
    _get_signing_key,
    generate_invoice_token,
    verify_invoice_token,
)
from app.modules.orders.lifecycle import invoice_is_available
from app.modules.orders.models import Order, OrderItem
from app.platform.settings.config import settings
from pypdf import PdfReader

from .conftest import FakeResult, FakeSession, make_user


def test_invoice_signing_key_fails_closed_without_secret(monkeypatch):
    from app.platform.settings.config import settings

    monkeypatch.setattr(settings, "invoice_signing_secret", "")
    monkeypatch.setattr(settings, "internal_auth_admin_token", "local-auth-admin-token")
    monkeypatch.setattr(settings, "internal_mail_token", "local-mail-token")
    with pytest.raises(RuntimeError, match="INVOICE_SIGNING_SECRET must be configured"):
        _get_signing_key()


def test_invoice_signing_key_uses_configured_secret(monkeypatch):
    from app.platform.settings.config import settings

    monkeypatch.setattr(settings, "invoice_signing_secret", "real-invoice-secret-xyz")
    assert _get_signing_key() == "real-invoice-secret-xyz"


def test_invoice_signing_key_rejects_placeholder_internal_tokens(monkeypatch):
    """A placeholder internal token must never be used as the signing key."""
    from app.platform.settings.config import settings

    monkeypatch.setattr(settings, "invoice_signing_secret", "")
    monkeypatch.setattr(settings, "internal_auth_admin_token", "local-auth-admin-token")
    monkeypatch.setattr(settings, "internal_mail_token", "real-mail-token")
    with pytest.raises(RuntimeError, match="INVOICE_SIGNING_SECRET must be configured"):
        _get_signing_key()


@pytest.fixture
def buyer_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": False}

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)
    monkeypatch.setattr("app.modules.orders.router.verify_access_token", fake_verify)


@pytest.fixture
def admin_identity(monkeypatch):
    async def fake_verify(_token):
        return {
            "sub": "auth-9",
            "email": "admin@example.com",
            "mfa": True,
            "session_id": "admin-session",
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)
    monkeypatch.setattr("app.modules.orders.router.verify_access_token", fake_verify)

    async def fence(db, identifiers, **kwargs):
        for identifier in identifiers:
            db.info[("inventory_order_scope", identifier)] = True
        return identifiers

    monkeypatch.setattr("app.modules.orders.admin_router.fence_order_inventory_effects", fence)


AUTH = {"Authorization": "Bearer valid-token"}


def _set_invoice_identity(monkeypatch, identity):
    async def fake_verify(_token):
        return identity

    monkeypatch.setattr("app.modules.orders.router.verify_access_token", fake_verify)


def _available_invoice_order(*, order_id, buyer_id):
    return Order(
        id=order_id,
        order_number=f"AT-{order_id:010d}",
        buyer_id=buyer_id,
        total_amount=Decimal("1000.00"),
        status="approved",
        created_at=datetime.now(timezone.utc),
        invoice_asset_id=order_id,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
    )


def queue(client, *sessions):
    for s in sessions:
        client.sessions.append(s)


def test_invoice_pdf_generator():
    order = SimpleNamespace(
        order_number="AT-INV-TEST",
        created_at=datetime.now(timezone.utc),
        status="approved",
        currency="LKR",
        total_amount=Decimal("25000.00"),
        business_name="Ceylon Retailers Ltd",
        contact_name="Kamal Perera",
        phone="+94771234567",
        delivery_address="45 Galle Road, Colombo 03",
        billing_address="45 Galle Road, Colombo 03",
        po_reference="PO-2026-001",
        payment_terms="Net 30 Days",
        item_count=2,
    )
    items = [
        SimpleNamespace(
            product_name="Ceylon Black Tea FP",
            sku="TEA-BOPF-01",
            pack="24x400g Case",
            quantity=10,
            unit_price=Decimal("1500.00"),
            line_total=Decimal("15000.00"),
        ),
        SimpleNamespace(
            product_name="Organic Coconut Milk",
            sku="COCO-ORG-02",
            pack="12x400ml Carton",
            quantity=10,
            unit_price=Decimal("1000.00"),
            # Historical/order-adjustment rows may legitimately rely on the
            # quantity × unit-price fallback instead of a stored snapshot.
            line_total=None,
        ),
    ]

    pdf_bytes = generate_order_invoice_pdf(order, items)
    assert isinstance(pdf_bytes, bytes)
    assert len(pdf_bytes) > 1000
    assert pdf_bytes.startswith(b"%PDF-")

    reader = PdfReader(BytesIO(pdf_bytes))
    invoice_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "mail@quadrate.lk" not in invoice_text
    assert "mail@alphatradecentre.com" not in invoice_text
    assert "contact@alphatradecentre.com" in invoice_text
    assert "No.32 MAIN STREET KURUNEGALA" in invoice_text
    assert reader.pages[0].images


def test_invoice_pdf_renders_extended_price_unit_snapshots_without_changing_totals():
    order = SimpleNamespace(
        order_number="AT-INV-PRICE-UNITS",
        created_at=datetime.now(timezone.utc),
        status="approved",
        currency="LKR",
        total_amount=Decimal("65.00"),
        business_name="Trade Partner",
        contact_name="Purchasing Department",
        phone="+94770000000",
        delivery_address="Colombo",
        billing_address="Colombo",
        item_count=3,
    )
    items = [
        SimpleNamespace(
            product_name="Forty piece pack",
            sku="PACK-40",
            pack="case",
            quantity=2,
            unit_price=Decimal("5.00"),
            line_total=Decimal("10.00"),
            price_unit="40pc",
        ),
        SimpleNamespace(
            product_name="Sixty piece pack",
            sku="PACK-60",
            pack="carton",
            quantity=3,
            unit_price=Decimal("10.00"),
            line_total=Decimal("30.00"),
            price_unit="60pc",
        ),
        SimpleNamespace(
            product_name="Historical unit unknown",
            sku="LEGACY-UNKNOWN",
            pack="legacy",
            quantity=5,
            unit_price=Decimal("5.00"),
            line_total=Decimal("25.00"),
            price_unit=None,
        ),
    ]

    pdf_bytes = generate_order_invoice_pdf(order, items)
    invoice_text = "\n".join(
        page.extract_text() or "" for page in PdfReader(BytesIO(pdf_bytes)).pages
    )
    normalized_invoice_text = " ".join(invoice_text.split())

    assert "Forty piece pack" in invoice_text
    assert "Sixty piece pack" in invoice_text
    assert "40 pcs" in normalized_invoice_text
    assert "60 pcs" in normalized_invoice_text
    assert "Historical unit unknown" in invoice_text
    assert "Rs. 65.00" in invoice_text
    assert "Each" not in invoice_text


def test_invoice_custom_selling_unit_text_is_escaped_and_keeps_its_snapshot_count():
    label = _invoice_selling_unit_label("custom", 30, "<b>Tray</b>")
    assert label == "&lt;b&gt;Tray&lt;/b&gt; (30 pcs)"


def test_invoice_pdf_replaces_legacy_company_email_override():
    order = SimpleNamespace(
        order_number="AT-INV-BRANDING",
        created_at=datetime.now(timezone.utc),
        status="approved",
        currency="LKR",
        total_amount=Decimal("1000.00"),
        business_name="Trade Partner",
        contact_name="Purchasing Department",
        phone="+94770000000",
        delivery_address="Colombo",
        billing_address="Colombo",
        item_count=1,
    )
    item = SimpleNamespace(
        product_name="Tea",
        sku="TEA-01",
        pack="12x400g",
        quantity=1,
        unit_price=Decimal("1000.00"),
        line_total=Decimal("1000.00"),
    )

    pdf_bytes = generate_order_invoice_pdf(
        order,
        [item],
        company_info={
            "name": "Alpha Trade Centre",
            "tagline": "Wholesale Trade",
            "address": "No.32 MAIN STREET KURUNEGALA",
            "email": "MAIL@ALPHATRADECENTRE.COM",
            "support": "support@alphatrade.lk",
            "phone": "+94 11 234 5678",
            "reg_no": "PV-00239481",
        },
    )
    invoice_text = "\n".join(
        page.extract_text() or "" for page in PdfReader(BytesIO(pdf_bytes)).pages
    )
    assert "mail@quadrate.lk" not in invoice_text.lower()
    assert "mail@alphatradecentre.com" not in invoice_text.lower()
    assert "contact@alphatradecentre.com" in invoice_text.lower()
    assert "no.32 main street kurunegala" in invoice_text.lower()


def test_invoice_tokens():
    order_number = "AT-TOK-001"
    token = generate_invoice_token(order_number, 42, 1, expires_in_days=7)
    claims = verify_invoice_token(
        token, expected_order_number=order_number, expected_invoice_version=1
    )

    assert claims["order_number"] == order_number
    assert claims["order_id"] == 42
    assert claims["invoice_version"] == 1
    assert claims["type"] == "invoice_download"

    # Mismatched order number
    with pytest.raises(ValueError, match="does not match"):
        verify_invoice_token(token, expected_order_number="AT-OTHER")

    # Expired token
    expired_token = generate_invoice_token(order_number, 42, 1, expires_in_days=-1)
    with pytest.raises(ValueError, match="expired"):
        verify_invoice_token(expired_token)

    with pytest.raises(ValueError, match="no longer valid"):
        verify_invoice_token(token, expected_invoice_version=2)


@pytest.mark.parametrize(
    ("status", "revoked", "available"),
    [
        ("approved", False, True),
        ("processing", False, True),
        ("dispatched", False, True),
        ("delivered", False, True),
        ("submitted", False, False),
        ("rejected", True, False),
        ("cancelled", True, False),
    ],
)
def test_invoice_availability_follows_order_and_revocation_lifecycle(status, revoked, available):
    order = Order(
        status=status,
        invoice_asset_id=1,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=2,
        invoice_revoked_at=datetime.now(timezone.utc) if revoked else None,
    )
    assert invoice_is_available(order) is available


@pytest.mark.asyncio
async def test_invoice_cache_upload_runs_from_worker_after_business_commit(monkeypatch):
    row = SimpleNamespace(
        id=7,
        object_key="invoices/AT-CACHE_v1.pdf",
        status="invoice_cache_pending",
        updated_at=datetime.now(timezone.utc),
    )
    order = Order(
        id=70,
        order_number="AT-CACHE",
        buyer_id=1,
        total_amount=Decimal("1000"),
        status="approved",
        invoice_asset_id=7,
        invoice_version=1,
        created_at=datetime.now(timezone.utc),
    )
    order_item = OrderItem(
        id=1,
        order_id=70,
        product_id=1,
        quantity=1,
        unit_price=Decimal("1000"),
        line_total=Decimal("1000"),
        product_name="Tea",
    )
    uploads = []

    class MockS3:
        def put_object(self, **kwargs):
            uploads.append(kwargs)

    monkeypatch.setattr("app.modules.orders.invoice_cleanup.get_s3_client", lambda: MockS3())

    class RecordingSession(FakeSession):
        def __init__(self, results):
            super().__init__(results)
            self.executed = []

        async def execute(self, *args, **kwargs):
            self.executed.append((args, kwargs))
            return await super().execute(*args, **kwargs)

    session = RecordingSession(
        [
            FakeResult(rows=[row]),
            FakeResult(rows=[order]),
            FakeResult(rows=[order_item]),
            FakeResult(rows=[order]),
            FakeResult(),
        ]
    )
    assert await cache_pending_invoices(session) == 1
    assert uploads[0]["Key"] == row.object_key
    final_params = session.executed[-1][0][0].compile().params
    assert len(uploads[0]["Body"]) in final_params.values()


@pytest.mark.parametrize("claim_count", [1, 10])
@pytest.mark.asyncio
async def test_invoice_cache_batch_query_count_does_not_grow_with_claims(monkeypatch, claim_count):
    claims = [
        InvoiceCacheAssetClaim(asset_id=index, object_key=f"invoices/{index}.pdf")
        for index in range(1, claim_count + 1)
    ]
    orders = [
        Order(
            id=index,
            order_number=f"AT-CACHE-{index}",
            buyer_id=1,
            total_amount=Decimal("1000"),
            status="approved",
            invoice_asset_id=index,
            invoice_version=1,
            created_at=datetime.now(timezone.utc),
        )
        for index in range(1, claim_count + 1)
    ]
    items = [
        OrderItem(
            id=index,
            order_id=index,
            product_id=1,
            quantity=1,
            unit_price=Decimal("1000"),
            line_total=Decimal("1000"),
            product_name="Tea",
        )
        for index in range(1, claim_count + 1)
    ]
    session = FakeSession(
        [FakeResult(rows=orders), FakeResult(rows=items), FakeResult(rows=orders)]
    )
    monkeypatch.setattr(
        "app.modules.orders.invoice_cleanup.claim_pending_invoice_cache_assets",
        AsyncMock(return_value=claims),
    )
    monkeypatch.setattr(
        "app.modules.orders.invoice_cleanup.run_cpu_bound",
        AsyncMock(return_value=b"%PDF-test"),
    )
    monkeypatch.setattr(
        "app.modules.orders.invoice_cleanup.run_in_threadpool",
        AsyncMock(return_value=None),
    )
    finalize = AsyncMock(return_value=None)
    monkeypatch.setattr(
        "app.modules.orders.invoice_cleanup.finalize_invoice_cache_batch",
        finalize,
    )

    assert await cache_pending_invoices(session, batch_size=claim_count) == claim_count
    assert len(session.statements) == 3
    finalize.assert_awaited_once()


@pytest.mark.asyncio
async def test_invoice_cleanup_failure_leaves_archived_row_retryable(monkeypatch):
    row = SimpleNamespace(
        id=7,
        object_key="invoices/revoked.pdf",
        status="archived",
        updated_at=datetime.now(timezone.utc),
    )

    async def fail_delete(_object_key):
        return False

    monkeypatch.setattr("app.modules.orders.invoice_cleanup.delete_storage_object", fail_delete)
    session = FakeSession([FakeResult(rows=[row]), FakeResult()])
    assert await cleanup_archived_invoices(session) == 0
    assert session.results == []


@pytest.mark.asyncio
async def test_invoice_cleanup_marks_archived_object_deleted_after_storage_success(monkeypatch):
    row = SimpleNamespace(
        id=8,
        object_key="invoices/revoked-v1.pdf",
        status="archived",
        updated_at=datetime.now(timezone.utc),
    )
    deleted = []

    async def delete(object_key):
        deleted.append(object_key)
        return True

    monkeypatch.setattr("app.modules.orders.invoice_cleanup.delete_storage_object", delete)
    session = FakeSession([FakeResult(rows=[row]), FakeResult()])
    assert await cleanup_archived_invoices(session) == 1
    assert deleted == [row.object_key]
    assert session.results == []


def test_admin_approval_generates_invoice_and_sms(client, admin_identity, monkeypatch):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = Order(
        id=10,
        order_number="AT-0000000010",
        buyer_id=1,
        total_amount=Decimal("5000.00"),
        status="submitted",
        business_name="Super Mart",
        contact_name="Sunil Silva",
        phone="+94779876543",
        delivery_address="Colombo 05",
        item_count=1,
        inventory_reservation_active=False,
        created_at=datetime.now(timezone.utc),
    )
    item = OrderItem(
        id=1,
        order_id=10,
        product_id=1,
        quantity=5,
        unit_price=Decimal("1000.00"),
        product_name="Sample Item",
        sku="SAMPLE-01",
        pack="1x5",
        line_total=Decimal("5000.00"),
    )

    # Queries in single request session:
    # 1. require_role: admin user
    # 2. require_role: live Admin session
    # 3. approve_order: select Order
    # 4. _buyer_email: select User
    # 5. _process_order_approval_invoice_and_sms: select OrderItems (for invoice)
    # 6. _process_order_approval_invoice_and_sms: insert media_assets
    order_session = FakeSession(
        [
            FakeResult(admin),
            FakeResult("admin-session"),
            FakeResult(order),
            FakeResult(make_user(user_id=1, role="buyer", email="buyer@example.com")),
            FakeResult(rows=[item]),
            FakeResult(value=99),
        ]
    )

    queue(
        client,
        order_session,
    )

    response = client.post(f"/api/admin/orders/{order.id}/approve", headers=AUTH)
    assert response.status_code == 200
    assert response.json()["status"] == "approved"
    assert len(order_session.results) == 0, f"Remaining results: {order_session.results}"
    assert order.status == "approved"
    assert order.invoice_url is not None
    assert order.invoice_generated_at is not None
    assert order.invoice_asset_id == 99

    # Verify SMS outbox entry was queued in session.added
    sms_entries = [obj for obj in order_session.added if isinstance(obj, SmsOutbox)]
    assert len(sms_entries) == 1
    assert sms_entries[0].recipient == "+94779876543"
    assert sms_entries[0].purpose == "order-approval"
    assert "approved" in sms_entries[0].message
    assert "/api/v1/invoices/" in sms_entries[0].message
    assert f"{settings.buyer_portal_url}/invoices/" not in sms_entries[0].message


def test_download_invoice_with_valid_token(client):
    order = Order(
        id=20,
        order_number="AT-0000000020",
        buyer_id=1,
        total_amount=Decimal("3000.00"),
        status="approved",
        business_name="Trade Mart",
        contact_name="Silva",
        phone="+94771122334",
        delivery_address="Kandy",
        created_at=datetime.now(timezone.utc),
        invoice_asset_id=20,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
    )
    item = OrderItem(
        id=2,
        order_id=20,
        product_id=2,
        quantity=3,
        unit_price=Decimal("1000.00"),
        product_name="Kandy Tea",
        sku="TEA-KDY",
        line_total=Decimal("3000.00"),
    )

    token = generate_invoice_token(order.order_number, order.id, 1, expires_in_days=7)

    # 1. select Order by order_number
    # 2. select OrderItem where order_id
    queue(
        client,
        FakeSession([FakeResult(order), FakeResult(rows=[item])]),
    )

    response = client.get(f"/api/orders/{order.order_number}/invoice?token={token}")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.content.startswith(b"%PDF-")


def test_download_invoice_by_direct_token_endpoint(client, caplog):
    order = Order(
        id=30,
        order_number="AT-0000000030",
        buyer_id=1,
        total_amount=Decimal("4000.00"),
        status="approved",
        business_name="Galle Traders",
        contact_name="Perera",
        phone="+94771122335",
        delivery_address="Galle",
        created_at=datetime.now(timezone.utc),
        invoice_asset_id=30,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
    )
    item = OrderItem(
        id=3,
        order_id=30,
        product_id=3,
        quantity=4,
        unit_price=Decimal("1000.00"),
        product_name="Southern Spices",
        sku="SPICE-01",
        line_total=Decimal("4000.00"),
    )

    token = generate_invoice_token(order.order_number, order.id, 1, expires_in_days=7)

    # 1. select Order by order_number
    # 2. select OrderItem where order_id
    queue(
        client,
        FakeSession([FakeResult(order), FakeResult(rows=[item])]),
    )

    caplog.set_level("INFO", logger="alphatrade")
    response = client.get(f"/api/invoices/{token}")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.content.startswith(b"%PDF-")
    # The link is a seven-day bearer credential; request logs keep only the route.
    server_logs = "\n".join(
        record.getMessage() for record in caplog.records if record.name == "alphatrade"
    )
    assert token not in server_logs
    assert "/api/v1/invoices/[redacted]" in server_logs


def test_download_invoice_unauthorized_without_token_or_session(client):
    order = Order(
        id=40,
        order_number="AT-0000000040",
        buyer_id=1,
        total_amount=Decimal("1000.00"),
        status="approved",
        created_at=datetime.now(timezone.utc),
        invoice_asset_id=40,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
    )

    queue(
        client,
        FakeSession([FakeResult(order)]),
    )

    response = client.get(f"/api/orders/{order.order_number}/invoice")
    assert response.status_code == 401


def test_authenticated_buyer_cannot_download_revoked_cancelled_order_invoice(
    client, buyer_identity
):
    buyer = make_user(user_id=1, role="buyer", email="buyer@example.com")
    order = Order(
        id=41,
        order_number="AT-0000000041",
        buyer_id=buyer.id,
        total_amount=Decimal("1800.00"),
        status="cancelled",
        invoice_asset_id=41,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
        invoice_revoked_at=datetime.now(timezone.utc),
        created_at=datetime.now(timezone.utc),
    )
    queue(client, FakeSession([FakeResult(order)]))

    response = client.get(f"/api/orders/{order.order_number}/invoice", headers=AUTH)

    assert response.status_code == 404
    assert response.json()["detail"] == "Invoice not available"


def test_authenticated_buyer_cannot_download_another_buyers_invoice(client, buyer_identity):
    buyer = make_user(user_id=1, role="buyer", email="buyer@example.com")
    order = Order(
        id=42,
        order_number="AT-0000000042",
        buyer_id=2,
        total_amount=Decimal("900.00"),
        status="approved",
        invoice_asset_id=42,
        invoice_generated_at=datetime.now(timezone.utc),
        invoice_version=1,
        created_at=datetime.now(timezone.utc),
    )
    queue(client, FakeSession([FakeResult(order), FakeResult(buyer)]))

    response = client.get(f"/api/orders/{order.order_number}/invoice", headers=AUTH)

    assert response.status_code == 403


@pytest.mark.parametrize("role", ["buyer", "admin", "super_admin"])
def test_invoice_bearer_allows_only_the_entitled_active_role_paths(client, monkeypatch, role):
    user_id = {"buyer": 1, "admin": 9, "super_admin": 10}[role]
    user = make_user(user_id=user_id, role=role)
    identity = {"sub": user.auth_user_id, "mfa": role == "admin"}
    lookups = [FakeResult(user)]
    if role == "admin":
        identity["session_id"] = "admin-session"
        lookups.append(FakeResult("admin-session"))
    if role == "super_admin":
        now = int(datetime.now(timezone.utc).timestamp())
        identity.update(
            {
                "session_id": "super-admin-session",
                "super_admin_elevated": True,
                "super_admin_elevated_at": now,
                "super_admin_elevated_until": now + 7 * 24 * 60 * 60,
            }
        )
        lookups.append(FakeResult("super-admin-session"))
    _set_invoice_identity(monkeypatch, identity)

    order = _available_invoice_order(order_id=51, buyer_id=1)
    queue(client, FakeSession([FakeResult(order), *lookups]))
    render_pdf = AsyncMock(return_value=b"%PDF-authorized")
    monkeypatch.setattr("app.modules.orders.router._invoice_pdf_bytes", render_pdf)

    response = client.get(f"/api/orders/{order.order_number}/invoice", headers=AUTH)

    assert response.status_code == 200
    assert response.content == b"%PDF-authorized"
    assert response.headers["cache-control"] == "private, no-store"
    render_pdf.assert_awaited_once()


@pytest.mark.parametrize(
    ("role", "user_id", "status", "identity_overrides", "expected_detail"),
    [
        ("buyer", 1, "suspended", {}, "ACCOUNT_SUSPENDED"),
        ("buyer", 1, "active", {"support_session_id": "support-session"}, "BUYER_ONLY"),
        ("buyer", 2, "active", {}, "Access denied"),
        ("admin", 9, "active", {"mfa": False}, "ADMIN_MFA_REQUIRED"),
        ("super_admin", 10, "active", {}, "SUPER_ADMIN_ELEVATION_REQUIRED"),
        ("catalog_staff", 11, "active", {"mfa": True}, "INSUFFICIENT_PERMISSION"),
    ],
)
def test_invoice_bearer_denies_inactive_support_or_unentitled_identities_before_render(
    client, monkeypatch, role, user_id, status, identity_overrides, expected_detail
):
    user = make_user(user_id=user_id, role=role, status=status)
    identity = {"sub": user.auth_user_id, "mfa": False} | identity_overrides
    _set_invoice_identity(monkeypatch, identity)

    order = _available_invoice_order(order_id=52, buyer_id=1)
    queue(client, FakeSession([FakeResult(order), FakeResult(user)]))
    render_pdf = AsyncMock(return_value=b"%PDF-must-not-be-rendered")
    monkeypatch.setattr("app.modules.orders.router._invoice_pdf_bytes", render_pdf)

    response = client.get(f"/api/orders/{order.order_number}/invoice", headers=AUTH)

    assert response.status_code == 403
    assert response.json()["detail"] == expected_detail
    render_pdf.assert_not_awaited()


def test_historical_order_without_generated_invoice_is_not_downloadable(client, buyer_identity):
    order = Order(
        id=45,
        order_number="AT-0000000045",
        buyer_id=1,
        total_amount=Decimal("750.00"),
        status="approved",
        created_at=datetime.now(timezone.utc),
    )
    queue(client, FakeSession([FakeResult(order)]))

    response = client.get(f"/api/orders/{order.order_number}/invoice", headers=AUTH)

    assert response.status_code == 404
    assert response.json()["detail"] == "Invoice not available"


def test_order_list_reports_only_existing_generated_invoices(client, buyer_identity):
    buyer = make_user(user_id=1, role="buyer", email="buyer@example.com")
    generated_at = datetime.now(timezone.utc)
    generated = Order(
        id=43,
        order_number="AT-0000000043",
        buyer_id=buyer.id,
        total_amount=Decimal("1200.00"),
        status="approved",
        item_count=1,
        invoice_asset_id=43,
        invoice_generated_at=generated_at,
        invoice_version=1,
        created_at=generated_at,
    )
    historical = Order(
        id=44,
        order_number="AT-0000000044",
        buyer_id=buyer.id,
        total_amount=Decimal("800.00"),
        status="approved",
        item_count=1,
        created_at=generated_at - timedelta(days=1),
    )
    queue(
        client,
        FakeSession(
            [
                FakeResult(buyer),
                FakeResult(value=2),
                FakeResult(rows=[generated, historical]),
            ]
        ),
    )

    response = client.get("/api/orders", headers=AUTH)

    assert response.status_code == 200
    orders = response.json()["orders"]
    assert orders[0]["invoice_available"] is True
    assert orders[0]["invoice_generated_at"] == generated_at.isoformat()
    assert orders[1]["invoice_available"] is False
    assert orders[1]["invoice_generated_at"] is None
