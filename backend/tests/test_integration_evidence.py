from __future__ import annotations

import hashlib
import importlib.util
from pathlib import Path

import pytest


def load_verifier():
    path = Path(__file__).parents[2] / "scripts" / "verify-integration-evidence.py"
    spec = importlib.util.spec_from_file_location("verify_integration_evidence", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_evidence(directory: Path, junit: str = '<testsuites tests="3" failures="0" />') -> None:
    reports = {
        "backend-integration-junit.xml": junit,
        "backend-integration.xml": '<coverage lines-valid="10"><packages /></coverage>',
    }
    for filename, content in reports.items():
        (directory / filename).write_text(content, encoding="utf-8")
    sums = [
        f"{hashlib.sha256(content.encode()).hexdigest()}  {filename}"
        for filename, content in reports.items()
    ]
    (directory / "SHA256SUMS").write_text("\n".join(sums) + "\n", encoding="utf-8")
    (directory / "source-sha.txt").write_text("a" * 40 + "\n", encoding="utf-8")


def test_integration_evidence_accepts_complete_same_sha_reports(tmp_path):
    write_evidence(tmp_path)

    load_verifier().verify_evidence(tmp_path, "a" * 40)


def test_integration_evidence_rejects_wrong_sha_and_modified_report(tmp_path):
    write_evidence(tmp_path)
    verifier = load_verifier()
    with pytest.raises(ValueError, match="different source SHA"):
        verifier.verify_evidence(tmp_path, "b" * 40)

    (tmp_path / "backend-integration.xml").write_text("<coverage />", encoding="utf-8")
    with pytest.raises(ValueError, match="checksum mismatch"):
        verifier.verify_evidence(tmp_path, "a" * 40)


def test_integration_evidence_rejects_test_failures_and_empty_coverage(tmp_path):
    write_evidence(tmp_path, '<testsuites tests="3" failures="1" />')
    verifier = load_verifier()
    with pytest.raises(ValueError, match="has failures"):
        verifier.verify_evidence(tmp_path, "a" * 40)

    write_evidence(tmp_path, '<testsuites tests="3" skipped="3" />')
    with pytest.raises(ValueError, match="no passing tests"):
        verifier.verify_evidence(tmp_path, "a" * 40)

    write_evidence(tmp_path)
    (tmp_path / "backend-integration.xml").write_text(
        '<coverage lines-valid="0"><packages /></coverage>', encoding="utf-8"
    )
    sums = [
        f"{hashlib.sha256((tmp_path / filename).read_bytes()).hexdigest()}  {filename}"
        for filename in ("backend-integration.xml", "backend-integration-junit.xml")
    ]
    (tmp_path / "SHA256SUMS").write_text("\n".join(sums) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="missing measured lines"):
        verifier.verify_evidence(tmp_path, "a" * 40)
