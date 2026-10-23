from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

import pytest

DEPLOYMENT = Path(__file__).parents[2] / "infra/github-runners/deploy-commit"


def function(name: str) -> str:
    match = re.search(
        rf"^{name}\(\) \{{\n.*?^\}}",
        DEPLOYMENT.read_text(),
        re.MULTILINE | re.DOTALL,
    )
    assert match
    return match.group(0)


def run_loader(tmp_path: Path, *, owner: str = "0") -> subprocess.CompletedProcess:
    # Use real file modes, with ownership injected because developers are not root.
    harness = """
set -eu
stat() {
  if [ "$2" = '%u' ]; then printf '%s\\n' "$TEST_OWNER"; return; fi
  python3 -c 'import os,sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777)[2:])' "$3"
}
docker() { python3 -c 'import json,sys; print(json.dumps(sys.argv[1:]))' "$@"; }
"""
    harness += function("load_mirror_compose_configuration") + "\n" + function("compose")
    harness += """
app_dir="$TEST_ROOT/app"
load_mirror_compose_configuration "$TEST_ROOT/mirror"
compose config --quiet
"""
    return subprocess.run(
        ["bash", "-c", harness],
        env={**os.environ, "TEST_ROOT": str(tmp_path), "TEST_OWNER": owner},
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )


def configuration(tmp_path: Path) -> Path:
    root = tmp_path / "mirror"
    root.mkdir(mode=0o700)
    for name in ("compose.yml", "compose.env"):
        file = root / name
        file.write_text("# test fixture\n")
        file.chmod(0o600)
    return root


def test_no_mirror_configuration_preserves_default_deployment(tmp_path):
    result = run_loader(tmp_path)
    assert result.returncode == 0, result.stderr
    args = json.loads(result.stdout)
    assert args == [
        "compose",
        "--env-file",
        str(tmp_path / "app/.env"),
        "-p",
        "ckc",
        "-f",
        str(tmp_path / "app/docker-compose.yml"),
        "-f",
        str(tmp_path / "app/docker-compose.prod.yml"),
        "config",
        "--quiet",
    ]


def test_root_mirror_configuration_is_used_with_release_environment(tmp_path):
    root = configuration(tmp_path)
    (tmp_path / "app").mkdir()
    (tmp_path / "app/.release.env").touch()
    result = run_loader(tmp_path)
    assert result.returncode == 0, result.stderr
    args = json.loads(result.stdout)
    assert args[args.index(str(root / "compose.env")) - 1] == "--env-file"
    assert args[args.index(str(root / "compose.yml")) - 1] == "-f"
    assert args.index(str(root / "compose.yml")) > args.index(
        str(tmp_path / "app/docker-compose.prod.yml")
    )
    assert str(tmp_path / "app/.release.env") in args
    assert args[-2:] == ["config", "--quiet"]


@pytest.mark.parametrize(
    "unsafe", ["partial", "owner", "file_mode", "directory_mode", "symlink", "directory", "fifo"]
)
def test_unsafe_or_partial_mirror_configuration_blocks_deployment(tmp_path, unsafe):
    root = configuration(tmp_path)
    owner = "0"
    if unsafe == "partial":
        (root / "compose.env").unlink()
    elif unsafe == "owner":
        owner = "501"
    elif unsafe == "file_mode":
        (root / "compose.env").chmod(0o644)
    elif unsafe == "directory_mode":
        root.chmod(0o777)
    elif unsafe in ("directory", "fifo"):
        file = root / "compose.env"
        file.unlink()
        if unsafe == "directory":
            file.mkdir(mode=0o600)
        else:
            os.mkfifo(file, mode=0o600)
    else:
        file = root / "compose.yml"
        file.unlink()
        file.symlink_to(tmp_path / "missing")
    result = run_loader(tmp_path, owner=owner)
    assert result.returncode != 0
    assert result.stdout == ""
    assert "Neon mirror" in result.stderr
