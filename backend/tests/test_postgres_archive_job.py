"""Exercise backup upload/verification failures without production credentials."""

import hashlib
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

REPOSITORY = Path(__file__).resolve().parents[2]

FAKE_TOOL = r"""
import hashlib,json,os,pathlib,sys
name=pathlib.Path(sys.argv[0]).name
args=sys.argv[1:]
root=pathlib.Path(os.environ['FAKE_BACKUP_ROOT'])
if name=='docker':
    if 'pg_dump' in args:
        sys.stdout.buffer.write(b'custom-format-database-fixture')
    elif 'psql' in args:
        if os.environ.get('FAIL_MIGRATION_HEAD'):
            sys.exit(21)
        log=root/'migration-head-reads.txt'
        previous=log.read_text().splitlines() if log.exists() else []
        with log.open('a') as handle: handle.write('read\n')
        values=os.environ.get('FAKE_MIGRATION_HEAD_SEQUENCE',os.environ.get('FAKE_MIGRATION_HEAD','077_facebook_publication_history')).split(',')
        print(values[min(len(previous),len(values)-1)])
    else:
        sys.exit(20)
elif name=='age':
    pathlib.Path(args[args.index('-o')+1]).write_bytes(b'ciphertext:'+pathlib.Path(args[-1]).read_bytes())
elif name=='sha256sum':
    data=pathlib.Path(args[0]).read_bytes() if args else sys.stdin.buffer.read()
    print(hashlib.sha256(data).hexdigest()+'  '+(args[0] if args else '-'))
elif name=='rclone':
    log=root/'calls.jsonl'
    previous=log.read_text().splitlines() if log.exists() else []
    with log.open('a') as handle: handle.write(json.dumps(args)+'\n')
    with (root/'rclone-filter-env.jsonl').open('a') as handle:
        handle.write(json.dumps(os.environ.get('RCLONE_MAX_AGE'))+'\n')
    if args[0]=='copyto':
        upload=sum(json.loads(line)[0]=='copyto' for line in previous)+1
        if str(upload)==os.environ.get('FAIL_UPLOAD'): sys.exit(17)
        (root/'remote'/pathlib.Path(args[-1]).name).write_bytes(pathlib.Path(args[-2]).read_bytes())
    elif args[0]=='cat':
        data=(root/'remote'/pathlib.Path(args[-1]).name).read_bytes()
        sys.stdout.buffer.write(b'corrupt' if os.environ.get('CORRUPT_REMOTE') else data)
    elif args[0]=='copy' or args[0]=='check':
        pass
    elif args[0]=='size':
        print(json.dumps({'count':1,'bytes':10}))
    elif args[0]=='lsjson':
        if os.environ.get('FAIL_MANIFEST'): sys.exit(22)
        print(json.dumps([{'Path':'fixture.webp','Size':10}]))
    else: sys.exit(18)
elif name=='flock':
    pass
else: sys.exit(19)
"""


@pytest.fixture
def backup_job(tmp_path):
    tools = tmp_path / "bin"
    tools.mkdir()
    (tmp_path / "remote").mkdir()
    for name in ["docker", "age", "sha256sum", "rclone", "flock"]:
        executable = tools / name
        executable.write_text(f"#!{sys.executable}\n" + FAKE_TOOL)
        executable.chmod(0o755)
    status = tmp_path / "status"
    status.mkdir()
    report = status / "postgres-last-success.json"
    previous = json.dumps({"status": "success", "sha256": "previous-verified-archive"})
    report.write_text(previous)
    config = tmp_path / "backup.env"
    settings = {
        "AGE_RECIPIENT": "age1-test-public-recipient",
        "RCLONE_CONFIG": str(tmp_path / "rclone.conf"),
        "RCLONE_DB_DEST": "test:Database-Backups/hourly",
        "BACKUP_STATUS_DIR": str(status),
        "BACKUP_ARCHIVE_DIR": str(tmp_path / "archives"),
        "BACKUP_LOCK_FILE": str(tmp_path / "media-backup.lock"),
        "POSTGRES_BACKUP_LOCK_FILE": str(tmp_path / "postgres-backup.lock"),
    }
    config.write_text("\n".join(f"{key}={shlex.quote(value)}" for key, value in settings.items()))
    environment = {
        **os.environ,
        "PATH": str(tools) + os.pathsep + os.environ["PATH"],
        "FAKE_BACKUP_ROOT": str(tmp_path),
        "BACKUP_ENV_FILE": str(config),
    }

    for key in settings:
        environment.pop(key, None)

    def run(*, script="backup-postgres-archive.sh", script_args=(), **overrides):
        result = subprocess.run(
            ["bash", str(REPOSITORY / "scripts" / script), *script_args],
            env={**environment, **overrides},
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert not list((tmp_path / "archives").rglob("*.dump"))
        return result

    return run, tmp_path, report, previous


def test_archive_uploads_both_files_and_publishes_verified_success(backup_job):
    run, root, report, _ = backup_job
    result = run(RCLONE_MAX_AGE="48h")
    assert result.returncode == 0, result.stderr
    remote = list((root / "remote").glob("*.age"))
    assert len(remote) == 1
    checksum = hashlib.sha256(remote[0].read_bytes()).hexdigest()
    assert (remote[0].with_name(remote[0].name + ".sha256")).is_file()
    metadata = json.loads(report.read_text())
    assert metadata["sha256"] == checksum
    assert metadata["archiveAvailable"] is True
    assert metadata["migrationHead"] == "077_facebook_publication_history"
    assert len((root / "migration-head-reads.txt").read_text().splitlines()) == 2
    assert report.stat().st_mode & 0o777 == 0o600
    calls = [json.loads(line) for line in (root / "calls.jsonl").read_text().splitlines()]
    assert [call[0] for call in calls[:3]] == ["copyto", "copyto", "cat"]
    filter_environment = [
        json.loads(line) for line in (root / "rclone-filter-env.jsonl").read_text().splitlines()
    ]
    assert filter_environment == [None, None, None]


def test_archive_script_is_executable_for_systemd():
    script = REPOSITORY / "scripts" / "backup-postgres-archive.sh"
    assert script.stat().st_mode & 0o111


def test_archive_uses_a_dedicated_postgres_lock(backup_job):
    run, root, _, _ = backup_job
    result = run()
    assert result.returncode == 0, result.stderr
    assert (root / "postgres-backup.lock").exists()
    assert not (root / "media-backup.lock").exists()


@pytest.mark.parametrize("failed_upload", ["1", "2"])
def test_upload_failure_preserves_previous_success_and_removes_plaintext(backup_job, failed_upload):
    run, root, report, previous = backup_job
    result = run(FAIL_UPLOAD=failed_upload)
    assert result.returncode != 0
    assert report.read_text() == previous
    assert len(list((root / "archives").rglob("*.age"))) == 1


def test_corrupt_off_host_archive_cannot_publish_success(backup_job):
    run, _, report, previous = backup_job
    result = run(CORRUPT_REMOTE="1")
    assert result.returncode != 0
    assert "checksum mismatch" in result.stderr
    assert report.read_text() == previous


def test_migration_head_change_during_dump_cannot_publish_backup(backup_job):
    run, root, report, previous = backup_job
    result = run(
        FAKE_MIGRATION_HEAD_SEQUENCE=(
            "076_coordinated_pwa_updates,077_facebook_publication_history"
        )
    )
    assert result.returncode != 0
    assert "revision changed during archive" in result.stderr
    assert report.read_text() == previous
    assert not list((root / "remote").glob("*.age"))
    assert not list((root / "archives").rglob("*.dump"))


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"FAIL_MIGRATION_HEAD": "1"}, "Could not read the live PostgreSQL Alembic revision"),
        ({"FAKE_MIGRATION_HEAD": "unknown"}, "invalid or non-singular Alembic revision"),
    ],
)
def test_unverified_migration_head_cannot_publish_backup(backup_job, override, message):
    run, root, report, previous = backup_job
    result = run(**override)
    assert result.returncode != 0
    assert message in result.stderr
    assert report.read_text() == previous
    assert not list((root / "remote").glob("*.age"))
    assert not list((root / "archives").rglob("*.dump"))


def test_full_media_manifest_receives_plain_shell_configuration(backup_job):
    run, root, _, _ = backup_job
    config = root / "backup.env"
    with config.open("a") as handle:
        handle.write(
            "\n"
            + "\n".join(
                [
                    "RCLONE_SOURCE=rustfs:products",
                    "RCLONE_DEST=test:products",
                    "RCLONE_FEEDBACK_SOURCE=rustfs:feedback-private",
                    "RCLONE_FEEDBACK_DEST=test:feedback-private",
                    "RCLONE_CLAIMS_SOURCE=rustfs:claims-private",
                    "RCLONE_CLAIMS_DEST=test:claims-private",
                    f"BACKUP_LOG_DIR={shlex.quote(str(root / 'logs'))}",
                ]
            )
            + "\n"
        )
    result = run(
        script="backup-rustfs-to-sharepoint.sh",
        script_args=("full",),
        RCLONE_MAX_AGE="48h",
    )
    assert result.returncode == 0, result.stderr
    manifest = root / "status/rustfs-manifest.json"
    report = json.loads((root / "status/rustfs-last-success.json").read_text())
    assert report["manifestSha256"] == hashlib.sha256(manifest.read_bytes()).hexdigest()
    assert report["manifestObjectCount"] == 1
    calls = [json.loads(line) for line in (root / "calls.jsonl").read_text().splitlines()]
    assert sum(call[0] == "copy" for call in calls) == 3
    verified = run(
        script="verify-rustfs-backup.sh",
        script_args=("download",),
        RCLONE_MAX_AGE="48h",
    )
    assert verified.returncode == 0, verified.stderr
    calls = [json.loads(line) for line in (root / "calls.jsonl").read_text().splitlines()]
    checks = [call for call in calls if call[0] == "check"]
    assert len(checks) == 3
    assert all("--download" in call and "--size-only" not in call for call in checks)
    filter_environment = [
        json.loads(line) for line in (root / "rclone-filter-env.jsonl").read_text().splitlines()
    ]
    assert filter_environment == [None] * len(filter_environment)


def test_recent_media_backup_uses_configured_age_without_global_filter(backup_job):
    run, root, _, _ = backup_job
    config = root / "backup.env"
    with config.open("a") as handle:
        handle.write(
            "\n"
            + "\n".join(
                [
                    "RCLONE_SOURCE=rustfs:products",
                    "RCLONE_DEST=test:products",
                    "RCLONE_FEEDBACK_SOURCE=rustfs:feedback-private",
                    "RCLONE_FEEDBACK_DEST=test:feedback-private",
                    "RCLONE_CLAIMS_SOURCE=rustfs:claims-private",
                    "RCLONE_CLAIMS_DEST=test:claims-private",
                    f"BACKUP_LOG_DIR={shlex.quote(str(root / 'logs'))}",
                ]
            )
            + "\n"
        )
    result = run(
        script="backup-rustfs-to-sharepoint.sh",
        script_args=("recent",),
        RCLONE_MAX_AGE="12h",
    )
    assert result.returncode == 0, result.stderr
    manifest = root / "status/rustfs-manifest.json"
    report = json.loads((root / "status/rustfs-last-success.json").read_text())
    assert report["manifestSha256"] == hashlib.sha256(manifest.read_bytes()).hexdigest()
    assert report["manifestObjectCount"] == 1
    calls = [json.loads(line) for line in (root / "calls.jsonl").read_text().splitlines()]
    copies = [call for call in calls if call[0] == "copy"]
    assert len(copies) == 3
    assert all(call[call.index("--max-age") + 1] == "12h" for call in copies)
    filter_environment = [
        json.loads(line) for line in (root / "rclone-filter-env.jsonl").read_text().splitlines()
    ]
    assert filter_environment == [None] * len(filter_environment)


@pytest.mark.parametrize("mode", ["recent", "full"])
def test_media_backup_manifest_failure_preserves_previous_success(backup_job, mode):
    run, root, _, _ = backup_job
    config = root / "backup.env"
    with config.open("a") as handle:
        handle.write(
            "\n"
            + "\n".join(
                [
                    "RCLONE_SOURCE=rustfs:products",
                    "RCLONE_DEST=test:products",
                    "RCLONE_FEEDBACK_SOURCE=rustfs:feedback-private",
                    "RCLONE_FEEDBACK_DEST=test:feedback-private",
                    "RCLONE_CLAIMS_SOURCE=rustfs:claims-private",
                    "RCLONE_CLAIMS_DEST=test:claims-private",
                    f"BACKUP_LOG_DIR={shlex.quote(str(root / 'logs'))}",
                ]
            )
            + "\n"
        )
    status_path = root / "status/rustfs-last-success.json"
    previous = json.dumps(
        {
            "status": "success",
            "completedAt": "2026-10-31T12:00:00Z",
            "manifestSha256": "a" * 64,
        }
    )
    status_path.write_text(previous, encoding="utf-8")

    result = run(
        script="backup-rustfs-to-sharepoint.sh",
        script_args=(mode,),
        FAIL_MANIFEST="1",
    )

    assert result.returncode != 0
    assert status_path.read_text(encoding="utf-8") == previous
