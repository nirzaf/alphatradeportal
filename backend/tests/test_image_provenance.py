from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.platform.storage.image_provenance import (
    ImageGenerationEvidence,
    MODEL_VERIFICATION_MISMATCH,
    MODEL_VERIFICATION_UNVERIFIED,
    MODEL_VERIFICATION_VERIFIED,
    ModelProvenanceError,
    apply_model_provenance,
    provider_id_for_model,
    provider_model_matches,
    safe_provider_model,
    verification_methods_for_job,
)


def test_provider_model_values_are_bounded_and_provider_identity_is_registry_backed():
    assert safe_provider_model(" mai-image-2-5-flash ") == "mai-image-2-5-flash"
    assert safe_provider_model(None) is None
    assert safe_provider_model("   ") is None
    assert safe_provider_model("model with spaces") is None
    assert safe_provider_model("x" * 121) is None
    assert provider_id_for_model("mai-image-2-5-flash") == "azure-mai"
    assert provider_id_for_model("unknown-model") is None


@pytest.mark.parametrize(
    ("observed", "expected"),
    [
        ("gemini-3.1-flash-lite-image", True),
        ("models/gemini-3.1-flash-lite-image", True),
        ("gemini-3.1-flash-lite-image-001", True),
        ("gemini-3.1-flash-image", False),
        (None, True),
    ],
)
def test_provider_model_matching_accepts_exact_and_versioned_echoes(observed, expected):
    assert provider_model_matches("gemini-3.1-flash-lite-image", observed) is expected


def test_missing_provider_evidence_is_persisted_as_unverified():
    job = SimpleNamespace()
    verified = apply_model_provenance(
        job,
        requested_model="gemini-3.1-flash-lite-image",
        evidence=None,
        verified_at=datetime.now(timezone.utc),
    )

    assert verified is False
    assert job.model == "gemini-3.1-flash-lite-image"
    assert job.provider == "google-gemini"
    assert job.executed_model is None
    assert job.provider_model is None
    assert job.model_verification_status == MODEL_VERIFICATION_UNVERIFIED
    assert verification_methods_for_job(job) == []


def test_matching_provider_evidence_is_verified_with_explainable_methods():
    job = SimpleNamespace()
    verified_at = datetime.now(timezone.utc)
    verified = apply_model_provenance(
        job,
        requested_model="mai-image-2-5-flash",
        evidence=ImageGenerationEvidence(
            provider="azure-mai",
            executed_model="mai-image-2-5-flash",
            provider_model="mai-image-2-5-flash",
        ),
        verified_at=verified_at,
    )

    assert verified is True
    assert job.provider == "azure-mai"
    assert job.executed_model == "mai-image-2-5-flash"
    assert job.provider_model == "mai-image-2-5-flash"
    assert job.model_verification_status == MODEL_VERIFICATION_VERIFIED
    assert job.model_verified_at == verified_at
    assert verification_methods_for_job(job) == [
        "queue_model",
        "provider_request",
        "provider_response",
    ]


def test_contradictory_provider_evidence_is_marked_mismatch_before_output_can_attach():
    job = SimpleNamespace()
    with pytest.raises(ModelProvenanceError, match="IMAGE_MODEL_PROVENANCE_MISMATCH"):
        apply_model_provenance(
            job,
            requested_model="mai-image-2-5-flash",
            evidence=ImageGenerationEvidence(
                provider="azure-mai",
                executed_model="mai-image-2-5-flash",
                provider_model="gemini-3.1-flash-image",
            ),
            verified_at=datetime.now(timezone.utc),
        )

    assert job.model_verification_status == MODEL_VERIFICATION_MISMATCH
    assert job.model_verified_at is None
    assert verification_methods_for_job(job) == []


def test_provider_identity_mismatch_is_not_accepted_even_when_model_echo_matches():
    job = SimpleNamespace()
    with pytest.raises(ModelProvenanceError, match="IMAGE_MODEL_PROVENANCE_MISMATCH"):
        apply_model_provenance(
            job,
            requested_model="mai-image-2-5-flash",
            evidence=ImageGenerationEvidence(
                provider="google-gemini",
                executed_model="mai-image-2-5-flash",
                provider_model="mai-image-2-5-flash",
            ),
            verified_at=datetime.now(timezone.utc),
        )

    assert job.model_verification_status == MODEL_VERIFICATION_MISMATCH


def test_unsafe_provider_model_echo_is_a_mismatch():
    job = SimpleNamespace()
    with pytest.raises(ModelProvenanceError, match="IMAGE_MODEL_PROVENANCE_MISMATCH"):
        apply_model_provenance(
            job,
            requested_model="gemini-3.1-flash-lite-image",
            evidence=ImageGenerationEvidence(
                provider="google-gemini",
                executed_model="gemini-3.1-flash-lite-image",
                provider_model="gemini-3.1-flash-lite-image\nsecret",
            ),
            verified_at=datetime.now(timezone.utc),
        )

    assert job.model_verification_status == MODEL_VERIFICATION_MISMATCH
