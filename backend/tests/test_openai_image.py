import base64
import json

import httpx
import pytest
from app.modules.administration.schemas import ImageEnhancementAttemptDiagnosticOut
from app.platform.queueing import DISPATCH_CONFIRMED_NOT_SENT_CODES
from app.platform.storage import image_processing, openai_image
from app.platform.storage.image_provenance import ImageProviderResult

PNG = b"\x89PNG\r\n\x1a\n" + b"generated"


class FakeResponse:
    def __init__(self, status_code: int = 200, payload=None, headers=None):
        self.status_code = status_code
        self._payload = payload or {
            "model": "gpt-image-2.6-sunburst",
            "data": [{"b64_json": base64.b64encode(PNG).decode("ascii")}],
        }
        self.content = json.dumps(self._payload).encode("utf-8")
        self.headers = httpx.Headers(headers or {})

    def json(self):
        return self._payload


class FakeClient:
    def __init__(self, response):
        self.response = response
        self.request = None

    async def post(self, url, **kwargs):
        self.request = (url, kwargs)
        return self.response


@pytest.mark.asyncio
@pytest.mark.parametrize("model", ["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"])
async def test_openai_edit_uses_images_edit_api_with_bounded_settings(monkeypatch, model):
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

    monkeypatch.setattr(openai_image, "get_http_client", fake_client)
    result = await openai_image.edit_image_with_evidence(
        b"source", "image/webp", model, "configured-key", "Preserve the product on white."
    )

    assert result.image == PNG
    assert result.provider_model == model
    url, request = client.request
    assert url == "https://api.openai.com/v1/images/edits"
    assert request["headers"] == {"Authorization": "Bearer configured-key"}
    assert request["data"] == {
        "model": model,
        "prompt": "Preserve the product on white.",
        "size": "1024x1024",
        "quality": "medium",
        "complexity": "medium",
        "output_format": "png",
    }
    assert request["files"]["image[]"] == ("source.webp", b"source", "image/webp")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "provider_code", "error_code"),
    [
        (401, "invalid_api_key", "OPENAI_AUTH_FAILED"),
        (429, "rate_limit_exceeded", "OPENAI_RATE_LIMITED"),
        (408, "request_timeout", "OPENAI_PROVIDER_UNAVAILABLE"),
        (503, "server_error", "OPENAI_PROVIDER_UNAVAILABLE"),
        (400, "moderation_blocked", "OPENAI_REQUEST_REJECTED"),
    ],
)
async def test_openai_errors_keep_only_status_request_id_and_safe_code(
    monkeypatch, status_code, provider_code, error_code
):
    client = FakeClient(
        FakeResponse(
            status_code=status_code,
            payload={"error": {"code": provider_code, "message": "private provider detail"}},
            headers={"x-request-id": "req_safe_123"},
        )
    )

    async def fake_client(*_args, **_kwargs):
        return client

    monkeypatch.setattr(openai_image, "get_http_client", fake_client)
    with pytest.raises(openai_image.OpenAIImageProviderError, match=error_code) as caught:
        await openai_image.edit_image_with_evidence(
            b"private image", "image/png", "gpt-image-2.6-sunburst", "private-key", "private prompt"
        )

    assert caught.value.diagnostics["provider"] == "openai"
    assert caught.value.diagnostics["provider_http_status"] == status_code
    assert caught.value.diagnostics["provider_request_id"] == "req_safe_123"
    assert caught.value.diagnostics["provider_error_code"] == provider_code
    assert "private provider detail" not in repr(caught.value.diagnostics)
    assert "private prompt" not in repr(caught.value.diagnostics)
    assert "private image" not in repr(caught.value.diagnostics)
    assert "private-key" not in repr(caught.value.diagnostics)
    if status_code == 408:
        assert error_code not in DISPATCH_CONFIRMED_NOT_SENT_CODES
        assert error_code not in image_processing.NON_RETRYABLE_ERROR_CODES


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("model", "mime_type", "api_key", "error_code"),
    [
        ("unknown-model", "image/png", "key", "OPENAI_MODEL_NOT_ALLOWED"),
        ("gpt-image-2.6-sunburst", "image/gif", "key", "SOURCE_IMAGE_UNSUPPORTED_FORMAT"),
        ("gpt-image-2.6-sunburst", "image/png", "", "OPENAI_NOT_CONFIGURED"),
    ],
)
async def test_openai_rejects_unavailable_models_formats_and_credentials(
    monkeypatch, model, mime_type, api_key, error_code
):
    async def unexpected_client(*_args, **_kwargs):
        raise AssertionError("The provider must not be called for an invalid request")

    monkeypatch.setattr(openai_image, "get_http_client", unexpected_client)
    with pytest.raises(openai_image.OpenAIImageProviderError, match=error_code):
        await openai_image.edit_image_with_evidence(b"source", mime_type, model, api_key, "prompt")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("payload", "error_code"),
    [
        ({"data": []}, "MODEL_RETURNED_NO_IMAGE"),
        ({"data": [{"b64_json": "not-base64"}]}, "MODEL_RETURNED_INVALID_IMAGE"),
        (
            {"data": [{"b64_json": base64.b64encode(b"not-png").decode("ascii")}]},
            "MODEL_RETURNED_INVALID_IMAGE",
        ),
    ],
)
async def test_openai_rejects_malformed_image_outputs(monkeypatch, payload, error_code):
    async def fake_client(*_args, **_kwargs):
        return FakeClient(FakeResponse(payload=payload))

    monkeypatch.setattr(openai_image, "get_http_client", fake_client)
    with pytest.raises(openai_image.OpenAIImageProviderError, match=error_code):
        await openai_image.edit_image_with_evidence(
            b"source", "image/png", "gpt-image-2.6-sunburst", "key", "prompt"
        )


@pytest.mark.asyncio
async def test_shared_image_processor_records_openai_model_evidence(monkeypatch):
    async def fake_edit(data, mime_type, model, api_key, prompt):
        assert (data, mime_type, model, api_key, prompt) == (
            b"source",
            "image/png",
            "gpt-image-2.6-sunburst",
            "key",
            "prompt",
        )
        return ImageProviderResult(image=PNG, provider_model=model)

    monkeypatch.setattr(image_processing, "edit_openai_image_with_evidence", fake_edit)

    assert (
        await image_processing.generate_gemini_image(
            b"source", "image/png", "gpt-image-2.6-sunburst", "key", "prompt"
        )
        == PNG
    )
    evidence = image_processing.get_image_generation_evidence()
    assert evidence.provider == "openai"
    assert evidence.executed_model == "gpt-image-2.6-sunburst"
    assert evidence.provider_model == "gpt-image-2.6-sunburst"


def test_openai_failure_diagnostics_pass_the_operator_response_contract():
    error = image_processing.ImageEnhancementError(
        "OPENAI_REQUEST_REJECTED",
        {
            "stage": "provider_request",
            "provider": "openai",
            "provider_http_status": 400,
            "provider_request_id": "req_safe_123",
            "provider_error_code": "moderation_blocked",
        },
    )
    diagnostic = image_processing.build_image_failure_diagnostic(
        error, error_code=error.code, attempt=1, attempt_duration_ms=20
    )

    contract = ImageEnhancementAttemptDiagnosticOut.model_validate(diagnostic)

    assert contract.provider == "openai"
    assert contract.provider_request_id == "req_safe_123"
    assert contract.provider_error_code == "moderation_blocked"
