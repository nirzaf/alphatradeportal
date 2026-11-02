"""The disposable privacy runner never exposes its generated credentials."""

from __future__ import annotations

import subprocess
import traceback
from types import SimpleNamespace

import pytest
from scripts import recovery_promotion_privacy_rehearsal as rehearsal


def test_failed_command_does_not_include_connection_strings_or_credentials(monkeypatch):
    password = "synthetic-credential-sensitive-value"
    url = f"postgresql://synthetic:{password}@rehearsal-db/synthetic"
    monkeypatch.setattr(
        rehearsal.subprocess,
        "run",
        lambda *_args, **_kwargs: SimpleNamespace(
            returncode=1, stdout=f"stdout {url}", stderr=f"failure {password} {url}"
        ),
    )
    with pytest.raises(RuntimeError) as error:
        rehearsal.safe_command("docker", "run", "DATABASE_URL=" + url)
    rendered = "".join(traceback.format_exception(error.value))
    assert password not in rendered
    assert url not in rendered
    assert "output withheld" in rendered


def test_timed_out_command_does_not_include_arguments_or_output(monkeypatch):
    password = "synthetic-timeout-secret"
    url = f"postgresql+asyncpg://synthetic:{password}@rehearsal-db/synthetic"

    def timed_out(*args, **_kwargs):
        raise subprocess.TimeoutExpired(args[0], 1, output=url, stderr=password)

    monkeypatch.setattr(rehearsal.subprocess, "run", timed_out)
    with pytest.raises(RuntimeError) as error:
        rehearsal.safe_command("docker", "run", "DATABASE_URL=" + url)
    rendered = "".join(traceback.format_exception(error.value))
    assert password not in rendered
    assert url not in rendered
    assert "output withheld" in rendered


def test_success_summary_contains_only_allowlisted_numeric_counts():
    password = "synthetic-summary-secret"
    url = f"postgresql://synthetic:{password}@rehearsal-db/synthetic"
    counts = rehearsal.pytest_counts(f"{url}\n56 passed, 1 warning in 4.5s\n{password}")
    assert counts == {"passed": 56, "failed": 0, "skipped": 0, "warnings": 1}
    assert password not in str(counts)
    assert url not in str(counts)


def test_failure_summary_does_not_include_exception_details():
    password = "synthetic-summary-secret"
    url = f"postgresql://synthetic:{password}@rehearsal-db/synthetic"
    for error in (RuntimeError(url), rehearsal.RehearsalPhaseError(url)):
        summary = rehearsal.failure_summary(error)
        assert password not in summary
        assert url not in summary
    assert "unknown" in rehearsal.failure_summary(rehearsal.RehearsalPhaseError(url))
    assert "attribution-tests" in rehearsal.failure_summary(
        rehearsal.RehearsalPhaseError("attribution-tests")
    )
