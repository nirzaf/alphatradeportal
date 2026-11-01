"""Disposable-container probe; imports application only from the tested image."""

import asyncio
import hashlib
import json
import os
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import asyncpg
import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from jwt.algorithms import OKPAlgorithm

PRE = "058_explicit_fulfillment"
REVISIONS = (
    "059_staff_access_policy",
    "060_sales_reporting_targets",
    "061_internal_capabilities",
    "062_order_activity",
    "063_inventory_ledger",
    "064_inventory_workflows",
    "065_physical_returns",
    "066_customer_pricing",
    "067_catalog_change_plans",
    "068_internal_tasks",
)
TARGET = "068_internal_tasks"
EXPECTED_TARGET_SCHEMA = os.environ.get("EXPECTED_TARGET_SCHEMA", TARGET)
EXPECTED_REGISTRY_VERSION = int(os.environ.get("EXPECTED_REGISTRY_VERSION", "3"))


def run_migration(revision):
    subprocess.run(
        [
            sys.executable,
            "-m",
            "alembic",
            "-c",
            "/code/alembic.ini",
            "upgrade",
            revision,
        ],
        check=True,
        timeout=180,
    )


def sha(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()


async def snapshot(db, columns=None):
    if columns is None:
        rows = await db.fetch(
            "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name<>'alembic_version' AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname='public') ORDER BY table_name,ordinal_position"
        )
        columns = {}
        for row in rows:
            columns.setdefault(row["table_name"], []).append(row["column_name"])
    data = {}
    for table, names in columns.items():
        quoted = ",".join('"' + name.replace('"', '""') + '"' for name in names)
        query = (
            "SELECT row_to_json(t)::text FROM (SELECT "
            + quoted
            + ' FROM "'
            + table.replace('"', '""')
            + '") t'
        )
        data[table] = sorted(
            (json.loads(row[0]) for row in await db.fetch(query)),
            key=lambda row: json.dumps(row, sort_keys=True),
        )
    return columns, data


async def main():
    mode = sys.argv[1]
    if mode == "migrate058":
        run_migration(PRE)
        return
    db = await asyncpg.connect(
        os.environ["DATABASE_URL"].replace("postgresql+asyncpg:", "postgresql:")
    )
    try:
        if mode == "candidate":
            assert await db.fetchval("SELECT version_num FROM alembic_version") == PRE
            buyer = await db.fetchval(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES('Rehearsal buyer','Synthetic buyer','buyer@example.com','rehearsal-buyer','buyer','active') RETURNING id"
            )
            await db.execute(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES('Rehearsal admin','Synthetic admin','admin@example.com','rehearsal-admin','admin','active')"
            )
            await db.execute(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES('rehearsal-admin','Synthetic admin','admin@example.com',true)"
            )
            await db.execute(
                """INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"mfaVerifiedAt") VALUES('rehearsal-live','rehearsal-admin','synthetic-live-cookie',NOW()+INTERVAL '1 day',NOW(),NOW()),('rehearsal-revoked','rehearsal-admin','synthetic-revoked-cookie',NOW()+INTERVAL '1 day',NOW(),NOW())"""
            )
            await db.execute("DELETE FROM auth_sessions WHERE id='rehearsal-revoked'")
            asset = await db.fetchval(
                "INSERT INTO media_assets(object_key,filename,public_url,mime_type,size_bytes,status,enhancement_status) VALUES('rehearsal/invoice.pdf','invoice.pdf','/synthetic-invoice','application/pdf',16,'active','not_started') RETURNING id"
            )
            await db.execute(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency,invoice_asset_id,invoice_generated_at,invoice_version) VALUES('REHEARSAL-KEEP',$1,987.65,'approved',0,'LKR',$2,NOW(),7)",
                buyer,
                asset,
            )
            await db.execute(
                "INSERT INTO sms_outbox(recipient,message,purpose,status) VALUES('synthetic-no-delivery','Synthetic queued message','rehearsal','pending')"
            )
            await db.execute(
                "INSERT INTO email_outbox(template,recipient,data,status) VALUES('rehearsal','synthetic@example.com','{}'::json,'pending')"
            )
            await db.execute(
                "INSERT INTO product_categories(name,sort_order,active) VALUES('GENERAL HOUSEHOLDS',7,true) ON CONFLICT DO NOTHING"
            )
            product = await db.fetchval(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active) VALUES('REHEARSAL-SKU','Synthetic rehearsal product','GENERAL HOUSEHOLDS','Synthetic fixture for isolated runtime checks','case',197.53,10,0,1,1,true) RETURNING id"
            )
            await db.execute(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,fulfilled_quantity,fulfilled_quantity_explicit) SELECT id,$1,5,197.53,987.65,0,false FROM orders WHERE order_number='REHEARSAL-KEEP'",
                product,
            )
            await db.execute(
                "UPDATE orders SET item_count=1 WHERE order_number='REHEARSAL-KEEP'"
            )
            columns058, before058 = await snapshot(db)
            run_migration(REVISIONS[0])
            _, after059 = await snapshot(db, columns058)
            assert before058 == after059, "Existing 058 rows changed during 059"
            # Assign a real restrictive policy, plus nondefault security state,
            # before 060. Keep the live session newer than the cutoff.
            role = await db.fetchval(
                "INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES('rehearsal_restricted','Rehearsal restricted','rehearsal restricted','admin') RETURNING id"
            )
            await db.execute(
                "UPDATE portal_users SET access_role_id=$1,access_version=9,sessions_valid_after=NOW()-INTERVAL '1 day' WHERE auth_user_id='rehearsal-admin'",
                role,
            )
            columns059, before059 = await snapshot(db)
            preservation = {
                "058_before_sha256": sha(before058),
                "058_after059_sha256": sha(after059),
                "059_before_sha256": sha(before059),
                "revisions": {},
                "tables": len(columns059),
                "pending_sms": await db.fetchval(
                    "SELECT count(*) FROM sms_outbox WHERE status='pending'"
                ),
                "invoice_version": await db.fetchval(
                    "SELECT invoice_version FROM orders WHERE order_number='REHEARSAL-KEEP'"
                ),
                "access_version": await db.fetchval(
                    "SELECT access_version FROM portal_users WHERE auth_user_id='rehearsal-admin'"
                ),
            }
            for revision in REVISIONS[1:]:
                run_migration(revision)
                _, after_revision = await snapshot(db, columns059)
                if before059 != after_revision:
                    raise AssertionError(
                        "Existing 059 data/security state changed during " + revision
                    )
                preservation["revisions"][revision] = sha(after_revision)
            migration = {
                "from": PRE,
                "to": await db.fetchval("SELECT version_num FROM alembic_version"),
            }
        else:
            assert mode == "fallback"
            assert (
                await db.fetchval("SELECT version_num FROM alembic_version")
                == EXPECTED_TARGET_SCHEMA
            )
            migration = None
            preservation = None
        # Record all pre-existing rows before HTTP smoke. GETs must not mutate
        # them; the fallback must leave every current queue/epoch untouched.
        smoke_columns, _ = await snapshot(db)
        # Authenticated reads intentionally refresh activity telemetry; compare
        # all business/auth/queue/epoch fields while excluding only that clock.
        smoke_columns["portal_users"].remove("last_active_at")
        _, smoke_before = await snapshot(db, smoke_columns)
        from app.platform.auth.permissions import REGISTRY_VERSION

        assert REGISTRY_VERSION == EXPECTED_REGISTRY_VERSION
        key = Ed25519PrivateKey.generate()
        jwk = OKPAlgorithm.to_jwk(key.public_key(), as_dict=True)
        jwk["kid"] = "isolated-rehearsal"
        jwks_bytes = json.dumps({"keys": [jwk]}).encode()

        class JWKS(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path != "/api/auth/jwks":
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(jwks_bytes)

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 39001), JWKS)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        log = open("/tmp/uvicorn.log", "w")
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                "39002",
                "--workers",
                "1",
            ],
            stdout=log,
            stderr=log,
        )
        requests = []
        try:
            async with httpx.AsyncClient(
                base_url="http://127.0.0.1:39002", trust_env=False, timeout=20
            ) as client:
                for attempt in range(90):
                    try:
                        if (await client.get("/api/v1/health/live")).status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    if process.poll() is not None:
                        raise RuntimeError(
                            "API exited: "
                            + Path("/tmp/uvicorn.log").read_text()[-2000:]
                        )
                    await asyncio.sleep(1)
                else:
                    raise RuntimeError("API startup timed out")

                def bearer(session):
                    now = int(time.time())
                    return jwt.encode(
                        {
                            "sub": "rehearsal-admin",
                            "session_id": session,
                            "role": "admin",
                            "mfa": True,
                            "iat": now,
                            "exp": now + 600,
                            "iss": os.environ["AUTH_JWT_ISSUER"],
                            "aud": os.environ["AUTH_JWT_AUDIENCE"],
                        },
                        key,
                        algorithm="EdDSA",
                        headers={"kid": jwk["kid"]},
                    )

                live = {"Authorization": "Bearer " + bearer("rehearsal-live")}
                control = await client.get("/api/v1/users/me", headers=live)
                requests.append(
                    {
                        "scenario": "authenticated_control",
                        "path": "/api/v1/users/me",
                        "status": control.status_code,
                    }
                )
                assert control.status_code == 200, control.text
                denied = await client.get("/api/v1/admin/products", headers=live)
                requests.append(
                    {
                        "scenario": "restricted",
                        "path": "/api/v1/admin/products",
                        "status": denied.status_code,
                        "detail": denied.json().get("detail"),
                    }
                )
                assert (
                    denied.status_code == 403
                    and denied.json()["detail"] == "INSUFFICIENT_PERMISSION"
                ), denied.text
                revoked = await client.get(
                    "/api/v1/users/me",
                    headers={"Authorization": "Bearer " + bearer("rehearsal-revoked")},
                )
                requests.append(
                    {
                        "scenario": "revoked_session",
                        "path": "/api/v1/users/me",
                        "status": revoked.status_code,
                        "detail": revoked.json().get("detail"),
                    }
                )
                assert (
                    revoked.status_code == 401 and "REVOKED" in revoked.json()["detail"]
                ), revoked.text
                from app.modules.orders.invoice_tokens import generate_invoice_token

                order_id = await db.fetchval(
                    "SELECT id FROM orders WHERE order_number='REHEARSAL-KEEP'"
                )
                stale_invoice = generate_invoice_token("REHEARSAL-KEEP", order_id, 6)
                invoice = await client.get(
                    "/api/v1/orders/REHEARSAL-KEEP/invoice",
                    params={"token": stale_invoice},
                )
                requests.append(
                    {
                        "scenario": "superseded_invoice",
                        "path": "/api/v1/orders/REHEARSAL-KEEP/invoice",
                        "status": invoice.status_code,
                        "detail": invoice.json().get("detail"),
                    }
                )
                assert (
                    invoice.status_code == 401
                    and "no longer valid" in invoice.json()["detail"]
                ), invoice.text
                health = (await client.get("/api/v1/health")).json()
                assert health["release"] == os.environ["RELEASE_SHA"], health
        except BaseException:
            print(
                "API_PRIVATE_LOG=" + Path("/tmp/uvicorn.log").read_text()[-18000:],
                file=sys.stderr,
            )
            raise
        finally:
            process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=10)
            server.shutdown()
            server.server_close()
            log.close()
        _, smoke_after = await snapshot(db, smoke_columns)
        assert smoke_before == smoke_after, (
            "HTTP smoke changed existing data/queue/epoch state"
        )
        result = {
            "role": mode,
            "release_sha": os.environ["RELEASE_SHA"],
            "registry_version": REGISTRY_VERSION,
            "schema": await db.fetchval("SELECT version_num FROM alembic_version"),
            "requests": requests,
            "http_excluded_columns": {"portal_users": ["last_active_at"]},
            "before_http_sha256": sha(smoke_before),
            "after_http_sha256": sha(smoke_after),
        }
        if migration:
            result["migration"] = {**migration, "registry_version": REGISTRY_VERSION}
            result["preservation"] = preservation
        print("REHEARSAL_RESULT=" + json.dumps(result, sort_keys=True))
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(main())
