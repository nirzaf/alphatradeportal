#!/usr/bin/env python3
"""Create, verify, extract, and restore an offline Grafana data-volume archive."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import stat
import tarfile
from pathlib import Path, PurePosixPath
from typing import NoReturn
from urllib.parse import quote


def fail(message: str) -> NoReturn:
    raise SystemExit(message)


def database_check(root: Path) -> int:
    database = root / "grafana.db"
    if not database.is_file() or database.is_symlink() or database.stat().st_size == 0:
        fail("Grafana volume does not contain a non-empty root grafana.db")

    uri = f"file:{quote(str(database.resolve()), safe='/')}?mode=ro"
    try:
        with sqlite3.connect(uri, uri=True, timeout=10) as connection:
            result = connection.execute("PRAGMA integrity_check").fetchall()
            page_size = connection.execute("PRAGMA page_size").fetchone()[0]
            page_count = connection.execute("PRAGMA page_count").fetchone()[0]
    except sqlite3.Error as error:
        fail(f"Grafana SQLite integrity check failed: {error}")
    if result != [("ok",)]:
        fail("Grafana SQLite integrity check did not return ok")
    return max(database.stat().st_size, page_size * page_count)


def available_bytes(path: Path) -> int:
    try:
        stats = os.statvfs(path)
    except OSError as error:
        fail(f"Could not inspect Grafana recovery free space: {error}")
    return stats.f_bavail * stats.f_frsize


def preflight_space(source: Path, archive_directory: Path) -> None:
    if not archive_directory.is_dir():
        fail("Grafana archive directory is not mounted")
    database_bytes = database_check(source)
    # Grafana v12 rewrites the annotation table. Using the whole SQLite file
    # as an upper bound reserves 3x for that rewrite plus a full archive copy.
    required_volume_bytes = database_bytes * 4
    required_archive_bytes = database_bytes
    volume_free_bytes = available_bytes(source)
    archive_free_bytes = available_bytes(archive_directory)
    if volume_free_bytes < required_volume_bytes:
        fail(
            "Grafana data volume lacks the conservative pre-upgrade free-space "
            f"reserve: need {required_volume_bytes} bytes, have {volume_free_bytes}"
        )
    if archive_free_bytes < required_archive_bytes:
        fail(
            "Grafana archive filesystem lacks space for an uncompressed-size "
            f"snapshot: need {required_archive_bytes} bytes, have {archive_free_bytes}"
        )
    print(
        json.dumps(
            {
                "status": "space_preflight_passed",
                "database_bytes": database_bytes,
                "volume_free_bytes": volume_free_bytes,
                "archive_free_bytes": archive_free_bytes,
                "required_volume_bytes": required_volume_bytes,
                "required_archive_bytes": required_archive_bytes,
            },
            sort_keys=True,
        )
    )


def validate_member(member: tarfile.TarInfo) -> None:
    if "\x00" in member.name:
        fail("Grafana archive contains a NUL path")
    path = PurePosixPath(member.name)
    if path.is_absolute() or ".." in path.parts:
        fail("Grafana archive contains an unsafe path")
    if not (member.isdir() or member.isfile() or member.issym() or member.islnk()):
        fail("Grafana archive contains an unsupported file type")
    if member.issym() or member.islnk():
        link = PurePosixPath(member.linkname)
        if link.is_absolute() or ".." in link.parts:
            fail("Grafana archive contains an unsafe link")


def archive_members(archive: tarfile.TarFile) -> list[tarfile.TarInfo]:
    members = archive.getmembers()
    if not members:
        fail("Grafana archive is empty")
    for member in members:
        validate_member(member)
    return members


def database_member(members: list[tarfile.TarInfo]) -> bool:
    return any(
        PurePosixPath(member.name) == PurePosixPath("grafana.db") for member in members
    )


def checksum_path(archive_path: Path) -> Path:
    return Path(f"{archive_path}.sha256")


def calculate_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_archive(
    archive_path: Path, require_database: bool = True
) -> list[tarfile.TarInfo]:
    if (
        archive_path.is_symlink()
        or not archive_path.is_file()
        or archive_path.stat().st_size == 0
    ):
        fail("Grafana archive is missing, empty, or a symlink")
    sidecar = checksum_path(archive_path)
    if sidecar.is_symlink() or not sidecar.is_file():
        fail("Grafana archive SHA-256 sidecar is missing")
    fields = sidecar.read_text(encoding="ascii").strip().split()
    if len(fields) != 2 or fields[1] != archive_path.name:
        fail("Grafana archive SHA-256 sidecar has an invalid format")
    expected = fields[0]
    if len(expected) != 64 or any(
        character not in "0123456789abcdef" for character in expected
    ):
        fail("Grafana archive SHA-256 sidecar has an invalid digest")
    if calculate_sha256(archive_path) != expected:
        fail("Grafana archive SHA-256 does not match its sidecar")
    try:
        with tarfile.open(archive_path, "r:gz") as archive:
            members = archive_members(archive)
    except (OSError, tarfile.TarError) as error:
        fail(f"Grafana archive cannot be read: {error}")
    if require_database and not database_member(members):
        fail("Grafana archive does not contain root grafana.db")
    return members


def write_checksum(archive_path: Path) -> str:
    digest = calculate_sha256(archive_path)
    sidecar = checksum_path(archive_path)
    temporary = Path(f"{sidecar}.tmp")
    temporary.write_text(f"{digest}  {archive_path.name}\n", encoding="ascii")
    temporary.chmod(0o600)
    os.replace(temporary, sidecar)
    return digest


def create_archive(
    source: Path, archive_path: Path, allow_missing_database: bool
) -> None:
    if not source.is_dir():
        fail("Grafana source volume is not mounted")
    if (
        archive_path.exists()
        or archive_path.is_symlink()
        or checksum_path(archive_path).exists()
    ):
        fail("Grafana archive path already exists")
    if not allow_missing_database:
        database_check(source)

    temporary = Path(f"{archive_path}.tmp")
    if temporary.exists() or temporary.is_symlink():
        fail("Grafana temporary archive path already exists")
    try:
        with tarfile.open(
            temporary, "w:gz", compresslevel=6, format=tarfile.PAX_FORMAT
        ) as archive:
            archive.add(source, arcname=".", recursive=False)
            for entry in sorted(source.iterdir(), key=lambda item: item.name):
                archive.add(entry, arcname=entry.name, recursive=True)
        temporary.chmod(0o600)
        os.replace(temporary, archive_path)
        with tarfile.open(archive_path, "r:gz") as archive:
            members = archive_members(archive)
        if not allow_missing_database and not database_member(members):
            fail("Created Grafana archive is missing root grafana.db")
        digest = write_checksum(archive_path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        archive_path.unlink(missing_ok=True)
        checksum_path(archive_path).unlink(missing_ok=True)
        raise

    print(
        json.dumps(
            {
                "status": "archive_created",
                "archive": archive_path.name,
                "sha256": digest,
                "bytes": archive_path.stat().st_size,
            },
            sort_keys=True,
        )
    )


def extract_archive(archive_path: Path, target: Path) -> None:
    members = verify_archive(archive_path)
    if not target.is_dir() or any(target.iterdir()):
        fail("Grafana restore staging volume must be empty")
    try:
        with tarfile.open(archive_path, "r:gz") as archive:
            archive.extractall(path=target, members=members, filter="data")
        for member in members:
            relative = PurePosixPath(member.name)
            destination = target.joinpath(*relative.parts) if relative.parts else target
            if destination.exists() or destination.is_symlink():
                os.chown(destination, member.uid, member.gid, follow_symlinks=False)
        database_check(target)
    except (OSError, tarfile.TarError) as error:
        fail(f"Grafana archive restore staging failed: {error}")
    print(
        json.dumps(
            {"status": "restore_staged", "archive": archive_path.name}, sort_keys=True
        )
    )


def remove_tree_contents(root: Path) -> None:
    for entry in os.scandir(root):
        if entry.is_dir(follow_symlinks=False) and not entry.is_symlink():
            shutil.rmtree(entry.path)
        else:
            os.unlink(entry.path)


def copy_volume(source: Path, target: Path) -> None:
    if not source.is_dir() or not target.is_dir():
        fail("Grafana source or target volume is not mounted")
    database_check(source)

    remove_tree_contents(target)
    for entry in source.iterdir():
        destination = target / entry.name
        if entry.is_symlink():
            destination.symlink_to(os.readlink(entry))
        elif entry.is_dir():
            shutil.copytree(
                entry, destination, symlinks=True, copy_function=shutil.copy2
            )
        elif entry.is_file():
            shutil.copy2(entry, destination, follow_symlinks=False)
        else:
            fail("Grafana source volume contains an unsupported file type")

    for root_string, directories, files in os.walk(
        source, topdown=True, followlinks=False
    ):
        source_root = Path(root_string)
        target_root = target / source_root.relative_to(source)
        source_stat = source_root.stat(follow_symlinks=False)
        os.chown(
            target_root, source_stat.st_uid, source_stat.st_gid, follow_symlinks=False
        )
        os.chmod(target_root, stat.S_IMODE(source_stat.st_mode), follow_symlinks=False)
        for name in [*directories, *files]:
            source_entry = source_root / name
            target_entry = target_root / name
            entry_stat = source_entry.lstat()
            os.chown(
                target_entry,
                entry_stat.st_uid,
                entry_stat.st_gid,
                follow_symlinks=False,
            )

    target_stat = source.stat(follow_symlinks=False)
    os.chown(target, target_stat.st_uid, target_stat.st_gid, follow_symlinks=False)
    os.chmod(target, stat.S_IMODE(target_stat.st_mode), follow_symlinks=False)
    database_check(target)
    print(json.dumps({"status": "volume_restored"}, sort_keys=True))


def main() -> None:
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)

    create_parser = subparsers.add_parser("create")
    create_parser.add_argument("source", type=Path)
    create_parser.add_argument("archive", type=Path)
    create_parser.add_argument("--allow-missing-database", action="store_true")

    verify_parser = subparsers.add_parser("verify")
    verify_parser.add_argument("archive", type=Path)

    extract_parser = subparsers.add_parser("extract")
    extract_parser.add_argument("archive", type=Path)
    extract_parser.add_argument("target", type=Path)

    replace_parser = subparsers.add_parser("replace")
    replace_parser.add_argument("source", type=Path)
    replace_parser.add_argument("target", type=Path)

    preflight_parser = subparsers.add_parser("preflight")
    preflight_parser.add_argument("source", type=Path)
    preflight_parser.add_argument("archive_directory", type=Path)

    args = parser.parse_args()
    if args.command == "create":
        create_archive(args.source, args.archive, args.allow_missing_database)
    elif args.command == "verify":
        members = verify_archive(args.archive)
        print(
            json.dumps(
                {
                    "status": "archive_verified",
                    "archive": args.archive.name,
                    "members": len(members),
                },
                sort_keys=True,
            )
        )
    elif args.command == "extract":
        extract_archive(args.archive, args.target)
    elif args.command == "replace":
        copy_volume(args.source, args.target)
    elif args.command == "preflight":
        preflight_space(args.source, args.archive_directory)


if __name__ == "__main__":
    main()
