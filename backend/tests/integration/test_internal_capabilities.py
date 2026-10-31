"""T001: parity on the real migrated, isolated PostgreSQL evaluator."""

import pytest
from app.platform.auth.permissions import evaluate_permissions
from app.platform.database.database import engine
from sqlalchemy import text

from ..test_internal_capabilities import INTERNAL, required_closure

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("persona", ["admin", "catalog_staff"])
@pytest.mark.parametrize("key", INTERNAL)
@pytest.mark.parametrize("mode", ["grant", "allow", "deny", "missing_prerequisite"])
async def test_internal_sql_python_policy_parity(persona, key, mode):
    grants = required_closure(key)
    overrides = []
    if mode == "allow":
        grants.remove(key)
        overrides = [{"permission": key, "effect": "allow"}]
    elif mode == "deny":
        overrides = [{"permission": key, "effect": "deny"}]
    elif mode == "missing_prerequisite":
        required = INTERNAL[key][1]
        if required:
            grants.remove(sorted(required)[0])
        else:
            grants.remove(key)
    async with engine.begin() as db:
        role = await db.scalar(
            text(
                "INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES ('internal-test','Internal test','internal test',:persona) RETURNING id"
            ),
            {"persona": persona},
        )
        user = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,role,status,access_role_id) VALUES ('Synthetic internal','Synthetic operator',:persona,'active',:role) RETURNING id"
            ),
            {"persona": persona, "role": role},
        )
        for permission in grants:
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:role,:code)"
                ),
                {"role": role, "code": permission},
            )
        for override in overrides:
            await db.execute(
                text(
                    "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) VALUES (:user,:code,:effect,'Synthetic policy test',:user)"
                ),
                {"user": user, "code": override["permission"], "effect": override["effect"]},
            )
        actual = await db.scalar(text("SELECT access_effective_permissions(:user)"), {"user": user})
    expected = evaluate_permissions(
        persona=persona, role_persona=persona, grants=grants, overrides=overrides
    )
    assert (actual is not None) == expected.valid
    if expected.valid:
        assert set(actual) == expected.permissions
