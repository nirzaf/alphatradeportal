from botocore.config import Config

from app.platform.storage import object_storage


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
    assert config.retries["total_max_attempts"] == object_storage.settings.object_storage_max_attempts
