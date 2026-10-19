"""Real SQL validation using temporary tables only, never a shared test schema."""

import json
import os
from uuid import uuid4

import pytest
from app.platform.auth.support import validate_support_grant
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        not os.environ.get("SUPPORT_TEST_DATABASE_URL"),
        reason="isolated support PostgreSQL URL required",
    ),
]


@pytest.fixture
async def support_db():
    url = os.environ["SUPPORT_TEST_DATABASE_URL"].replace(
        "postgresql://", "postgresql+asyncpg://", 1
    )
    engine = create_async_engine(url)
    claims = {
        "sub": "buyer",
        "support_actor_id": 1,
        "support_target_id": 2,
        "support_role": "buyer",
        "support_session_id": str(uuid4()),
        "super_admin_elevated": False,
    }
    try:
        async with engine.begin() as connection:
            for statement in [
                "CREATE TEMP TABLE auth_verifications (id text, identifier text, value text, expires_at timestamptz)",
                'CREATE TEMP TABLE auth_sessions (id text, user_id text, expires_at timestamptz, "superAdminVerifiedAt" timestamptz)',
                "CREATE TEMP TABLE portal_users (id bigint, auth_user_id text, role text, status text)",
                "INSERT INTO portal_users VALUES (1,'operator','super_admin','active'), (2,'buyer','buyer','active')",
                "INSERT INTO auth_sessions VALUES ('parent','operator',NOW()+INTERVAL '1 day',NOW()-INTERVAL '1 second')",
                "INSERT INTO auth_verifications VALUES ('other','otp','not-json',NOW()+INTERVAL '1 day')",
            ]:
                await connection.execute(text(statement))
            await connection.execute(
                text("""
                INSERT INTO auth_verifications VALUES (:id,'support-session:' || :id,:value,NOW()+INTERVAL '15 minutes')
            """),
                {
                    "id": claims["support_session_id"],
                    "value": json.dumps(
                        {
                            "actor_session_id": "parent",
                            "target_auth_id": "buyer",
                            "role": "buyer",
                        }
                    ),
                },
            )
            async with AsyncSession(bind=connection) as db:
                yield db, claims
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_live_grant_accepts_target_but_does_not_require_target_active_status(support_db):
    db, claims = support_db
    await validate_support_grant(claims, db)


@pytest.mark.asyncio
async def test_live_catalog_staff_grant_is_bound_to_staff_role_and_target(support_db):
    db, claims = support_db
    claims.update(
        sub="staff",
        support_target_id=3,
        support_role="catalog_staff",
    )
    await db.execute(text("INSERT INTO portal_users VALUES (3,'staff','catalog_staff','active')"))
    await db.execute(
        text("""
            UPDATE auth_verifications SET value=:value
            WHERE id=:grant_id
        """),
        {
            "grant_id": claims["support_session_id"],
            "value": json.dumps(
                {
                    "actor_session_id": "parent",
                    "target_auth_id": "staff",
                    "role": "catalog_staff",
                }
            ),
        },
    )
    await validate_support_grant(claims, db)
    await db.execute(text("UPDATE portal_users SET role='admin' WHERE id=3"))
    with pytest.raises(HTTPException) as error:
        await validate_support_grant(claims, db)
    assert error.value.detail == "SUPPORT_SESSION_EXPIRED"
    await db.execute(text("UPDATE portal_users SET status='suspended' WHERE id=2"))
    # Profile/account-state screens remain accessible; ActiveUser still blocks writes.
    await validate_support_grant(claims, db)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change",
    [
        "DELETE FROM auth_verifications WHERE identifier LIKE 'support-session:%'",
        "UPDATE auth_verifications SET expires_at=NOW()-INTERVAL '1 second'",
        "DELETE FROM auth_sessions",
        "UPDATE auth_sessions SET expires_at=NOW()-INTERVAL '1 second'",
        "UPDATE auth_sessions SET \"superAdminVerifiedAt\"=NOW()-INTERVAL '8 days'",
        "UPDATE auth_sessions SET \"superAdminVerifiedAt\"=NOW()+INTERVAL '1 hour'",
        "UPDATE portal_users SET status='disabled' WHERE id=1",
        "UPDATE portal_users SET role='admin' WHERE id=1",
        "UPDATE portal_users SET role='super_admin' WHERE id=2",
        "DELETE FROM portal_users WHERE id=2",
    ],
)
async def test_live_grant_rejects_revocation_expiry_parent_or_target_changes(support_db, change):
    db, claims = support_db
    await db.execute(text(change))
    with pytest.raises(HTTPException) as error:
        await validate_support_grant(claims, db)
    assert error.value.status_code == 401
