from datetime import datetime, timezone

from app.platform.queueing import (
    bind_source_content_hash,
    build_image_execution_spec,
    retry_delay_seconds,
    record_job_failure,
    record_job_terminal,
    source_content_hash_matches,
    valid_execution_spec,
)
import pytest


def _spec(source_hash: str | None = None) -> dict:
    return build_image_execution_spec(
        model="mai-image-2-5-flash",
        provider="azure-mai",
        prompt="Create a clean square product image.",
        prompt_version="product-v1",
        source_url="https://cdn.example/source.jpg",
        source_sha256=source_hash,
        input_max_dimension=1024,
        output_size=1024,
        quality=88,
        batch_enabled=False,
        generation=1,
    )


def test_url_identity_and_fetched_content_hash_are_distinct_contract_fields():
    spec = _spec()
    fetched_hash = "a" * 64

    assert valid_execution_spec(spec)
    assert spec["sourceUrlSha256"] != fetched_hash
    assert source_content_hash_matches(spec, fetched_hash)

    bound = bind_source_content_hash(spec, fetched_hash)
    assert bound is not None
    assert bound["sourceSha256"] == fetched_hash
    assert valid_execution_spec(bound)


def test_bound_source_hash_rejects_changed_bytes_and_malformed_digests():
    spec = _spec("a" * 64)

    assert not source_content_hash_matches(spec, "b" * 64)
    assert bind_source_content_hash(spec, "b" * 64) is None
    assert bind_source_content_hash(spec, "not-a-digest") is None
    assert not valid_execution_spec({**spec, "sourceSha256": "not-a-digest"})


@pytest.mark.parametrize(
    "mutator",
    [
        lambda spec: {**spec, "schemaVersion": 1},
        lambda spec: {**spec, "unexpected": True},
        lambda spec: {**spec, "model": ""},
        lambda spec: {**spec, "provider": 42},
        lambda spec: {**spec, "prompt": ""},
        lambda spec: {**spec, "promptVersion": ""},
        lambda spec: {**spec, "sourceUrl": ""},
        lambda spec: {**spec, "sourceUrlSha256": "g" * 64},
        lambda spec: {**spec, "inputMaxDimension": 0},
        lambda spec: {**spec, "outputSize": 0},
        lambda spec: {**spec, "quality": 0},
    ],
)
def test_execution_spec_rejects_malformed_or_out_of_range_contracts(mutator):
    assert not valid_execution_spec(mutator(_spec()))


def test_retry_delay_can_disable_jitter_and_stays_bounded():
    assert retry_delay_seconds(0, base_seconds=10, max_seconds=20, jitter_ratio=0) == 10
    assert retry_delay_seconds(99, base_seconds=10, max_seconds=20, jitter_ratio=0) == 20


def test_job_failure_history_preserves_first_last_and_dead_letter_times():
    first = datetime(2026, 8, 29, 10, tzinfo=timezone.utc)
    second = datetime(2026, 8, 29, 11, tzinfo=timezone.utc)
    job = type("Job", (), {})()

    record_job_failure(job, first, terminal=False)
    record_job_failure(job, second, terminal=True)

    assert job.first_failed_at == first
    assert job.last_failed_at == second
    assert job.terminal_at == second
    assert job.dead_lettered_at == second


def test_job_terminal_history_can_record_supersession_without_dead_lettering():
    completed = datetime(2026, 8, 29, 12, tzinfo=timezone.utc)
    job = type("Job", (), {})()

    record_job_terminal(job, completed)

    assert job.terminal_at == completed
    assert not hasattr(job, "dead_lettered_at")
