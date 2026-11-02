"""Replacement plans retain the original operator-owned host unit backups."""

from __future__ import annotations

import hashlib
import json
import types
from pathlib import Path

import pytest

from tests.test_recovery_controlled_release import make_resume_fixture

ROOT = Path(__file__).resolve().parents[2]
OPERATOR = ROOT / "scripts/recovery-controlled-release.sh"
UNIT = "alphatrade-backup-health.service"
UNIT_BYTES = b"[Service]\nExecStart=/synthetic/recovery-test\n"


@pytest.fixture
def operator_module(monkeypatch):
    source = OPERATOR.read_text().split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
    module = types.ModuleType("operator_resume_backup_test")
    exec(compile(source, str(OPERATOR), "exec"), module.__dict__)

    def forbidden(*_args, **_kwargs):
        pytest.fail("unexpected external operation")

    monkeypatch.setattr(module, "run", forbidden)
    return module


def masked_resume_fixture(operator, tmp_path, monkeypatch):
    plan, result, stage, state, old_marker, rows = make_resume_fixture(
        operator, tmp_path, monkeypatch
    )
    prior_stage = operator.ROOT / ("prepared-" + "a" * 64)
    state["host_units"] = {
        UNIT: {"active": "active", "unit_file_state": "enabled", "type": "oneshot"}
    }
    state["unit_masks"] = {
        UNIT: {
            "kind": "local",
            "sha256": hashlib.sha256(UNIT_BYTES).hexdigest(),
            "mode": 0o644,
            "uid": 0,
            "gid": 0,
            "phase": "masked",
        }
    }
    state["introduced_masks"] = [UNIT]
    (prior_stage / "runtime-state.json").write_text(json.dumps(state))
    directory = prior_stage / "host-unit-definitions"
    directory.mkdir(mode=0o700)
    backup = directory / (UNIT + ".unit")
    backup.write_bytes(UNIT_BYTES)
    backup.chmod(0o600)
    return plan, result, stage, state, old_marker, rows, backup


def test_replacement_resume_carries_owned_unit_backup_and_original_state(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, state, old_marker, _rows, original = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )

    state_path = operator_module.prepare_activation_resume(plan, result, stage)

    assert json.loads(state_path.read_text()) == state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    assert original.read_bytes() == UNIT_BYTES
    copied = stage / "host-unit-definitions" / (UNIT + ".unit")
    assert copied.read_bytes() == UNIT_BYTES
    assert copied.stat().st_mode & 0o777 == 0o600
    assert operator_module.unit_backup(UNIT, state["unit_masks"][UNIT]) == UNIT_BYTES


@pytest.mark.parametrize(
    "damage", ["missing", "changed", "wrong_mode", "unsafe_name", "source_symlink"]
)
def test_replacement_resume_refuses_unverified_unit_backup_without_rebinding(
    operator_module, monkeypatch, tmp_path, damage
):
    plan, result, stage, state, old_marker, _rows, backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    if damage == "missing":
        backup.unlink()
    elif damage == "changed":
        backup.write_bytes(b"different synthetic unit")
    elif damage == "wrong_mode":
        backup.chmod(0o644)
    elif damage == "source_symlink":
        target = tmp_path / "synthetic-unit"
        target.write_bytes(UNIT_BYTES)
        backup.unlink()
        backup.symlink_to(target)

        def reject_symlink(path, directory=False):
            if path.is_symlink():
                raise ValueError("synthetic protected path is a symlink")
            return path

        monkeypatch.setattr(operator_module, "protected", reject_symlink)
    else:
        state["unit_masks"]["../foreign"] = state["unit_masks"].pop(UNIT)
        (backup.parent.parent / "runtime-state.json").write_text(json.dumps(state))

    with pytest.raises((ValueError, OSError)):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


def test_replacement_resume_reuses_an_identical_interrupted_copy(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, state, old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    directory = stage / "host-unit-definitions"
    directory.mkdir(mode=0o700)
    staged = directory / (UNIT + ".unit")
    staged.write_bytes(UNIT_BYTES)
    staged.chmod(0o600)

    state_path = operator_module.prepare_activation_resume(plan, result, stage)
    assert json.loads(state_path.read_text()) == state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    assert operator_module.prepare_activation_resume(plan, result, stage) == state_path
    assert operator_module.unit_backup(UNIT, state["unit_masks"][UNIT]) == UNIT_BYTES


def test_copied_backup_restores_the_synthetic_masked_host_unit(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, _state, _old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    operator_module.prepare_activation_resume(plan, result, stage)
    operator_module.SYSTEM_UNIT_DIR = tmp_path / "etc/systemd/system"
    operator_module.RUNTIME_UNIT_DIR = tmp_path / "run/systemd/system"
    operator_module.SYSTEM_UNIT_DIR.mkdir(parents=True)
    operator_module.RUNTIME_UNIT_DIR.mkdir(parents=True)
    local = operator_module.SYSTEM_UNIT_DIR / UNIT
    local.symlink_to("/dev/null")
    original_lstat = Path.lstat

    def root_lstat(path):
        info = list(original_lstat(path))
        info[4] = info[5] = 0
        return operator_module.os.stat_result(info)

    def command(*args):
        if "--property=LoadState" in args:
            return "loaded"
        if "--property=UnitFileState" in args:
            return "enabled"
        return ""

    monkeypatch.setattr(Path, "lstat", root_lstat)
    monkeypatch.setattr(operator_module.os, "fchown", lambda *_args: None)
    monkeypatch.setattr(operator_module, "run", command)
    operator_module.unmask_host_unit(UNIT)

    assert not local.is_symlink()
    assert local.read_bytes() == UNIT_BYTES
    assert local.stat().st_mode & 0o777 == 0o644
    assert operator_module.runtime_state()["unit_masks"][UNIT]["phase"] == "restored"


def test_same_attempt_with_missing_owned_backup_stops_before_fencing(
    operator_module, monkeypatch, tmp_path
):
    plan, result, _stage, _state, old_marker, _rows, backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    plan["approved_candidate_sha"] = "b" * 40
    result["plan_sha256"] = "a" * 64
    backup.unlink()
    original_stage = operator_module.ROOT / ("prepared-" + "a" * 64)

    with pytest.raises((ValueError, OSError)):
        operator_module.prepare_activation_resume(plan, result, original_stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker


def test_changed_staged_runtime_state_is_rejected_before_copying_unit_backup(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, state, old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    state["db"] = "different-synthetic-db"
    (stage / "runtime-state.json").write_text(json.dumps(state))

    with pytest.raises(ValueError, match="snapshot conflicts"):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "host-unit-definitions").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


def test_replacement_rejects_lost_host_metadata_even_if_container_snapshot_matches(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, state, old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    del state["unit_masks"]
    (stage / "runtime-state.json").write_text(json.dumps(state))

    with pytest.raises(ValueError, match="snapshot conflicts"):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "host-unit-definitions").exists()


def test_replacement_resume_does_not_overwrite_conflicting_staged_backup(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, _state, old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    directory = stage / "host-unit-definitions"
    directory.mkdir(mode=0o700)
    staged = directory / (UNIT + ".unit")
    staged.write_bytes(b"conflicting synthetic unit")
    staged.chmod(0o600)

    with pytest.raises(ValueError):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert staged.read_bytes() == b"conflicting synthetic unit"
    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()


@pytest.mark.parametrize("target_kind", ["file", "directory"])
def test_replacement_refuses_symlinked_backup_destination(
    operator_module, monkeypatch, tmp_path, target_kind
):
    plan, result, stage, _state, old_marker, _rows, _backup = masked_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    directory = stage / "host-unit-definitions"
    foreign = tmp_path / "synthetic-foreign"
    if target_kind == "directory":
        foreign.mkdir(mode=0o700)
        directory.symlink_to(foreign, target_is_directory=True)
    else:
        foreign.write_bytes(UNIT_BYTES)
        directory.mkdir(mode=0o700)
        (directory / (UNIT + ".unit")).symlink_to(foreign)

    def reject_symlink(path, directory=False):
        if path.is_symlink():
            raise ValueError("synthetic protected path is a symlink")
        return path

    monkeypatch.setattr(operator_module, "protected", reject_symlink)
    with pytest.raises(ValueError, match="symlink"):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
