"""Read-only cutover diagnostic. No production changes or automatic activation."""

import argparse
import asyncio
import json

from sqlalchemy import text

from app.platform.auth.permissions import PERMISSIONS
from app.platform.database.database import engine


async def check_access_preflight(
    *, writers_confirmed: bool = False, rollback_enforcement_confirmed: bool = False
) -> dict:
    async with engine.connect() as db:
        invalid = list(
            (
                await db.execute(
                    text(
                        "SELECT p.id FROM portal_users p LEFT JOIN access_roles r ON r.id=p.access_role_id WHERE p.role IN ('admin','catalog_staff') AND (r.id IS NULL OR r.base_role<>p.role OR r.archived_at IS NOT NULL OR access_effective_permissions(p.id) IS NULL) ORDER BY p.id"
                    )
                )
            ).scalars()
        )
        unknown = list(
            (
                await db.execute(
                    text(
                        "SELECT DISTINCT permission_code FROM (SELECT permission_code FROM access_role_permissions UNION SELECT permission_code FROM user_permission_overrides) p WHERE NOT (permission_code=ANY(CAST(:known AS text[]))) ORDER BY permission_code"
                    ),
                    {"known": list(PERMISSIONS)},
                )
            ).scalars()
        )
    faults = []
    if invalid:
        faults.append("INVALID_STAFF_POLICY")
    if unknown:
        faults.append("UNKNOWN_PERMISSION_KEYS")
    if not writers_confirmed:
        faults.append("WRITER_COMPATIBILITY_UNVERIFIED")
    if not rollback_enforcement_confirmed:
        faults.append("ROLLBACK_ENFORCEMENT_UNVERIFIED")
    return {
        "status": "blocked" if faults else "passed",
        "invalid_profile_ids": invalid,
        "unknown_permission_count": len(unknown),
        "writers_confirmed": writers_confirmed,
        "rollback_enforcement_confirmed": rollback_enforcement_confirmed,
        "faults": faults,
    }


async def _main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--writers-confirmed",
        action="store_true",
        help="Operator has separately verified all old auth/backend writers are drained",
    )
    parser.add_argument(
        "--rollback-enforcement-confirmed",
        action="store_true",
        help="Operator has verified a recovery-controlled rollback that preserves policy enforcement",
    )
    args = parser.parse_args()
    try:
        result = await check_access_preflight(
            writers_confirmed=args.writers_confirmed,
            rollback_enforcement_confirmed=args.rollback_enforcement_confirmed,
        )
    except Exception as exc:
        result = {
            "status": "blocked",
            "faults": ["ACCESS_POLICY_UNAVAILABLE"],
            "error_type": type(exc).__name__,
        }
    print(json.dumps(result))
    await engine.dispose()
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_main()))
