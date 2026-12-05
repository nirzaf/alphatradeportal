"""Extensible registry of image enhancement providers and model capabilities."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable


@dataclass(frozen=True)
class ImageModelDefinition:
    id: str
    label: str


@dataclass(frozen=True)
class ImageProviderDefinition:
    id: str
    label: str
    models: tuple[ImageModelDefinition, ...]
    supports_batch: bool = False
    request_interval_seconds: int = 0


_providers: dict[str, ImageProviderDefinition] = {}


def register_image_provider(provider: ImageProviderDefinition) -> None:
    """Register one provider; provider/model identifiers must be globally unique."""
    if not provider.id or provider.id in _providers:
        raise ValueError(f"Duplicate image provider '{provider.id}'")
    existing_models = {model.id for item in _providers.values() for model in item.models}
    if any(not model.id or model.id in existing_models for model in provider.models):
        raise ValueError(f"Duplicate image model in provider '{provider.id}'")
    _providers[provider.id] = provider


def image_provider_for_model(model_id: str) -> ImageProviderDefinition:
    for provider in _providers.values():
        if any(model.id == model_id for model in provider.models):
            return provider
    raise ValueError(f"Unsupported image enhancement model '{model_id}'")


def image_provider_catalog(*, configured: Callable[[str], bool]) -> list[dict[str, object]]:
    return [
        {
            "id": provider.id,
            "label": provider.label,
            "configured": configured(provider.id),
            "supportsBatch": provider.supports_batch,
            "requestIntervalSeconds": provider.request_interval_seconds,
            "models": [{"id": model.id, "label": model.label} for model in provider.models],
        }
        for provider in _providers.values()
    ]


def supports_batch_image(model_id: str) -> bool:
    return image_provider_for_model(model_id).supports_batch


def requires_committed_rate_limit(model_id: str) -> bool:
    return image_provider_for_model(model_id).request_interval_seconds > 0


register_image_provider(
    ImageProviderDefinition(
        id="google-gemini",
        label="Google Gemini",
        models=(
            ImageModelDefinition("gemini-3.1-flash-lite-image", "Gemini 3.1 Flash Lite Image"),
            ImageModelDefinition("gemini-3.1-flash-image", "Gemini 3.1 Flash Image"),
            ImageModelDefinition("gemini-3.1-flash-lite-preview", "Gemini 3.1 Flash Lite Preview"),
        ),
        supports_batch=True,
    )
)
register_image_provider(
    ImageProviderDefinition(
        id="azure-mai",
        label="Microsoft MAI",
        models=(
            ImageModelDefinition("mai-image-2-5-flash", "MAI Image 2.5 Flash"),
            ImageModelDefinition("mai-image-2-6-flash", "MAI Image 2.6 Flash (Preview)"),
            ImageModelDefinition("mai-image-2-7", "MAI Image 2.7 (Preview)"),
        ),
        request_interval_seconds=60,
    )
)
register_image_provider(
    ImageProviderDefinition(
        id="openai",
        label="OpenAI",
        models=(
            ImageModelDefinition("gpt-image-2.6-sunburst", "GPT Image 2.6 Sunburst"),
            ImageModelDefinition("gpt-image-2.6-flare", "GPT Image 2.6 Flare"),
        ),
    )
)


__all__ = [
    "ImageModelDefinition",
    "ImageProviderDefinition",
    "image_provider_catalog",
    "image_provider_for_model",
    "register_image_provider",
    "requires_committed_rate_limit",
    "supports_batch_image",
]
