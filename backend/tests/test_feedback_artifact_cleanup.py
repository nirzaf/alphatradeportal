from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.modules.feedback.worker import _orphan_candidates
from app.platform.storage import object_storage
from app.platform.storage.object_storage import StorageObjectPage


class _AsyncSessionContext:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *_args):
        return False


def _database(referenced: list[str]):
    return SimpleNamespace(
        execute=AsyncMock(
            return_value=SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: referenced),
            ),
        ),
    )


def _object(key: str, last_modified: datetime):
    return {"Key": key, "LastModified": last_modified}


@pytest.mark.asyncio
async def test_later_page_orphan_is_found_without_deleting_references(monkeypatch):
    from app.modules.feedback import worker

    now = datetime.now(timezone.utc)
    monkeypatch.setattr(worker.settings, "feedback_artifact_cleanup_batch_size", 1)
    monkeypatch.setattr(worker.settings, "feedback_artifact_orphan_age_hours", 24)
    first_page_objects = [
        _object(f"feedback/referenced-{index}", now - timedelta(days=2)) for index in range(100)
    ]
    pages = AsyncMock(
        side_effect=[
            StorageObjectPage(first_page_objects, "page-2"),
            StorageObjectPage([_object("feedback/later-orphan", now - timedelta(days=2))], None),
        ],
    )
    monkeypatch.setattr(worker, "list_storage_objects_page", pages)
    monkeypatch.setattr(
        worker,
        "async_session",
        lambda: _AsyncSessionContext(_database([item["Key"] for item in first_page_objects])),
    )
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(worker, "delete_storage_object", delete)
    monkeypatch.setattr(worker, "log_event", Mock())

    await worker.reconcile_feedback_artifacts()

    assert pages.await_count == 2
    assert pages.await_args_list[0].kwargs["continuation_token"] is None
    assert pages.await_args_list[1].kwargs["continuation_token"] == "page-2"
    delete.assert_awaited_once_with(
        "feedback/later-orphan", worker.settings.feedback_storage_bucket
    )


@pytest.mark.asyncio
async def test_cleanup_scans_all_pages_but_deletes_globally_oldest_bounded_set(monkeypatch):
    from app.modules.feedback import worker

    now = datetime.now(timezone.utc)
    monkeypatch.setattr(worker.settings, "feedback_artifact_cleanup_batch_size", 2)
    monkeypatch.setattr(worker.settings, "feedback_artifact_orphan_age_hours", 24)
    pages = AsyncMock(
        side_effect=[
            StorageObjectPage(
                [
                    _object("feedback/first-newer", now - timedelta(days=3)),
                    _object("feedback/first-oldest", now - timedelta(days=8)),
                ],
                "page-2",
            ),
            StorageObjectPage(
                [
                    _object("feedback/later-oldest", now - timedelta(days=10)),
                    _object("feedback/later-middle", now - timedelta(days=5)),
                ],
                None,
            ),
        ],
    )
    log = Mock()
    monkeypatch.setattr(worker, "list_storage_objects_page", pages)
    monkeypatch.setattr(worker, "async_session", lambda: _AsyncSessionContext(_database([])))
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(worker, "delete_storage_object", delete)
    monkeypatch.setattr(worker, "log_event", log)

    await worker.reconcile_feedback_artifacts()

    assert pages.await_count == 2
    assert [call.args[0] for call in delete.await_args_list] == [
        "feedback/later-oldest",
        "feedback/first-oldest",
    ]
    metadata = log.call_args.kwargs
    assert metadata["pages_scanned"] == 2
    assert metadata["objects_scanned"] == 4
    assert metadata["eligible_orphans"] == 4
    assert metadata["delete_attempts"] == 2
    assert metadata["deleted"] == 2
    assert "feedback/" not in str(metadata)
    assert "page-2" not in str(metadata)


def test_orphan_candidate_validation_and_cutoff_are_strict():
    cutoff = datetime(2026, 8, 23, 12, tzinfo=timezone.utc)
    objects = [
        _object("feedback/old", cutoff - timedelta(seconds=1)),
        _object("feedback/exact", cutoff),
        _object("feedback/new", cutoff + timedelta(seconds=1)),
        _object("feedback/referenced", cutoff - timedelta(days=2)),
        {"Key": "feedback/missing-time"},
        {"Key": "", "LastModified": cutoff - timedelta(days=2)},
        {"Key": 123, "LastModified": cutoff - timedelta(days=2)},
    ]

    assert _orphan_candidates(objects, {"feedback/referenced"}, cutoff, 10) == ["feedback/old"]


@pytest.mark.asyncio
async def test_empty_and_single_page_buckets_are_safe_noops(monkeypatch):
    from app.modules.feedback import worker

    for page in (StorageObjectPage([], None), StorageObjectPage([], None)):
        pages = AsyncMock(return_value=page)
        monkeypatch.setattr(worker, "list_storage_objects_page", pages)
        monkeypatch.setattr(worker, "async_session", lambda: _AsyncSessionContext(_database([])))
        delete = AsyncMock(return_value=True)
        monkeypatch.setattr(worker, "delete_storage_object", delete)
        monkeypatch.setattr(worker, "log_event", Mock())

        await worker.reconcile_feedback_artifacts()

        delete.assert_not_awaited()
        assert pages.await_count == 1


@pytest.mark.asyncio
async def test_repeated_continuation_token_aborts_before_delete(monkeypatch):
    from app.modules.feedback import worker

    now = datetime.now(timezone.utc)
    pages = AsyncMock(
        side_effect=[
            StorageObjectPage([_object("feedback/old-1", now - timedelta(days=3))], "repeat"),
            StorageObjectPage([_object("feedback/old-2", now - timedelta(days=4))], "repeat"),
        ],
    )
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(worker, "list_storage_objects_page", pages)
    monkeypatch.setattr(worker, "async_session", lambda: _AsyncSessionContext(_database([])))
    monkeypatch.setattr(worker, "delete_storage_object", delete)

    with pytest.raises(RuntimeError, match="STORAGE_PAGINATION_ERROR"):
        await worker.reconcile_feedback_artifacts()
    delete.assert_not_awaited()


@pytest.mark.asyncio
async def test_listing_failure_aborts_without_partial_deletion(monkeypatch):
    from app.modules.feedback import worker

    now = datetime.now(timezone.utc)
    pages = AsyncMock(
        side_effect=[
            StorageObjectPage([_object("feedback/old", now - timedelta(days=3))], "page-2"),
            RuntimeError("storage unavailable"),
        ],
    )
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr(worker, "list_storage_objects_page", pages)
    monkeypatch.setattr(worker, "async_session", lambda: _AsyncSessionContext(_database([])))
    monkeypatch.setattr(worker, "delete_storage_object", delete)

    with pytest.raises(RuntimeError, match="storage unavailable"):
        await worker.reconcile_feedback_artifacts()
    delete.assert_not_awaited()


@pytest.mark.asyncio
async def test_delete_failure_does_not_stop_remaining_candidates(monkeypatch):
    from app.modules.feedback import worker

    now = datetime.now(timezone.utc)
    pages = AsyncMock(
        return_value=StorageObjectPage(
            [
                _object("feedback/old-1", now - timedelta(days=3)),
                _object("feedback/old-2", now - timedelta(days=4)),
            ],
            None,
        ),
    )
    delete = AsyncMock(side_effect=[False, True])
    log = Mock()
    monkeypatch.setattr(worker.settings, "feedback_artifact_cleanup_batch_size", 2)
    monkeypatch.setattr(worker, "list_storage_objects_page", pages)
    monkeypatch.setattr(worker, "async_session", lambda: _AsyncSessionContext(_database([])))
    monkeypatch.setattr(worker, "delete_storage_object", delete)
    monkeypatch.setattr(worker, "log_event", log)

    await worker.reconcile_feedback_artifacts()

    assert delete.await_count == 2
    assert log.call_args.kwargs["delete_attempts"] == 2
    assert log.call_args.kwargs["deleted"] == 1


@pytest.mark.asyncio
async def test_storage_page_helper_uses_explicit_s3_continuation_and_clamps_page_size(monkeypatch):
    class Client:
        def __init__(self):
            self.calls = []

        def list_objects_v2(self, **kwargs):
            self.calls.append(kwargs)
            if kwargs.get("ContinuationToken"):
                return {
                    "Contents": [{"Key": "feedback/two"}],
                    "IsTruncated": True,
                    "NextContinuationToken": "next-2",
                }
            return {"Contents": [{"Key": "feedback/one"}], "IsTruncated": False}

    client = Client()

    async def in_thread(function, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr(object_storage, "get_s3_client", lambda: client)
    monkeypatch.setattr(object_storage, "run_in_threadpool", in_thread)

    first = await object_storage.list_storage_objects_page(
        "feedback/", bucket="feedback-private", page_size=0
    )
    second = await object_storage.list_storage_objects_page(
        "feedback/", bucket="feedback-private", continuation_token="next-1", page_size=1001
    )

    assert first.items == [{"Key": "feedback/one"}]
    assert first.next_continuation_token is None
    assert second.items == [{"Key": "feedback/two"}]
    assert second.next_continuation_token == "next-2"
    assert client.calls == [
        {"Bucket": "feedback-private", "Prefix": "feedback/", "MaxKeys": 1},
        {
            "Bucket": "feedback-private",
            "Prefix": "feedback/",
            "MaxKeys": 1000,
            "ContinuationToken": "next-1",
        },
    ]


@pytest.mark.asyncio
async def test_storage_page_helper_rejects_truncated_response_without_token(monkeypatch):
    class Client:
        def list_objects_v2(self, **_kwargs):
            return {"Contents": [], "IsTruncated": True}

    async def in_thread(function, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr(object_storage, "get_s3_client", lambda: Client())
    monkeypatch.setattr(object_storage, "run_in_threadpool", in_thread)

    with pytest.raises(RuntimeError, match="STORAGE_PAGINATION_ERROR"):
        await object_storage.list_storage_objects_page("feedback/", bucket="feedback-private")
