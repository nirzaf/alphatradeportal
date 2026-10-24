"""Unit tests for deterministic Super Admin audit query ordering."""

from unittest.mock import AsyncMock

import pytest
from app.modules.administration.router import _audit_rows
from sqlalchemy.dialects import postgresql


class EmptyScalarResult:
    def scalars(self):
        return self

    def all(self):
        return []


@pytest.mark.asyncio
async def test_audit_rows_orders_both_sources_by_timestamp_and_id():
    db = type(
        "FakeSession",
        (),
        {"execute": AsyncMock(return_value=EmptyScalarResult())},
    )()

    assert await _audit_rows(db, limit=12) == []

    statements = [call.args[0] for call in db.execute.await_args_list]
    assert len(statements) == 2
    assert "ORDER BY audit_events.created_at DESC, audit_events.id DESC" in str(
        statements[0].compile(dialect=postgresql.dialect())
    )
    assert "ORDER BY auth_audit_logs.created_at DESC, auth_audit_logs.id DESC" in str(
        statements[1].compile(dialect=postgresql.dialect())
    )
