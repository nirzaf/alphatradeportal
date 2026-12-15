import time
from uuid import uuid4

import pytest
from app.main import app
from app.platform.auth.permissions import DEFAULT_PERMISSIONS
from app.platform.database.database import engine
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text


@pytest.fixture(autouse=True)
async def reset_database(monkeypatch):
    async def verify_test_token(token: str):
        subjects = {
            "buyer-token": "integration-buyer",
            "admin-token": "integration-admin",
            "suspended-token": "integration-suspended",
            "disabled-token": "integration-disabled",
            "super-token": "integration-super",
            "stale-super-token": "integration-super",
        }
        subject = subjects.get(token)
        if subject is None:
            raise AssertionError(f"Unexpected integration token: {token}")
        now = int(time.time())
        stale_at = now - 3600
        return {
            "sub": subject,
            "email": f"{subject}@example.test",
            "mfa": token == "admin-token",
            **({"session_id": "integration-admin-session"} if token == "admin-token" else {}),
            **(
                {"session_id": "integration-super-session"}
                if token in {"super-token", "stale-super-token"}
                else {}
            ),
            "super_admin_elevated": token in {"super-token", "stale-super-token"},
            "super_admin_elevated_at": now if token == "super-token" else stale_at,
            "super_admin_elevated_until": (
                now + 7 * 24 * 60 * 60 if token == "super-token" else stale_at + 7 * 24 * 60 * 60
            )
            if token in {"super-token", "stale-super-token"}
            else None,
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", verify_test_token)
    async with engine.begin() as connection:
        table_names = (
            (
                await connection.execute(
                    text(
                        "SELECT tablename FROM pg_tables "
                        "WHERE schemaname = 'public' AND tablename <> 'alembic_version'"
                    )
                )
            )
            .scalars()
            .all()
        )
        quoted_table_names = ", ".join(
            f'"{name.replace(chr(34), chr(34) * 2)}"' for name in table_names
        )
        if quoted_table_names:
            await connection.execute(
                text(f"TRUNCATE TABLE {quoted_table_names} RESTART IDENTITY CASCADE")
            )
        if "pricing_revision" in table_names:
            # Restore only the migrated singleton after isolated-test truncation;
            # never seed commercial categories or buyer assignments.
            await connection.execute(text("INSERT INTO pricing_revision(id,version) VALUES(1,1)"))
        if "staff_low_stock_alert_config" in table_names:
            # Low-stock alerts are opt-in; truncation restores only the disabled
            # singleton and never invents recipients.
            await connection.execute(
                text("INSERT INTO staff_low_stock_alert_config(id,version) VALUES(1,1)")
            )
        if "promotion_workflow_state" in table_names:
            await connection.execute(
                text(
                    "INSERT INTO promotion_workflow_state(id,enforced,schedule_version) VALUES(1,true,0)"
                )
            )
        # The migrated system templates are authorization data, not an allow-all
        # dependency override. Recreate their explicit seeds after fixture reset.
        for persona, grants in DEFAULT_PERMISSIONS.items():
            role_id = await connection.scalar(
                text(
                    "INSERT INTO access_roles (key,name,normalized_name,base_role,is_system) VALUES (:key,:name,:name,:persona,true) RETURNING id"
                ),
                {"key": "system_" + persona, "name": "default " + persona, "persona": persona},
            )
            await connection.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) "
                    "SELECT :role, code FROM unnest(CAST(:codes AS text[])) AS grants(code)"
                ),
                {"role": role_id, "codes": sorted(grants)},
            )
        await connection.execute(
            text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES
              ('Integration Buyer','Buyer','buyer@example.com','integration-buyer','buyer','active','en'),
              ('Integration Admin','Admin','admin@example.com','integration-admin','admin','active','en'),
              ('Suspended Buyer','Suspended','suspended@example.com','integration-suspended','buyer','suspended','en'),
              ('Disabled Buyer','Disabled','disabled@example.com','integration-disabled','buyer','disabled','en')
              ,('Integration Super','Super','integration-super@example.test','integration-super','super_admin','active','en')
        """)
        )
        # Admin and Super Admin JWTs are honoured only while their
        # email-OTP-verified session lives.
        await connection.execute(
            text("""
            INSERT INTO auth_users (id,name,email,email_verified)
            VALUES ('integration-admin','Admin','admin@example.com',true),
                   ('integration-super','Super','integration-super@example.test',true)
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO auth_sessions (id,user_id,token,expires_at,updated_at,"mfaVerifiedAt")
            VALUES ('integration-admin-session','integration-admin','integration-admin-token',
                    NOW() + INTERVAL '1 day',NOW(),NOW())
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO auth_sessions
              (id,user_id,token,expires_at,updated_at,"superAdminVerifiedAt")
            VALUES ('integration-super-session','integration-super','integration-super-token',
                    NOW() + INTERVAL '1 day',NOW(),NOW() - INTERVAL '1 hour')
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO product_categories (name,sort_order,active)
            VALUES ('GENERAL HOUSEHOLDS',7,true)
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
            VALUES (
              'INT-TEA','Integration Tea','GENERAL HOUSEHOLDS',
              'A freshly packed integration tea prepared for automated catalog and order checks.',
              'case',100.00,10,0,1,1,1,true
            )
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO product_images (product_id,url,position)
            SELECT id,'https://cdn.example.test/int-tea-front.jpg',0 FROM products WHERE sku='INT-TEA'
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO product_images (product_id,url,position)
            SELECT id,'https://cdn.example.test/int-tea-back.jpg',1 FROM products WHERE sku='INT-TEA'
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO product_image_enhancements
              (product_image_id,source_sha256,status,optimized_url,model,prompt_version,attempts)
            SELECT id,repeat('a',64),'approved','https://cdn.example.test/int-tea-approved.webp',
                   'integration-model','integration-prompt',1
            FROM product_images WHERE url='https://cdn.example.test/int-tea-front.jpg'
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO system_settings (key,value) VALUES
              ('enable_inventory','true'::jsonb),
              ('outbox_flush_enabled','false'::jsonb)
        """)
        )
    yield


@pytest.fixture
def approved_promotion_revision(reset_database):
    async def create(
        session,
        *,
        created_by: int,
        campaign_type: str = "promotional_offers",
        asset_url: str = "https://cdn.example.test/int-tea-front.jpg",
        destination_url: str = "https://alphatradecentre.com/?product=1",
        audience: dict | None = None,
    ) -> str:
        from app.modules.administration.promotion_models import (
            PromotionDecision,
            PromotionDraft,
            PromotionRevision,
        )
        from app.modules.catalog.public import Product
        from sqlalchemy import select

        product = await session.scalar(select(Product).where(Product.active.is_(True)).limit(1))
        assert product is not None
        draft_id = str(uuid4())
        revision_id = str(uuid4())
        session.add(PromotionDraft(id=draft_id, created_by=created_by, current_version=1))
        session.add(
            PromotionRevision(
                id=revision_id,
                draft_id=draft_id,
                version=1,
                operation_id=uuid4(),
                request_hash="a" * 64,
                created_by=created_by,
                product_id=product.id,
                product_name_snapshot=product.name,
                asset_url_snapshot=asset_url,
                destination_url=destination_url,
                captions_json={"en": "Promotion", "ta": "விளம்பரம்", "si": "ප්‍රවර්ධනය"},
                campaign_type=campaign_type,
                audience_criteria=audience or {},
                content_hash="b" * 64,
            )
        )
        await session.flush()
        session.add_all(
            [
                PromotionDecision(
                    operation_id=uuid4(),
                    request_hash="c" * 64,
                    draft_id=draft_id,
                    revision_id=revision_id,
                    actor_id=created_by,
                    action="submitted",
                    reason="Integration test submission",
                ),
                PromotionDecision(
                    operation_id=uuid4(),
                    request_hash="d" * 64,
                    draft_id=draft_id,
                    revision_id=revision_id,
                    actor_id=created_by + 1,
                    action="approved",
                    reason="Independent integration test approval",
                ),
            ]
        )
        await session.flush()
        return revision_id

    return create


@pytest.fixture
async def api_client():
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://integration.test") as client:
        yield client


@pytest.fixture(scope="session", autouse=True)
async def dispose_engine_after_suite():
    yield
    await engine.dispose()


@pytest.fixture
async def ledger_virtual_locations(reset_database):
    """Restore only virtual seed rows after truncation, never reinstall old DDL."""
    parent = None
    async with engine.begin() as db:
        for kind in ("warehouse", "zone", "floor", "bin"):
            existing = await db.scalar(
                text(
                    "SELECT id FROM inventory_locations WHERE kind=:kind AND is_system_unallocated"
                ),
                {"kind": kind},
            )
            if existing is None:
                existing = await db.scalar(
                    text(
                        "INSERT INTO inventory_locations(parent_id,kind,code,name,is_system_unallocated) VALUES (:parent,:kind,'UNALLOCATED',:name,true) RETURNING id"
                    ),
                    {
                        "parent": parent,
                        "kind": kind,
                        "name": f"Unallocated {kind} (virtual/legacy)",
                    },
                )
            parent = existing
    return parent


@pytest.fixture
async def initialized_inventory_ledger(ledger_virtual_locations):
    """Opt-in isolated opening seed, after ordinary products/users/settings exist.

    Keep legacy counter-writer tests unchanged until T012–T016 convert those paths.
    No production initialization is wired to application startup or migrations.
    """
    from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
    from app.platform.database.database import async_session

    after_id = 0
    receipts = []
    while True:
        async with async_session() as db:
            plans = await read_opening_products(db, after_id=after_id)
        if not plans:
            break
        for plan in plans:
            async with async_session() as db, db.begin():
                receipts.append(await initialize_product_inventory(db, plan))
        after_id = plans[-1].product_id
    return receipts


@pytest.fixture
async def verified_checkout_buyer(reset_database):
    """Verified phone and complete saved delivery details, with no implicit session."""
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true,'+94770000001',true)"
            )
        )
        await db.execute(
            text(
                "UPDATE portal_users SET phone='+94770000001',street_address='Test Road',city='Fort',district='Colombo',province='Western' WHERE auth_user_id='integration-buyer'"
            )
        )


@pytest.fixture
async def legacy_buyer_session(verified_checkout_buyer, monkeypatch):
    """Opt-in live Buyer session for older bearer-fixture lifecycle journeys.

    Keep the existing mock-token transport, while the new reservation boundary
    proves its real database session. New inventory journeys use signed JWTs.
    Catalog reads, quotes and checkout revalidate this session through the
    shared pricing fence, so any Buyer request reaching them needs this fixture.
    """
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('legacy-ledger-buyer-session','integration-buyer','synthetic-legacy-ledger-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )

    async def with_live_session(token):
        identity = await original(token)
        if identity.get("sub") == "integration-buyer":
            identity = {**identity, "session_id": "legacy-ledger-buyer-session"}
        return identity

    monkeypatch.setattr(jwt_verifier, "verify_access_token", with_live_session)


@pytest.fixture
async def ledger_buyer_session(initialized_inventory_ledger, legacy_buyer_session):
    """Combine an initialized opening ledger with the live legacy test session."""
