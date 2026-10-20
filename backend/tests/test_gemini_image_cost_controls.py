import base64
import io

import pytest
from app.platform.storage import gemini_image
from app.platform.storage.gemini_image import GeminiImageProviderError
from PIL import Image


class InlineData:
    data = b"generated-image"


class Part:
    inline_data = InlineData()


class Content:
    parts = [Part()]


class Candidate:
    content = Content()


class Response:
    candidates = [Candidate()]


class ResponseWithModel(Response):
    model_version = "gemini-3.1-flash-lite-image-001"


@pytest.mark.asyncio
async def test_standard_generation_explicitly_requests_minimum_supported_output(monkeypatch):
    captured = {}

    class Models:
        def generate_content(self, **kwargs):
            captured.update(kwargs)
            return Response()

    client = type("Client", (), {"models": Models()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    generated = await gemini_image.generate_image(
        b"image",
        "image/png",
        "gemini-3.1-flash-lite-image",
        "key",
        "prompt",
    )

    assert generated == b"generated-image"
    assert captured["config"].image_config.image_size == "1K"
    assert captured["config"].image_config.aspect_ratio == "1:1"


@pytest.mark.asyncio
async def test_generation_returns_bounded_provider_model_evidence(monkeypatch):
    class Models:
        def generate_content(self, **_kwargs):
            return ResponseWithModel()

    client = type("Client", (), {"models": Models()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    result = await gemini_image.generate_image_with_evidence(
        b"image", "image/png", "gemini-3.1-flash-lite-image", "key", "prompt"
    )

    assert result.image == b"generated-image"
    assert result.provider_model == "gemini-3.1-flash-lite-image-001"


@pytest.mark.asyncio
async def test_batch_submission_uses_one_inline_image_request_and_safe_name(monkeypatch):
    captured = {}

    class Batches:
        def create(self, **kwargs):
            captured.update(kwargs)
            return type("Batch", (), {"name": "batches/123"})()

    client = type("Client", (), {"batches": Batches()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    name = await gemini_image.submit_batch_image(
        b"image",
        "image/webp",
        "gemini-3.1-flash-lite-image",
        "key",
        "prompt",
        display_name="alphatrade-test",
    )

    assert name == "batches/123"
    assert len(captured["src"]) == 1
    assert captured["src"][0].config.image_config.image_size == "1K"
    assert captured["config"].display_name == "alphatrade-test"


@pytest.mark.asyncio
async def test_batch_poll_distinguishes_pending_success_and_terminal_failure(monkeypatch):
    state = type("State", (), {"name": "JOB_STATE_RUNNING"})()
    batch = type("Batch", (), {"state": state, "dest": None})()

    class Batches:
        def get(self, **_kwargs):
            return batch

    client = type("Client", (), {"batches": Batches()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    pending = await gemini_image.poll_batch_image("batches/123", "key")
    assert pending.pending is True
    assert pending.state == "JOB_STATE_RUNNING"

    batch.state = type("State", (), {"name": "JOB_STATE_SUCCEEDED"})()
    inline = type("Inline", (), {"response": Response(), "error": None})()
    batch.dest = type("Destination", (), {"inlined_responses": [inline]})()
    complete = await gemini_image.poll_batch_image("batches/123", "key")
    assert complete.image == b"generated-image"
    assert complete.provider_model is None

    batch.state = type("State", (), {"name": "JOB_STATE_FAILED"})()
    with pytest.raises(GeminiImageProviderError, match="GEMINI_BATCH_FAILED"):
        await gemini_image.poll_batch_image("batches/123", "key")


def test_model_input_is_bounded_to_1024_and_compressed_for_inline_batch():
    source = io.BytesIO()
    Image.new("RGB", (3000, 1800), "white").save(source, format="PNG")

    prepared, mime_type = gemini_image.prepare_model_input(source.getvalue(), 1024)

    assert mime_type == "image/webp"
    assert len(prepared) < len(source.getvalue())
    with Image.open(io.BytesIO(prepared)) as image:
        assert max(image.size) == 1024


@pytest.mark.parametrize(
    ("status_code", "expected"),
    [
        (401, "GEMINI_AUTH_FAILED"),
        (403, "GEMINI_AUTH_FAILED"),
        (429, "GEMINI_RATE_LIMITED"),
        (503, "GEMINI_PROVIDER_UNAVAILABLE"),
        (400, "GEMINI_REQUEST_REJECTED"),
    ],
)
def test_provider_errors_are_reduced_to_safe_codes(status_code, expected):
    error = RuntimeError("provider payload must not escape")
    error.status_code = status_code
    assert gemini_image._provider_error_code(error) == expected


def test_extract_image_accepts_base64_and_rejects_invalid_or_missing_images():
    encoded = base64.b64encode(b"encoded-image").decode("ascii")
    inline = type("Inline", (), {"data": encoded})()
    part = type("Part", (), {"inline_data": inline})()
    content = type("Content", (), {"parts": [part]})()
    response = type(
        "Response", (), {"candidates": [type("Candidate", (), {"content": content})()]}
    )()
    assert gemini_image._extract_image(response) == b"encoded-image"

    inline.data = "not-valid-base64"
    with pytest.raises(GeminiImageProviderError, match="MODEL_RETURNED_INVALID_IMAGE"):
        gemini_image._extract_image(response)
    with pytest.raises(GeminiImageProviderError, match="MODEL_RETURNED_NO_IMAGE"):
        gemini_image._extract_image(type("Empty", (), {"candidates": []})())


def test_prepare_model_input_rejects_invalid_source():
    with pytest.raises(GeminiImageProviderError, match="SOURCE_IMAGE_INVALID"):
        gemini_image.prepare_model_input(b"not-an-image", 1024)


@pytest.mark.asyncio
async def test_provider_transport_failures_are_classified(monkeypatch):
    class Models:
        def generate_content(self, **_kwargs):
            error = RuntimeError("secret provider response")
            error.status_code = 429
            error.status = "RESOURCE_EXHAUSTED"
            raise error

    client = type("Client", (), {"models": Models()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    with pytest.raises(GeminiImageProviderError, match="GEMINI_RATE_LIMITED") as caught:
        await gemini_image.generate_image_with_evidence(
            b"image", "image/png", "model", "key", "prompt"
        )
    assert caught.value.diagnostics["provider_http_status"] == 429
    assert caught.value.diagnostics["provider_error_code"] == "RESOURCE_EXHAUSTED"
    assert "secret provider response" not in repr(caught.value.diagnostics)


@pytest.mark.asyncio
async def test_batch_rejects_invalid_references_and_malformed_success(monkeypatch):
    with pytest.raises(GeminiImageProviderError, match="GEMINI_BATCH_REFERENCE_INVALID"):
        await gemini_image.poll_batch_image("invalid", "key")

    batch = type(
        "Batch",
        (),
        {
            "state": type("State", (), {"value": "JOB_STATE_UNSPECIFIED"})(),
            "dest": None,
        },
    )()

    class Batches:
        def get(self, **_kwargs):
            return batch

    client = type("Client", (), {"batches": Batches()})()
    monkeypatch.setattr(gemini_image.genai, "Client", lambda **_kwargs: client)

    async def direct_thread(function, **kwargs):
        return function(**kwargs)

    monkeypatch.setattr(gemini_image.asyncio, "to_thread", direct_thread)
    with pytest.raises(GeminiImageProviderError, match="GEMINI_PROVIDER_UNAVAILABLE"):
        await gemini_image.poll_batch_image("batches/123", "key")

    batch.state = type("State", (), {"name": "JOB_STATE_SUCCEEDED"})()
    batch.dest = type("Destination", (), {"inlined_responses": []})()
    with pytest.raises(GeminiImageProviderError, match="GEMINI_BATCH_FAILED"):
        await gemini_image.poll_batch_image("batches/123", "key")
