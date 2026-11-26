import base64
import io
import json

import httpx
import pytest
from app.platform.storage import image_processing, mai_image
from PIL import Image

PNG = b"\x89PNG\r\n\x1a\n" + b"generated"


class FakeResponse:
    def __init__(self, status_code: int = 200, payload=None, headers=None):
        self.status_code = status_code
        self._payload = (
            payload
            if payload is not None
            else {"data": [{"b64_json": base64.b64encode(PNG).decode("ascii")}]}
        )
        self.content = json.dumps(self._payload).encode("utf-8")
        self.headers = httpx.Headers(headers or {})

    def json(self):
        return self._payload


class InvalidJsonResponse(FakeResponse):
    def json(self):
        raise ValueError("invalid json")


class FakeClient:
    def __init__(self, response: FakeResponse):
        self.response = response
        self.request = None

    async def post(self, url, **kwargs):
        self.request = (url, kwargs)
        return self.response


class FakeCredential:
    def get_token(self, scope):
        assert scope == mai_image.ENTRA_SCOPE
        return type("Token", (), {"token": "entra-token"})()


@pytest.mark.asyncio
@pytest.mark.parametrize("model", ["mai-image-2-5-flash", "mai-image-2-6-flash", "mai-image-2-7"])
async def test_mai_edit_uses_bounded_official_edit_endpoint(monkeypatch, model):
    client = FakeClient(FakeResponse())

    async def fake_client(*_args, **_kwargs):
        return client

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    monkeypatch.setattr(mai_image.settings, "azure_mai_api_key", "configured-key")
    generated = await mai_image.edit_image(
        b"source",
        "image/png",
        model,
        "configured-key",
        "Preserve the product on white.",
    )

    assert generated == PNG
    url, request = client.request
    assert url.endswith("/mai/v1/images/edits")
    assert request["headers"] == {"api-key": "configured-key"}
    assert request["data"]["model"] == model
    assert request["files"]["image"][2] == "image/png"


@pytest.mark.asyncio
@pytest.mark.parametrize("model", ["mai-image-2-5-flash", "mai-image-2-6-flash", "mai-image-2-7"])
async def test_mai_edit_returns_provider_model_evidence(monkeypatch, model):
    client = FakeClient(
        FakeResponse(
            payload={
                "model": model,
                "data": [{"b64_json": base64.b64encode(PNG).decode("ascii")}],
            }
        )
    )

    async def fake_client(*_args, **_kwargs):
        return client

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    result = await mai_image.edit_image_with_evidence(
        b"source", "image/png", model, "key", "prompt"
    )

    assert result.image == PNG
    assert result.provider_model == model


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "error_code"),
    [(401, "MAI_AUTH_FAILED"), (429, "MAI_RATE_LIMITED"), (503, "MAI_PROVIDER_UNAVAILABLE")],
)
async def test_mai_edit_maps_provider_failures_without_payloads(
    monkeypatch, status_code, error_code
):
    async def fake_client(*_args, **_kwargs):
        return FakeClient(FakeResponse(status_code=status_code))

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    with pytest.raises(mai_image.MaiImageProviderError, match=error_code):
        await mai_image.edit_image(b"source", "image/png", "mai-image-2-5-flash", "key", "prompt")


@pytest.mark.parametrize("model", ["mai-image-2-5-flash", "mai-image-2-6-flash", "mai-image-2-7"])
def test_mai_provider_input_is_png_and_batch_is_disabled(model):
    source = io.BytesIO()
    Image.new("RGB", (1200, 800), "white").save(source, format="JPEG")

    prepared, mime_type = image_processing.prepare_image_provider_input(
        source.getvalue(), 1024, model
    )

    assert mime_type == "image/png"
    assert prepared.startswith(b"\x89PNG\r\n\x1a\n")
    assert mai_image.supports_batch_image(model) is False
    assert mai_image.supports_batch_image("gemini-3.1-flash-lite-image") is True


@pytest.mark.asyncio
async def test_mai_transport_does_not_follow_redirect_or_accept_invalid_output(monkeypatch):
    async def fake_client(*_args, **kwargs):
        assert kwargs["follow_redirects"] is False
        assert isinstance(kwargs["timeout"], httpx.Timeout)
        return FakeClient(FakeResponse(payload={"data": [{"b64_json": "not-base64"}]}))

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    with pytest.raises(mai_image.MaiImageProviderError, match="MODEL_RETURNED_INVALID_IMAGE"):
        await mai_image.edit_image(b"source", "image/png", "mai-image-2-5-flash", "key", "prompt")


@pytest.mark.asyncio
async def test_mai_prefers_refreshable_entra_credential(monkeypatch):
    client = FakeClient(FakeResponse())

    async def fake_client(*_args, **_kwargs):
        return client

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    monkeypatch.setattr(mai_image.settings, "azure_mai_use_entra_id", True)
    monkeypatch.setattr(mai_image, "_entra_credential", FakeCredential())

    await mai_image.edit_image(b"source", "image/png", "mai-image-2-5-flash", "", "prompt")

    assert client.request[1]["headers"] == {"Authorization": "Bearer entra-token"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("model", "mime_type", "api_key", "error_code"),
    [
        ("unknown-image-model", "image/png", "key", "MAI_MODEL_NOT_ALLOWED"),
        ("mai-image-2-5-flash", "image/webp", "key", "SOURCE_IMAGE_UNSUPPORTED_FORMAT"),
        ("mai-image-2-5-flash", "image/png", "", "MAI_NOT_CONFIGURED"),
    ],
)
async def test_mai_rejects_unsupported_or_unconfigured_requests(
    monkeypatch, model, mime_type, api_key, error_code
):
    monkeypatch.setattr(mai_image.settings, "azure_mai_use_entra_id", False)
    with pytest.raises(mai_image.MaiImageProviderError, match=error_code):
        await mai_image.edit_image(b"source", mime_type, model, api_key, "prompt")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("response", "error_code"),
    [
        (FakeResponse(status_code=400), "MAI_REQUEST_REJECTED"),
        (InvalidJsonResponse(), "MODEL_RETURNED_INVALID_IMAGE"),
        (FakeResponse(payload={"data": []}), "MODEL_RETURNED_NO_IMAGE"),
    ],
)
async def test_mai_rejects_bounded_malformed_provider_responses(monkeypatch, response, error_code):
    async def fake_client(*_args, **_kwargs):
        return FakeClient(response)

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    monkeypatch.setattr(mai_image.settings, "azure_mai_use_entra_id", False)
    with pytest.raises(mai_image.MaiImageProviderError, match=error_code):
        await mai_image.edit_image(b"source", "image/jpeg", "mai-image-2-5-flash", "key", "prompt")


@pytest.mark.asyncio
async def test_mai_failure_retains_only_safe_provider_diagnostics(monkeypatch):
    response = FakeResponse(
        status_code=400,
        payload={"error": {"code": "InvalidImage", "message": "private provider response"}},
        headers={"apim-request-id": "request-1234"},
    )

    async def fake_client(*_args, **_kwargs):
        return FakeClient(response)

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    monkeypatch.setattr(mai_image.settings, "azure_mai_use_entra_id", False)
    with pytest.raises(mai_image.MaiImageProviderError) as caught:
        await mai_image.edit_image(
            b"private image", "image/png", "mai-image-2-5-flash", "key", "private prompt"
        )

    assert caught.value.code == "MAI_REQUEST_REJECTED"
    assert caught.value.diagnostics["provider_http_status"] == 400
    assert caught.value.diagnostics["provider_request_id"] == "request-1234"
    assert caught.value.diagnostics["provider_error_code"] == "InvalidImage"
    assert "private provider response" not in repr(caught.value.diagnostics)
    assert "private prompt" not in repr(caught.value.diagnostics)
    assert "private image" not in repr(caught.value.diagnostics)


def test_image_failure_diagnostic_is_bounded_and_sanitized():
    from app.platform.storage.image_processing import (
        append_image_failure_diagnostic,
        build_image_failure_diagnostic,
    )

    error = image_processing.ImageEnhancementError(
        "MAI_REQUEST_REJECTED",
        {
            "stage": "provider_request",
            "provider": "azure-mai",
            "provider_http_status": 400,
            "provider_request_id": "request-1234",
            "provider_error_code": "InvalidImage",
            "provider_duration_ms": 18,
            "provider_message": "must not be retained",
        },
    )
    diagnostic = build_image_failure_diagnostic(
        error, error_code=error.code, attempt=2, attempt_duration_ms=42.6
    )
    assert diagnostic["providerHttpStatus"] == 400
    assert diagnostic["providerRequestId"] == "request-1234"
    assert diagnostic["attemptDurationMs"] == 43
    assert "provider_message" not in diagnostic

    retained = append_image_failure_diagnostic(
        [{"attempt": attempt} for attempt in range(1, 12)], diagnostic
    )
    assert len(retained) == 10
    assert retained[0] == {"attempt": 3}
    assert retained[-1] == diagnostic

    long_attempt = build_image_failure_diagnostic(
        error, error_code=error.code, attempt=2, attempt_duration_ms=900_000
    )
    assert long_attempt["attemptDurationMs"] == 600_000


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "transport_error", [httpx.ReadTimeout("timeout"), httpx.ReadError("closed")]
)
async def test_mai_maps_transport_failures_to_safe_error(monkeypatch, transport_error):
    class FailingClient:
        async def post(self, *_args, **_kwargs):
            raise transport_error

    async def fake_client(*_args, **_kwargs):
        return FailingClient()

    monkeypatch.setattr(mai_image, "get_http_client", fake_client)
    monkeypatch.setattr(mai_image.settings, "azure_mai_use_entra_id", False)
    with pytest.raises(mai_image.MaiImageProviderError, match="MAI_PROVIDER_UNAVAILABLE"):
        await mai_image.edit_image(b"source", "image/png", "mai-image-2-5-flash", "key", "prompt")
