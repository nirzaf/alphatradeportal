from __future__ import annotations

import importlib.util
import re
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "neon_mirror_source", Path(__file__).parents[2] / "scripts/neon-mirror-source.py"
)
assert spec and spec.loader
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


@pytest.mark.parametrize("value", ["admin;DROP DATABASE app", "x' OR true", "", "Role", "a" * 64])
def test_publisher_rejects_untrusted_identifiers(value):
    with pytest.raises(ValueError, match="invalid_identifier"):
        source.provision_sql(value, "atc_mirror", "A" * 64)


@pytest.mark.parametrize("password", ["short", "A" * 63 + "\n", "A" * 63 + "'", "A" * 63 + "\\"])
def test_only_generated_copy_safe_passwords_are_accepted(password):
    with pytest.raises(ValueError, match="invalid_publisher_password"):
        source.provision_sql("replicator", "atc_mirror", password)


def test_password_is_copy_data_and_not_executable_statement_text():
    secret = "A" * 64
    sql = source.provision_sql("replicator", "atc_mirror", secret)
    copy_data = re.search(r"COPY atc_mirror_bootstrap_secret FROM STDIN;\n(.*?)\n\\\.\n", sql)
    assert copy_data and copy_data.group(1) == secret
    assert secret not in sql[: copy_data.start()] + sql[copy_data.end() :]
    assert sql.index("SET LOCAL pg_stat_statements.track='top'") < copy_data.start()


def test_new_password_file_is_private_without_overwriting_existing_file(tmp_path):
    filename = tmp_path / "publisher-password"
    value = source.password_file(filename)
    assert re.fullmatch(r"[A-Za-z0-9_-]{64}", value)
    assert filename.stat().st_mode & 0o777 == 0o600
    assert filename.read_text() == value + "\n"
    original = filename.read_bytes()
    # Ordinary developers cannot reuse a non-root secret file for production.
    if filename.stat().st_uid != 0:
        with pytest.raises(ValueError, match="unsafe_publisher_password_file"):
            source.password_file(filename)
    assert filename.read_bytes() == original


def test_password_file_symlink_is_rejected_and_target_preserved(tmp_path):
    target = tmp_path / "existing"
    target.write_text("existing user configuration")
    filename = tmp_path / "publisher-password"
    filename.symlink_to(target)
    with pytest.raises(OSError):
        source.password_file(filename)
    assert target.read_text() == "existing user configuration"


def test_password_file_must_have_an_absolute_path():
    with pytest.raises(ValueError, match="absolute_password_path_required"):
        source.password_file(Path("relative"))
