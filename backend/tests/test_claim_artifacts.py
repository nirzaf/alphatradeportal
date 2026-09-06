from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.orders import claim_artifacts, claims_router
from starlette.datastructures import UploadFile


@pytest.mark.asyncio
async def test_reconciliation_preserves_recent_and_referenced_objects(monkeypatch):
    now = datetime.now(timezone.utc)
    page = SimpleNamespace(
        items=[
            {"Key": "claims/recent", "LastModified": now},
            {"Key": "claims/referenced", "LastModified": now - timedelta(days=10)},
            {"Key": "claims/orphan", "LastModified": now - timedelta(days=10)},
            {"Key": "other/private", "LastModified": now - timedelta(days=10)},
        ],
        next_continuation_token="next-page",
    )
    monkeypatch.setattr(claim_artifacts, "list_storage_objects_page", AsyncMock(return_value=page))
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(claim_artifacts, "delete_storage_object", delete)
    session = AsyncMock()
    session.execute.side_effect = [
        SimpleNamespace(scalar_one_or_none=lambda: 1),
        SimpleNamespace(scalar_one_or_none=lambda: None),
    ]
    context = AsyncMock()
    context.__aenter__.return_value = session
    monkeypatch.setattr(claim_artifacts, "async_session", lambda: context)
    assert await claim_artifacts.reconcile_claim_artifacts() == "next-page"
    delete.assert_awaited_once_with(
        "claims/orphan", bucket=claim_artifacts.settings.claim_storage_bucket
    )


@pytest.mark.asyncio
async def test_claim_storage_success_then_database_failure_compensates(monkeypatch):
    monkeypatch.setattr(
        claims_router, "_owned_claim", AsyncMock(return_value=SimpleNamespace(id=1))
    )
    image = SimpleNamespace(
        content=b"canonical-image", mime_type="image/webp", sha256="a" * 64, width=1, height=1
    )
    monkeypatch.setattr(claims_router, "run_cpu_bound", AsyncMock(return_value=image))
    put = AsyncMock(return_value=True)
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(claims_router, "put_storage_object", put)
    monkeypatch.setattr(claims_router, "delete_storage_object", delete)
    session = SimpleNamespace(
        execute=AsyncMock(return_value=SimpleNamespace(scalar_one=lambda: 0)),
        add=lambda value: None,
        flush=AsyncMock(side_effect=RuntimeError("transaction failed")),
    )
    with pytest.raises(RuntimeError, match="transaction failed"):
        await claims_router.add_claim_attachment(
            1,
            UploadFile(filename="evidence.png", file=BytesIO(b"image")),
            session,
            SimpleNamespace(id=1),
        )
    put.assert_awaited_once()
    delete.assert_awaited_once_with(
        put.await_args.args[1], bucket=claims_router.settings.claim_storage_bucket
    )
