#!/usr/bin/env python3
"""Disposable Docker verification of real-IP limits and persisted audit addresses.

Build backend/Dockerfile runtime as atc-proxy-verification-backend first.
Never connects to production; every created container/network is removed.
"""

import json
import os
import secrets
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "atc-proxy-" + secrets.token_hex(4)


def docker(*args):
    result = subprocess.run(["docker", *args], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"Docker operation failed: {args[0]}")
    return result.stdout.strip()


def main():
    containers = []
    networks = []
    with tempfile.TemporaryDirectory(prefix=PREFIX) as temporary:
        folder = Path(temporary)
        folder.chmod(0o755)
        probe = """from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from sqlalchemy import select
from app.platform.database.database import engine, async_session
from app.platform.observability.audit import AuditEvent, record_event
@asynccontextmanager
async def lifespan(app):
    async with engine.begin() as connection:
        await connection.run_sync(AuditEvent.__table__.create)
    yield
app = FastAPI(lifespan=lifespan)
@app.get('/api/auth/probe')
@app.get('/api/v1/probe')
async def probe(request: Request):
    async with async_session() as db:
        await record_event(db, event_type='proxy_verification', ip_address=request.client.host)
        await db.commit()
        address = (await db.execute(select(AuditEvent.ip_address).order_by(AuditEvent.id.desc()).limit(1))).scalar_one()
        return {'persistedAuditIp': address, 'forwarded': request.headers.get('x-forwarded-for')}
"""
        (folder / "probe.py").write_text(probe)
        source = (
            (ROOT / "nginx/nginx.conf")
            .read_text()
            .replace("auth-ingress:3000", "auth-ingress:8000")
            .split(
                "# ---------------------------------------------------------------------------"
            )[0]
        )
        (folder / "nginx.conf").write_text(
            "events {}\nhttp {\n"
            + source
            + "\nserver { listen 80; include /etc/nginx/snippets/api.conf; }\n}\n"
        )
        password = secrets.token_hex(24)
        try:
            edge = PREFIX + "-edge"
            proxy = PREFIX + "-proxy"
            docker("network", "create", edge)
            networks.append(edge)
            docker(
                "network", "create", "--internal", "--subnet", "172.31.254.0/29", proxy
            )
            networks.append(proxy)
            db = PREFIX + "-db"
            docker(
                "run",
                "-d",
                "--name",
                db,
                "--network",
                edge,
                "-e",
                "POSTGRES_PASSWORD=" + password,
                "postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71",
            )
            containers.append(db)
            for _ in range(60):
                result = subprocess.run(
                    ["docker", "exec", db, "pg_isready", "-U", "postgres"],
                    capture_output=True,
                )
                if result.returncode == 0:
                    break
                time.sleep(1)
            else:
                raise AssertionError("Disposable PostgreSQL did not become ready")
            backend = PREFIX + "-backend"
            docker(
                "create",
                "--name",
                backend,
                "--network",
                proxy,
                "--ip",
                "172.31.254.3",
                "--network-alias",
                "app-ingress",
                "--network-alias",
                "auth-ingress",
                "--network-alias",
                "rustfs",
                "-e",
                "DATABASE_URL=postgresql+asyncpg://postgres:"
                + password
                + "@"
                + db
                + "/postgres",
                "-e",
                "FORWARDED_ALLOW_IPS=172.31.254.2",
                "-v",
                str(folder) + ":/verification:ro",
                os.environ.get(
                    "PROXY_TEST_BACKEND_IMAGE", "atc-proxy-verification-backend"
                ),
                "fastapi",
                "run",
                "/verification/probe.py",
                "--host",
                "0.0.0.0",
                "--port",
                "8000",
            )
            containers.append(backend)
            docker("network", "connect", edge, backend)
            docker("start", backend)
            nginx = PREFIX + "-nginx"
            docker(
                "create",
                "--name",
                nginx,
                "--network",
                edge,
                "-p",
                "127.0.0.1::80",
                "-v",
                str(folder / "nginx.conf") + ":/etc/nginx/nginx.conf:ro",
                "-v",
                str(ROOT / "nginx/snippets") + ":/etc/nginx/snippets:ro",
                "-v",
                str(ROOT / "nginx/19-trusted-ingress.sh")
                + ":/docker-entrypoint.d/19-trusted-ingress.sh:ro",
                "nginx:1.31.10-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae",
            )
            containers.append(nginx)
            docker("network", "connect", "--ip", "172.31.254.2", proxy, nginx)
            docker("start", nginx)
            port = docker("port", nginx, "80/tcp").rsplit(":", 1)[1]

            def request(visitor, path="/api/v1/probe"):
                headers = {
                    "CF-Connecting-IP": visitor,
                    "X-Forwarded-For": "1.1.1.1",
                    "X-Real-IP": "2.2.2.2",
                }
                try:
                    with urllib.request.urlopen(
                        urllib.request.Request(
                            "http://127.0.0.1:" + port + path, headers=headers
                        ),
                        timeout=5,
                    ) as response:
                        return response.status, json.load(response)
                except urllib.error.HTTPError as error:
                    return error.code, None

            for _ in range(60):
                try:
                    status, payload = request("203.0.113.10")
                    if status == 200:
                        break
                except (OSError, ValueError):
                    pass
                time.sleep(1)
            else:
                raise AssertionError("Disposable proxy chain did not become ready")
            assert payload == {
                "persistedAuditIp": "203.0.113.10",
                "forwarded": "203.0.113.10",
            }, payload
            status, ipv6 = request("2001:db8::20")
            assert (
                status == 200
                and ipv6 is not None
                and ipv6["persistedAuditIp"] == "2001:db8::20"
            )
            status, invalid = request("not-an-ip")
            assert (
                status == 200
                and invalid is not None
                and invalid["persistedAuditIp"] != "not-an-ip"
            )
            statuses = [
                request("203.0.113.10", "/api/auth/probe")[0] for _ in range(16)
            ]
            assert 200 in statuses and 503 in statuses, statuses
            status, payload = request("203.0.113.20", "/api/auth/probe")
            assert (
                status == 200
                and payload is not None
                and payload["persistedAuditIp"] == "203.0.113.20"
            )

            # A different container cannot assert Cloudflare or forwarded IPs.
            attacker = PREFIX + "-attacker"
            docker(
                "run",
                "-d",
                "--name",
                attacker,
                "--network",
                proxy,
                "--ip",
                "172.31.254.5",
                "nginx:1.31.10-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae",
                "sleep",
                "120",
            )
            containers.append(attacker)

            def direct(host, port):
                raw = docker(
                    "exec",
                    attacker,
                    "wget",
                    "-qO-",
                    "--header=CF-Connecting-IP: 203.0.113.99",
                    "--header=X-Forwarded-For: 1.1.1.1",
                    "http://" + host + ":" + port + "/api/v1/probe",
                )
                return json.loads(raw)

            assert direct("172.31.254.2", "80")["persistedAuditIp"] == "172.31.254.5"
            assert direct("172.31.254.3", "8000")["persistedAuditIp"] == "172.31.254.5"
            print(
                json.dumps(
                    {
                        "status": "PASS",
                        "checks": [
                            "same visitor throttled",
                            "IPv6 visitor preserved",
                            "invalid visitor header rejected",
                            "second visitor isolated",
                            "forwarded spoof discarded",
                            "untrusted Nginx peer rejected",
                            "direct backend spoof rejected",
                            "actual audit rows persisted",
                        ],
                    }
                )
            )
        finally:
            for container in reversed(containers):
                subprocess.run(["docker", "rm", "-f", container], capture_output=True)
            for network in reversed(networks):
                subprocess.run(
                    ["docker", "network", "rm", network], capture_output=True
                )


if __name__ == "__main__":
    main()
