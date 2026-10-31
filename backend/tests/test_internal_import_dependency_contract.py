"""T041: exact local workbook dependencies and fail-closed XML protection."""

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from app.modules.catalog import import_parser
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
PINNED = {"openpyxl": "3.1.5", "defusedxml": "0.7.1", "et-xmlfile": "2.0.0"}


def test_import_parser_security_dependencies_are_pinned():
    manifest = (ROOT / "requirements.in").read_text()
    for name, version in PINNED.items():
        assert re.search(rf"(?m)^{re.escape(name)}=={re.escape(version)}$", manifest)
        for lock in ("requirements.txt", "requirements-test.txt"):
            text = (ROOT / lock).read_text()
            match = re.search(
                rf"(?m)^{re.escape(name)}=={re.escape(version)} \\\n((?:    --hash=sha256:[0-9a-f]{{64}}(?: \\)?\n)+)",
                text,
            )
            assert match and len(re.findall(r"--hash=sha256:[0-9a-f]{64}", match.group(1))) >= 2
    assert import_parser.require_workbook_parser().__name__ == "openpyxl"


def test_parser_import_fails_closed_without_xml_guard(monkeypatch):
    actual = import_parser.import_module

    def missing(name):
        if name == "defusedxml":
            raise ModuleNotFoundError("synthetic missing protection")
        return actual(name)

    monkeypatch.setattr(import_parser, "import_module", missing)
    with pytest.raises(HTTPException) as error:
        import_parser.require_workbook_parser()
    assert error.value.status_code == 503 and error.value.detail == {
        "code": "IMPORT_PARSER_UNAVAILABLE"
    }


def test_parser_fails_closed_if_xml_protection_is_disabled():
    script = """from app.modules.catalog.import_parser import require_workbook_parser
from fastapi import HTTPException
try:
    require_workbook_parser()
except HTTPException as exc:
    assert exc.status_code == 503 and exc.detail['code'] == 'IMPORT_PARSER_UNAVAILABLE'
else:
    raise SystemExit('unsafe parser accepted')
"""
    completed = subprocess.run(
        [sys.executable, "-c", script],
        env=os.environ | {"OPENPYXL_DEFUSEDXML": "False", "PYTHONPATH": str(ROOT)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr
