import time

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
        # The migrated system templates are authorization data, not an allow-all
        # dependency override. Recreate their explicit seeds after fixture reset.
        for persona, grants in DEFAULT_PERMISSIONS.items():
            role_id = await connection.scalar(
                text(
                    "INSERT INTO access_roles (key,name,normalized_name,base_role,is_system) VALUES (:key,:name,:name,:persona,true) RETURNING id"
                ),
                {"key": "system_" + persona, "name": "default " + persona, "persona": persona},
            )
            for code in sorted(grants):
                await connection.execute(
                    text(
                        "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:role,:code)"
                    ),
                    {"role": role_id, "code": code},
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
async def api_client():
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://integration.test") as client:
        yield client


@pytest.fixture(scope="session", autouse=True)
async def dispose_engine_after_suite():
    yield
    await engine.dispose()
