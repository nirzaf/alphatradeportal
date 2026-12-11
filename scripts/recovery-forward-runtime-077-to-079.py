#!/usr/bin/env python3
"""WC-027 native worktree rehearsal. Creates its own socket-only PG18 cluster.

No endpoint, credentials, production plan or existing database accepted. Run
with the pinned backend Python, Node/Bun workspace dependencies and PostgreSQL
18 binaries on PATH. Results cannot be used by the root release operator.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

import asyncpg

import check_migration_safety as safety
import recovery_release_plan as policy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PROFILE = policy.plan_profile(6)
CHAIN = PROFILE["migration_chain"]
SOURCE_078 = "3a0a068e5995d4c8f8f66b9e1e0c4a8c104ff351"
spec = importlib.util.spec_from_file_location(
    "probe_079", HERE / "recovery-forward-probe-077-to-079.py"
)
if spec is None or spec.loader is None:
    raise RuntimeError("WC-027 preservation probe unavailable")
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)
require = probe.require


def env_for(folder):
    # In particular: no ambient database, PG service, cloud credentials,
    # Docker context, provider URL, flags, agent socket or .env from the repo.
    return {
        "PATH": os.environ["PATH"],
        "HOME": str(folder),
        "LC_ALL": "C",
        "LANG": "C",
        "TMPDIR": str(folder),
        "ENVIRONMENT": "test",
        "PYTHONDONTWRITEBYTECODE": "1",
        "WHATSAPP_ENABLED": "false",
        "WHATSAPP_LIVE_ENABLED": "false",
        "WHATSAPP_FLOWS_ENABLED": "false",
        "WHATSAPP_MARKETING_ENABLED": "false",
        "WHATSAPP_PILOT_RECIPIENTS": "",
        "NO_PROXY": "*",
        "BETTER_AUTH_SECRET": uuid4().hex + uuid4().hex,
        "SMS_PROVIDER": "disabled",
        "AUTH_BASE_URL": "http://localhost",
        "AUTH_JWT_ISSUER": "http://localhost",
        "BETTER_AUTH_TELEMETRY": "0",
        "DO_NOT_TRACK": "1",
    }


def command(cwd, env, *args, timeout=120):
    result = subprocess.run(
        args,
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=timeout,
    )
    if result.returncode:
        # Do not expose connection strings, SQL, auth material or fixture contents.
        raise RuntimeError(
            f"local {Path(args[0]).name} operation failed (exit {result.returncode})"
        )
    return result.stdout.decode().strip()


def source_fixture(folder, env, sha):
    archive = folder / (sha + ".tar")
    command(
        ROOT,
        env,
        "git",
        "archive",
        "--format=tar",
        f"--output={archive}",
        sha,
        "backend/app",
        "backend/alembic.ini",
    )
    source = folder / sha
    source.mkdir(mode=0o700)
    with tarfile.open(archive) as stream:
        require(
            all(m.isfile() or m.isdir() for m in stream.getmembers()),
            "unexpected source archive member",
        )
        stream.extractall(source, filter="data")
    return source


def current_source(folder):
    source = folder / "worktree"
    backend = source / "backend"
    backend.mkdir(mode=0o700, parents=True)
    shutil.copytree(
        ROOT / "backend/app",
        backend / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    shutil.copy2(ROOT / "backend/alembic.ini", backend)
    (source / "docs").mkdir()
    shutil.copy2(ROOT / "docs/openapi.json", source / "docs")
    auth = source / "auth-service"
    shutil.copytree(ROOT / "auth-service/src", auth / "src")
    for name in ("tsconfig.json", "package.json"):
        shutil.copy2(ROOT / "auth-service" / name, auth / name)
    # Use the installed pinned tools without copying secrets/dist/.env files.
    (auth / "node_modules").symlink_to(
        ROOT / "auth-service/node_modules", target_is_directory=True
    )
    h = hashlib.sha256()
    for path in sorted(source.rglob("*")):
        if path.is_file():
            h.update(
                path.relative_to(source).as_posix().encode()
                + b"\0"
                + hashlib.sha256(path.read_bytes()).digest()
            )
    return source, h.hexdigest()


AUTH_PROBE = """\
import { serve } from '@hono/node-server';
import { createAuthApp } from './dist/app.js';
import { config } from './dist/config.js';
import { auth, database, trackedMailSender, trackedSmsGateway } from './dist/auth.js';
const app = createAuthApp({auth, database, config, sendTemplateMail: trackedMailSender, smsGateway: trackedSmsGateway});
serve({fetch:app.fetch, hostname:'127.0.0.1', port:0}, info=>console.log('WC027_PORT='+info.port));
"""


@asynccontextmanager
async def auth_service(source, env):
    auth = source / "auth-service"
    command(auth, env, auth / "node_modules/.bin/tsc", "-p", "tsconfig.json")
    for script in (
        "dist/migrate-account-identity.js",
        None,
        "dist/migrate-account-identity.js",
        "dist/migrate-super-admin.js",
    ):
        if script:
            command(auth, env, "node", script)
        else:
            command(
                auth,
                env,
                auth / "node_modules/.bin/auth",
                "migrate",
                "--yes",
                "--config",
                "./dist/auth.js",
            )
    process = await asyncio.create_subprocess_exec(
        "node",
        "--input-type=module",
        "-e",
        AUTH_PROBE,
        cwd=auth,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    try:
        if process.stdout is None:
            raise RuntimeError("local auth probe has no startup pipe")
        async with asyncio.timeout(30):
            while True:
                line = await process.stdout.readline()
                require(bool(line), "local auth probe exited before startup")
                if match := re.fullmatch(rb"WC027_PORT=(\d+)\s*", line):
                    port = int(match[1])
                    break
        require(0 < port < 65536, "invalid local auth port")
        yield f"http://127.0.0.1:{port}"
    finally:
        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), 10)
            except TimeoutError:
                process.kill()
                await process.wait()


API_PROBE = """\
import asyncio, sys
import httpx
from app.main import app
from app.modules.administration.facebook_publishing_models import FacebookPublicationAttempt
from app.modules.orders.models import Order
from app.platform.database.database import async_session, engine
from sqlalchemy import select
async def main():
    async with async_session() as db:
        order = (await db.scalars(select(Order))).one()
        attempt = (await db.scalars(select(FacebookPublicationAttempt))).one()
        if order.id != 927 or order.status != 'submitted' or attempt.status != 'unknown':
            raise ValueError('historical ORM receipt read failed')
        if sys.argv[1] != '077':
            from app.modules.whatsapp.models import WhatsAppCheckoutIntent, WhatsAppOutbox
            intent = (await db.scalars(select(WhatsAppCheckoutIntent))).one()
            job = (await db.scalars(select(WhatsAppOutbox).where(WhatsAppOutbox.delivery_key=='synthetic'))).one()
            if intent.order_id != order.id or job.status != 'unknown' or job.send_attempt_id is None:
                raise ValueError('historical channel receipt read failed')
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url="http://localhost") as client:
        response = await client.get('/api/v1/health/ready')
        if response.status_code != 200 or response.json()['checks'] != {'auth_service':'ok','database':'ok'}:
            raise ValueError('backend/auth dependencies unavailable')
        if (await client.post('/api/v1/webhooks/whatsapp',json={})).status_code != 404:
            raise ValueError('WhatsApp ingress not closed')
    if sys.argv[1] != '077':
        from app.modules.whatsapp.dispatch import dispatch_service_replies
        from app.modules.whatsapp.worker import process_whatsapp_batch
        from app.platform.settings.config import settings
        if any((settings.whatsapp_enabled,settings.whatsapp_live_enabled,settings.whatsapp_marketing_enabled,
                settings.whatsapp_flows_enabled,settings.whatsapp_pilot_recipients.get_secret_value())):
            raise ValueError('channel not disabled')
        if (await process_whatsapp_batch(), await dispatch_service_replies()) != (0,0):
            raise ValueError('disabled worker processed work')
    await engine.dispose()
asyncio.run(main())
"""


async def run(folder):
    env = env_for(folder)

    def cmd(*args, **kwargs):
        return command(folder, env, *args, **kwargs)

    require(
        os.geteuid() != 0 and not sys.flags.optimize,
        "non-root, unoptimized Python required",
    )
    pg_version = cmd("pg_ctl", "--version")
    require(
        re.search(r"\) 18\.", pg_version),
        "PostgreSQL 18 tools required",
    )
    source, worktree_hash = current_source(folder)
    old = source_fixture(folder, env, PROFILE["pre_change_sha"])
    legacy = source_fixture(folder, env, SOURCE_078)
    gate = safety.check_automatic_release(source, old)
    require(
        gate.head == CHAIN[-1]
        and {(i.code, Path(i.path).stem) for i in gate.issues}
        == {("high_risk_automatic_release", revision) for revision in CHAIN[1:]},
        "unexpected automatic migration policy",
    )
    for prior in (old, legacy):
        fallback = safety.check_database_revision(source, CHAIN[-1], prior)
        issues = fallback.get("errors")
        require(
            fallback["status"] == "blocked"
            and isinstance(issues, list)
            and {i["code"] for i in issues} == {"rollback_incompatible_migration"},
            "unexpected older writer compatibility",
        )
    graph_output = command(
        source / "backend",
        env,
        sys.executable,
        "-c",
        policy.MIGRATION_GRAPH_PROBE,
        "alembic.ini",
        CHAIN[0],
    )
    policy.validate_migration_image_graph(
        {"version": 6, "pre_schema": CHAIN[0], "target_schema": CHAIN[-1]}, graph_output
    )

    pg = folder / "pg"
    who = "wc027_rehearsal"
    # A unique 0700 parent and socket, not a random name on a shared server.
    # Use a short socket path even on macOS with a deeply nested TMPDIR.
    socket_dir = folder / "sock"
    socket_dir.mkdir(mode=0o700)
    cmd(
        "initdb",
        "-D",
        str(pg),
        "-U",
        who,
        "--auth-local=trust",
        "--auth-host=reject",
        "--no-locale",
        "--encoding=UTF8",
    )
    cmd(
        "pg_ctl",
        "-D",
        str(pg),
        "-l",
        str(folder / "postgres.log"),
        "-o",
        f"-c listen_addresses='' -k {socket_dir}",
        "-w",
        "start",
    )
    try:
        env.update(PGHOST=str(socket_dir), PGPORT="5432", PGUSER=who)
        cmd("createdb", "wc027")
        cmd("createdb", "wc027_verify")
        url = f"postgresql+asyncpg://{who}@/wc027?host={socket_dir}&port=5432"
        env.update(DATABASE_URL=url, AUTH_DATABASE_URL=url.replace("+asyncpg", ""))

        def migrate(target, src=source):
            command(
                src / "backend",
                env,
                sys.executable,
                "-m",
                "alembic",
                "-c",
                "alembic.ini",
                "upgrade",
                target,
            )

        def api(src, version):
            command(src / "backend", env, sys.executable, "-c", API_PROBE, version)

        async def open_db(name="wc027"):
            return await asyncpg.connect(
                host=str(socket_dir), port=5432, user=who, database=name
            )

        async def boundary(db, revision):
            rows = await db.fetch("SELECT version_num FROM alembic_version")
            require(
                [r[0] for r in rows] == [revision], "wrong measured Alembic boundary"
            )

        migrate(CHAIN[0], old)
        db = await open_db()
        try:
            await boundary(db, CHAIN[0])
            await probe.seed_077(db)
            at_077 = await probe.snapshot(db, probe.PRE_TABLES)
            media = folder / "media"
            media.mkdir(mode=0o700)
            (media / probe.MEDIA_FILENAME).write_bytes(probe.MEDIA)
            await probe.media_reference(db, media)
            async with auth_service(source, env) as auth_url:
                env["AUTH_SERVICE_URL"] = auth_url
                api(old, "077")
                archive = folder / "checkpoint.pgdump"
                cmd("pg_dump", "-Fc", "-f", str(archive), "wc027")
                media_copy = folder / "backup-media"
                shutil.copytree(media, media_copy)
                cmd(
                    "pg_restore",
                    "--exit-on-error",
                    "--single-transaction",
                    "--no-owner",
                    "--dbname=wc027_verify",
                    str(archive),
                )
                verify = await open_db("wc027_verify")
                try:
                    await boundary(verify, CHAIN[0])
                    require(
                        await probe.snapshot(verify, probe.PRE_TABLES) == at_077,
                        "isolated restored checkpoint differs",
                    )
                    await probe.media_reference(verify, media_copy)
                finally:
                    await verify.close()
                # An unavailable DDL writer before advancement must not leave
                # partial tables/version changes. The old source is still usable.
                await db.execute(
                    "ALTER DATABASE wc027 SET default_transaction_read_only=on"
                )
                try:
                    migrate(CHAIN[1])
                except RuntimeError:
                    await boundary(db, CHAIN[0])
                    require(
                        await db.fetchval("SELECT to_regclass('whatsapp_outbox')")
                        is None,
                        "partial WA schema",
                    )
                    api(old, "077")
                else:
                    raise ValueError(
                        "unexpected migration despite read-only database default"
                    )
                await db.execute(
                    "ALTER DATABASE wc027 RESET default_transaction_read_only"
                )
                migrate(CHAIN[1])
                await boundary(db, CHAIN[1])
                await probe.seed_078(db)
                at_078 = await probe.snapshot(db, probe.WA_TABLES)
                require(
                    await probe.snapshot(db, probe.PRE_TABLES) == at_077,
                    "077 rows changed at 078",
                )
                migrate(CHAIN[2])
                await boundary(db, CHAIN[2])
                await probe.check_structure(db)
                # Diagnostic reader only: DB-enforced read-only sessions, never
                # an older writer or a post-schema fallback approval.
                await db.execute(
                    "ALTER DATABASE wc027 SET default_transaction_read_only=on"
                )
                require(
                    await db.fetchval(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='alphatrade-backend'"
                    )
                    == 0,
                    "stale backend process retained a database session",
                )
                # Bind without listening: an unreachable *loopback-only* auth
                # dependency produces a real 503, not a fabricated observation.
                with socket.socket() as unavailable:
                    unavailable.bind(("127.0.0.1", 0))
                    failed_env = {
                        **env,
                        "AUTH_SERVICE_URL": f"http://127.0.0.1:{unavailable.getsockname()[1]}",
                    }
                    command(
                        source / "backend",
                        failed_env,
                        sys.executable,
                        "-c",
                        "import asyncio,httpx\nfrom app.main import app\nasync def check():\n"
                        " async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://localhost') as c:\n"
                        "  r=await c.get('/api/v1/health/ready')\n"
                        "  if r.status_code!=503 or r.json()['detail']['checks']['auth_service']!='unavailable': raise ValueError('expected unready dependency')\nasyncio.run(check())",
                    )
                await boundary(db, CHAIN[2])
                for src, version in (
                    (old, "077"),
                    (legacy, "078"),
                    (source, "079"),
                    (source, "079"),
                ):
                    api(src, version)
                    require(
                        await probe.snapshot(db, probe.PRE_TABLES) == at_077
                        and await probe.snapshot(db, probe.WA_TABLES, advanced=True)
                        == at_078,
                        "receipt counts or contents changed during read-only process restart",
                    )
        finally:
            await db.close()
        return {
            "status": "passed_local_worktree_probes_only",
            "profile": 6,
            "postgres_version": pg_version,
            "migration_chain": list(CHAIN),
            "reviewed_077_source_fixture": PROFILE["pre_change_sha"],
            "disabled_078_source_fixture": SOURCE_078,
            "worktree_backend_auth_input_sha256": worktree_hash,
            "checkpoint_scope": "synthetic_native_pg_dump_restored_to_separate_database_and_local_media_copy",
            "database_archive_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "preserved_077": at_077,
            "preserved_078": at_078,
            "runtime_scope": "read_only_backend_asgi_auth_http_ready_disabled_batch_and_dispatch_process_restarts",
            "failure_scope": "pre_schema_readonly_migration_rejected_old_api_ready;post_schema_auth_dependency_503_then_ready",
            "activation_authorized": False,
            "fallback_qualified": False,
            "host_resume_qualified": False,
        }
    finally:
        cmd("pg_ctl", "-D", str(pg), "-m", "immediate", "-w", "stop")


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    with tempfile.TemporaryDirectory(prefix="wc027-", dir="/tmp") as tmp:
        try:
            result = asyncio.run(run(Path(tmp)))
        except Exception as exc:
            # Keep DB-originated details (values, SQL), environment and URLs out of output.
            detail = (
                str(exc)
                if type(exc) in (ValueError, RuntimeError, policy.PlanError)
                else type(exc).__name__
            )
            print(f"Local rehearsal failed: {detail}", file=sys.stderr)
            return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
