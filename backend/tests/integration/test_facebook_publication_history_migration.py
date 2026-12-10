"""Backfill historical Facebook publication receipts without losing outcomes."""

import importlib.util
from pathlib import Path

import pytest
from app.platform.database.database import engine

pytestmark = pytest.mark.integration

_PROBE_PATH = Path(__file__).parents[3] / "scripts/recovery-forward-probe-076-to-077.py"
_SPEC = importlib.util.spec_from_file_location("recovery_probe_077", _PROBE_PATH)
assert _SPEC is not None and _SPEC.loader is not None
_PROBE = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_PROBE)


@pytest.mark.asyncio
async def test_publication_history_migration_backfills_existing_receipts():
    report = await _PROBE.run_probe(engine)

    assert report["legacy_publication_count"] == 3
    assert report["initial_attempt_count"] == 3
    assert report["initial_backfill_exact"] is True
    assert report["attempt_count_after_reupgrade"] == 4
    assert report["retry_attempt_count_after_reupgrade"] == 1
    assert report["legacy_ids_sha256"] == report["migrated_legacy_ids_sha256"]
    assert report["legacy_rows_before_sha256"] == report["legacy_rows_after_sha256"]
    assert report["attempts_after_upgrade_sha256"] == report["attempts_after_downgrade_sha256"]
    assert report["attempts_after_downgrade_sha256"] == report["attempts_after_reupgrade_sha256"]
    for check in (
        "source_rows_preserved",
        "retry_attempt_preserved",
        "foreign_keys_valid",
        "constraints_valid",
        "indexes_valid",
        "reupgrade_idempotent",
    ):
        assert report[check] is True
