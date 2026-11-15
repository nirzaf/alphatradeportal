#!/usr/bin/env python3
"""Bounded production status, sanitized log lookup, and backend restart."""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
from typing import Iterator
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

APP_DIR = Path("/opt/ckc")
MIRROR_DIR = Path("/etc/ckc-neon-mirror")
DEPLOY_LOCK = Path("/run/lock/alphatrade-deploy.lock")
RECOVERY_MARKER = Path("/var/lib/ckc-recovery/activation-pending.json")
READY_URL = "http://127.0.0.1:8081/api/v1/health/ready"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
RESTART_TIMEOUT_SECONDS = 90


class OperatorError(RuntimeError):
    pass


def _require_root() -> None:
    if os.geteuid() != 0:
        raise OperatorError("run this production operator with sudo")


def _regular_file(path: Path, *, private: bool = False) -> bool:
    if path.is_symlink() or not path.is_file():
        return False
    metadata = path.stat()
    return (
        metadata.st_uid == os.geteuid()
        and stat.S_ISREG(metadata.st_mode)
        and (not private or stat.S_IMODE(metadata.st_mode) & 0o077 == 0)
    )


def compose_command() -> list[str]:
    directory = APP_DIR.stat() if not APP_DIR.is_symlink() else None
    if (
        directory is None
        or not stat.S_ISDIR(directory.st_mode)
        or directory.st_uid != os.geteuid()
        or stat.S_IMODE(directory.st_mode) & 0o022 != 0
    ):
        raise OperatorError("production release directory is unavailable")
    env_file = APP_DIR / ".env"
    if not _regular_file(env_file, private=True):
        raise OperatorError("production environment file is unsafe or unavailable")

    command = [
        "docker",
        "--context",
        "default",
        "compose",
        "--project-directory",
        str(APP_DIR),
    ]
    for name in (".env", ".release.env"):
        path = APP_DIR / name
        if name == ".release.env" and not path.exists() and not path.is_symlink():
            continue
        if not _regular_file(path, private=name == ".env"):
            raise OperatorError(f"production configuration {name} is unsafe")
        command.extend(["--env-file", str(path)])
    for name in ("docker-compose.yml", "docker-compose.prod.yml"):
        if not _regular_file(APP_DIR / name):
            raise OperatorError(
                f"production Compose file {name} is unsafe or unavailable"
            )

    mirror_compose = MIRROR_DIR / "compose.yml"
    mirror_env = MIRROR_DIR / "compose.env"
    mirror_dir_present = MIRROR_DIR.exists() or MIRROR_DIR.is_symlink()
    mirror_files_present = any(
        path.exists() or path.is_symlink() for path in (mirror_compose, mirror_env)
    )
    if mirror_dir_present or mirror_files_present:
        if (
            MIRROR_DIR.is_symlink()
            or not MIRROR_DIR.is_dir()
            or MIRROR_DIR.stat().st_uid != os.geteuid()
            or stat.S_IMODE(MIRROR_DIR.stat().st_mode) != 0o700
            or not _regular_file(mirror_compose, private=True)
            or not _regular_file(mirror_env, private=True)
            or stat.S_IMODE(mirror_compose.stat().st_mode) != 0o600
            or stat.S_IMODE(mirror_env.stat().st_mode) != 0o600
        ):
            raise OperatorError(
                "optional Neon Compose configuration is incomplete or unsafe"
            )
        command.extend(["--env-file", str(mirror_env)])

    command.extend(
        [
            "--project-name",
            "ckc",
            "--file",
            str(APP_DIR / "docker-compose.yml"),
            "--file",
            str(APP_DIR / "docker-compose.prod.yml"),
        ]
    )
    if mirror_files_present:
        command.extend(["--file", str(mirror_compose)])
    return command


def _compose_environment() -> dict[str, str]:
    environment = os.environ.copy()
    for key in tuple(environment):
        if key.startswith("COMPOSE_"):
            environment.pop(key, None)
    environment.pop("DOCKER_HOST", None)
    environment["DOCKER_CONTEXT"] = "default"
    return environment


def _deployed_sha() -> str:
    path = APP_DIR / ".deployed-commit"
    if not _regular_file(path):
        raise OperatorError("deployed release identity is unavailable")
    release = path.read_text(encoding="utf-8").strip().lower()
    if not SHA_RE.fullmatch(release):
        raise OperatorError("deployed release identity is invalid")
    return release


def _ready_release() -> str | None:
    try:
        request = Request(READY_URL, headers={"User-Agent": "alphatrade-prodctl/1"})
        with urlopen(request, timeout=5) as response:
            payload = json.loads(response.read(100_000))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None
    if not isinstance(payload, dict) or payload.get("status") != "ready":
        return None
    release = payload.get("release")
    return release.lower() if isinstance(release, str) else None


def _wait_for_ready(expected_release: str) -> bool:
    deadline = time.monotonic() + RESTART_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        if _ready_release() == expected_release:
            return True
        time.sleep(2)
    return False


@contextmanager
def _deployment_lock() -> Iterator[None]:
    flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_CLOEXEC", 0)
    flags |= getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(DEPLOY_LOCK, flags, 0o600)
    try:
        metadata = os.fstat(descriptor)
        if (
            not stat.S_ISREG(metadata.st_mode)
            or metadata.st_uid != os.geteuid()
            or stat.S_IMODE(metadata.st_mode) & 0o022 != 0
        ):
            raise OperatorError("deployment lock is unsafe")
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise OperatorError("deployment or recovery operation is active") from exc
        yield
    finally:
        os.close(descriptor)


def _require_recovery_clear() -> None:
    directory = RECOVERY_MARKER.parent
    if not directory.exists() and not directory.is_symlink():
        return
    metadata = directory.lstat()
    if (
        not stat.S_ISDIR(metadata.st_mode)
        or metadata.st_uid != os.geteuid()
        or stat.S_IMODE(metadata.st_mode) != 0o700
    ):
        raise OperatorError("recovery state directory is unsafe")
    if not RECOVERY_MARKER.exists() and not RECOVERY_MARKER.is_symlink():
        return
    if (
        not _regular_file(RECOVERY_MARKER, private=True)
        or stat.S_IMODE(RECOVERY_MARKER.stat().st_mode) != 0o600
    ):
        raise OperatorError("recovery activation marker is unsafe")
    raise OperatorError("recovery-controlled activation is pending")


def restart_backend(*, confirmed: bool) -> int:
    _require_root()
    if not confirmed:
        raise OperatorError("backend restart was not confirmed")
    try:
        with _deployment_lock():
            _require_recovery_clear()
            release = _deployed_sha()
            command = [*compose_command(), "restart", "app"]
            result = subprocess.run(
                command,
                cwd=APP_DIR,
                env=_compose_environment(),
                capture_output=True,
                text=True,
                timeout=120,
                check=False,
            )
            if result.returncode != 0:
                raise OperatorError("backend restart command failed")
            if not _wait_for_ready(release):
                raise OperatorError(
                    "backend readiness or release identity did not recover"
                )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise OperatorError(f"backend restart failed: {type(exc).__name__}") from exc
    print(f"backend ready; release={release}")
    return 0


def _diagnose(arguments: list[str]) -> int:
    command = [
        sys.executable,
        str(APP_DIR / "scripts" / "diagnose.py"),
        "--production",
        *arguments,
    ]
    result = subprocess.run(
        command,
        cwd=APP_DIR,
        env=_compose_environment(),
        check=False,
    )
    return result.returncode


def _confirmed_restart(*, assume_yes: bool) -> bool:
    if assume_yes:
        return True
    if not sys.stdin.isatty():
        raise OperatorError("interactive confirmation required; use --yes explicitly")
    print(
        "This restarts only the backend API container and briefly interrupts API requests."
    )
    return input("Type RESTART BACKEND to continue: ") == "RESTART BACKEND"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Safely inspect or restart the production AlphaTrade backend API"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser(
        "status", help="show release, readiness, Compose, and database status"
    )
    logs = commands.add_parser(
        "logs", help="show sanitized logs around a known request or record"
    )
    logs.add_argument("--correlation-id")
    logs.add_argument("--order-id")
    logs.add_argument("--job-id")
    logs.add_argument("--lines", type=int, default=2000)
    restart = commands.add_parser(
        "restart-backend",
        help="restart only the API container; never builds or migrates",
    )
    restart.add_argument(
        "--yes", action="store_true", help="confirm a non-interactive restart"
    )
    args = parser.parse_args(argv)
    if args.command == "logs":
        filters = [args.correlation_id, args.order_id, args.job_id]
        if sum(value is not None for value in filters) != 1:
            parser.error(
                "logs requires exactly one of --correlation-id, --order-id, or --job-id"
            )
        if not 50 <= args.lines <= 10_000:
            parser.error("--lines must be between 50 and 10000")
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if Path(__file__).resolve().parent.parent != APP_DIR:
        print("run this command from the deployed /opt/ckc release", file=sys.stderr)
        return 2
    try:
        _require_root()
        if args.command == "status":
            return _diagnose([])
        if args.command == "logs":
            filter_args = [
                name
                for option, value in (
                    ("--correlation-id", args.correlation_id),
                    ("--order-id", args.order_id),
                    ("--job-id", args.job_id),
                )
                if value is not None
                for name in (option, value)
            ]
            return _diagnose(["--lines", str(args.lines), *filter_args])
        confirmed = _confirmed_restart(assume_yes=args.yes)
        if not confirmed:
            print("restart cancelled")
            return 1
        return restart_backend(confirmed=True)
    except (OperatorError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
