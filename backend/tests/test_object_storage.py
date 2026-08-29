import pytest
from app.platform.storage import object_storage
from botocore.config import Config
from botocore.exceptions import ClientError


def test_object_storage_client_has_bounded_timeouts_and_attempts(monkeypatch):
    captured = {}

    def fake_client(_service, **kwargs):
        captured.update(kwargs)
        return object()

    object_storage.get_s3_client.cache_clear()
    monkeypatch.setattr(object_storage.boto3, "client", fake_client)
    object_storage.get_s3_client()
    object_storage.get_s3_client.cache_clear()

    config = captured["config"]
    assert isinstance(config, Config)
    assert config.connect_timeout == object_storage.settings.object_storage_connect_timeout_seconds
    assert config.read_timeout == object_storage.settings.object_storage_read_timeout_seconds
    assert (
        config.retries["total_max_attempts"] == object_storage.settings.object_storage_max_attempts
    )


@pytest.mark.asyncio
async def test_object_storage_operations_handle_success_errors_and_bounded_reads(monkeypatch):
    class Body:
        def __init__(self, chunks):
            self.chunks = list(chunks)
            self.closed = False

        def read(self, _size):
            return self.chunks.pop(0) if self.chunks else b""

        def close(self):
            self.closed = True

    class Client:
        def __init__(self):
            self.mode = "ok"
            self.body = Body([b"hello"])

        def delete_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "DeleteObject"
                )

        def put_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "AccessDenied", "Message": "denied"}}, "PutObject"
                )

        def get_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "GetObject"
                )
            return {"Body": self.body, "ContentType": "application/json"}

        def list_objects_v2(self, **kwargs):
            if kwargs.get("ContinuationToken"):
                return {"Contents": [{"Key": "two"}], "IsTruncated": False}
            return {
                "Contents": [{"Key": "one"}],
                "IsTruncated": True,
                "NextContinuationToken": "next",
            }

    client = Client()

    async def in_thread(function, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr(object_storage, "get_s3_client", lambda: client)
    monkeypatch.setattr(object_storage, "run_in_threadpool", in_thread)
    monkeypatch.setattr(object_storage, "log_event", lambda **_kwargs: None)
    assert await object_storage.delete_storage_object("key", "feedback-private") is True
    assert (
        await object_storage.put_storage_object(
            b"data", "key", bucket="feedback-private", content_type="application/octet-stream"
        )
        is True
    )
    content, content_type = await object_storage.read_storage_object(
        "key", bucket="feedback-private"
    )
    assert content == b"hello" and content_type == "application/json" and client.body.closed
    assert await object_storage.list_storage_objects(
        "feedback/", bucket="feedback-private", max_items=1
    ) == [{"Key": "one"}]

    client.mode = "error"
    assert await object_storage.delete_storage_object("key", "feedback-private") is False
    assert (
        await object_storage.put_storage_object(
            b"data", "key", bucket="feedback-private", content_type="application/octet-stream"
        )
        is False
    )
    with pytest.raises(ClientError):
        await object_storage.read_storage_object("key", bucket="feedback-private")

    client.mode = "ok"
    client.body = Body([b"12345"])
    with pytest.raises(ValueError, match="STORAGE_OBJECT_TOO_LARGE"):
        await object_storage.read_storage_object("key", bucket="feedback-private", max_bytes=3)
