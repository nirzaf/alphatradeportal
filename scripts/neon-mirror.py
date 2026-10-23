#!/usr/bin/env python3
"""Bounded native logical-replication catch-up; never bootstrap, reseed or apply DDL.

Provision the disabled subscription, complete schema and publication separately.
The applied cutoff is a minimum WAL boundary, not a historical snapshot. Sequence
state is not replicated; this database is a query mirror, not a promotion target.
Run only on the publisher host as root. stdout/status deliberately contain no
database output, credentials, connection strings, or exception text.

Bootstrap prerequisite: PostgreSQL intentionally denies the subscriber owner
SELECT on pg_subscription.subconninfo. A bootstrap administrator must install
neon_mirror_control.subscription_identity(text) RETURNS jsonb, SECURITY DEFINER
SET search_path=pg_catalog. Inspect ONLY the caller-owned named subscription in
the current database. Validate bootstrap's exact canonical libpq format, single
occurrence keys and fixed security options; reject unknown, duplicate, escaped or
unexpected fields. Return NULL/valid=false on mismatch. Successful output contains
ONLY host, hostaddr, port, dbname, user, sslmode, sslrootcert, channel_binding,
connect_timeout='15', options, application_name and valid=true. NEVER return a
password or full DSN.
Revoke PUBLIC EXECUTE; grant only schema USAGE and function EXECUTE to the
dedicated subscriber owner. Keep the control schema/function administrator-owned.
Never grant broad pg_subscription SELECT or monitoring roles.

Schema approval is an operator-owned root:0600 JSON file, never written here:
version=1, sourceSystemId, sourceDatabase, targetHost, targetDatabase, targetUser,
sourceDumpSha256, sourceCatalogSha256, targetCatalogSha256. Create it ONLY after
checksum-verified schema import and explicit review of both endpoint catalogs.
Digests use SHA256 of UTF-8 json.dumps(catalog without top-level 'owned',
sort_keys=True, separators=(',', ':')). The dump digest records verified import
provenance; this runner does not read or re-verify the original dump archive.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import ipaddress
import json
import os
import re
import signal
import stat
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


class MirrorError(Exception):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def require(condition: bool, code: str) -> None:
    if not condition:
        raise MirrorError(code)


def record(value: object, code: str) -> dict[str, Any]:
    """Validate the JSON-object boundary before inspecting database metadata."""
    if not isinstance(value, dict):
        raise MirrorError(code)
    return value


def docker_environment() -> dict[str, str]:
    return {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("PG", "DOCKER"))
    }


def literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def identifier(value: str) -> str:
    require(bool(re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", value)), "invalid_identifier")
    return '"' + value + '"'


def utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def verify_config_file() -> None:
    info = Path("/etc/ckc-neon-mirror.env").lstat()
    require(
        stat.S_ISREG(info.st_mode)
        and info.st_uid == 0
        and stat.S_IMODE(info.st_mode) == 0o600,
        "unsafe_configuration_file",
    )


@dataclass(frozen=True)
class Config:
    container: str
    source_database: str
    source_user: str
    source_system_id: str
    publisher_host: str
    publisher_address: str
    publisher_port: str
    publisher_user: str
    target_host: str
    target_database: str
    target_user: str
    password_file: Path
    schema_baseline_file: Path = Path("/etc/ckc-neon-mirror/schema-baseline.json")
    name: str = "atc_neon_mirror"
    status_file: Path = Path("/var/lib/ckc-backup/neon-mirror.json")
    lock_file: Path = Path("/run/lock/alphatrade-neon-mirror.lock")
    timeout: int = 720
    poll_interval: int = 3
    minimum_free_bytes: int = 2 * 1024**3
    minimum_safe_wal_bytes: int = 256 * 1024**2
    maximum_wal_bytes: int = 1024**3

    @classmethod
    def from_environment(cls) -> Config:
        def required(key: str) -> str:
            value = os.environ.get("NEON_MIRROR_" + key, "")
            require(bool(value) and "\n" not in value, "missing_configuration")
            return value

        def number(key: str, default: int) -> int:
            try:
                value = int(os.environ.get("NEON_MIRROR_" + key, str(default)))
            except ValueError:
                raise MirrorError("invalid_configuration") from None
            require(value > 0, "invalid_configuration")
            return value

        config = cls(
            container=required("CONTAINER"),
            source_database=required("SOURCE_DATABASE"),
            source_user=required("SOURCE_USER"),
            source_system_id=required("SOURCE_SYSTEM_ID"),
            publisher_host=required("PUBLISHER_HOST"),
            publisher_address=required("PUBLISHER_ADDRESS"),
            publisher_port=required("PUBLISHER_PORT"),
            publisher_user=required("PUBLISHER_USER"),
            target_host=required("TARGET_HOST"),
            target_database=required("TARGET_DATABASE"),
            target_user=required("TARGET_USER"),
            password_file=Path(required("PASSWORD_FILE")),
            schema_baseline_file=Path(
                os.environ.get(
                    "NEON_MIRROR_SCHEMA_BASELINE_FILE", str(cls.schema_baseline_file)
                )
            ),
            name=os.environ.get("NEON_MIRROR_NAME", "atc_neon_mirror"),
            status_file=Path(
                os.environ.get("NEON_MIRROR_STATUS_FILE", str(cls.status_file))
            ),
            lock_file=Path(os.environ.get("NEON_MIRROR_LOCK_FILE", str(cls.lock_file))),
            timeout=number("TIMEOUT_SECONDS", 720),
            poll_interval=number("POLL_SECONDS", 3),
            minimum_free_bytes=number("MINIMUM_FREE_BYTES", 2 * 1024**3),
            minimum_safe_wal_bytes=number("MINIMUM_SAFE_WAL_BYTES", 256 * 1024**2),
            maximum_wal_bytes=number("MAXIMUM_WAL_BYTES", 1024**3),
        )
        for value in (
            config.source_database,
            config.source_user,
            config.publisher_user,
            config.target_database,
            config.target_user,
            config.name,
        ):
            identifier(value)
        require(
            bool(re.fullmatch(r"[a-zA-Z0-9_.-]+", config.container)),
            "invalid_container",
        )
        for host in (config.target_host, config.publisher_host):
            require(bool(re.fullmatch(r"[a-zA-Z0-9.-]+", host)), "invalid_host")
            require("-pooler." not in host, "pooled_host_forbidden")
        try:
            ipaddress.ip_address(config.publisher_address)
            require("%" not in config.publisher_address, "invalid_publisher_address")
        except ValueError:
            raise MirrorError("invalid_publisher_address") from None
        require(config.publisher_port.isdigit(), "invalid_port")
        require(config.source_system_id.isdigit(), "invalid_system_id")
        require(1 <= config.timeout <= 780, "invalid_timeout")
        require(config.poll_interval <= 10, "invalid_poll_interval")
        require(config.password_file.is_absolute(), "password_path_not_absolute")
        require(
            config.schema_baseline_file.is_absolute()
            and ".." not in config.schema_baseline_file.parts,
            "unsafe_schema_baseline_path",
        )
        return config


def catalog_sha256(catalog: dict[str, Any]) -> str:
    payload = json.dumps(
        {key: value for key, value in catalog.items() if key != "owned"},
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def load_schema_baseline(config: Config) -> dict[str, Any]:
    def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result = {}
        for key, value in pairs:
            require(key not in result, "invalid_schema_baseline")
            result[key] = value
        return result

    try:
        fd = os.open(config.schema_baseline_file, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        raise MirrorError("schema_baseline_missing") from None
    except OSError:
        raise MirrorError("schema_baseline_unavailable") from None
    try:
        info = os.fstat(fd)
        require(
            stat.S_ISREG(info.st_mode)
            and info.st_uid == 0
            and stat.S_IMODE(info.st_mode) == 0o600,
            "unsafe_schema_baseline_file",
        )
        try:
            with os.fdopen(fd, "r", encoding="utf-8", closefd=False) as stream:
                contents = stream.read(65537)
            require(len(contents) <= 65536, "invalid_schema_baseline")
            baseline = record(
                json.loads(contents, object_pairs_hook=unique_object),
                "invalid_schema_baseline",
            )
        except (ValueError, UnicodeError):
            raise MirrorError("invalid_schema_baseline") from None
    finally:
        os.close(fd)
    expected = {
        "sourceSystemId": config.source_system_id,
        "sourceDatabase": config.source_database,
        "targetHost": config.target_host,
        "targetDatabase": config.target_database,
        "targetUser": config.target_user,
    }
    hashes = {"sourceDumpSha256", "sourceCatalogSha256", "targetCatalogSha256"}
    require(
        baseline.keys() == expected.keys() | hashes | {"version"}
        and type(baseline.get("version")) is int
        and baseline["version"] == 1,
        "invalid_schema_baseline",
    )
    require(
        all(baseline.get(key) == value for key, value in expected.items()),
        "schema_baseline_identity_mismatch",
    )
    require(
        all(
            isinstance(baseline.get(key), str)
            and re.fullmatch(r"[a-f0-9]{64}", baseline[key])
            for key in hashes
        ),
        "invalid_schema_baseline_digest",
    )
    return baseline


# Compare logical schema, never OIDs, owners, sequence values or physical storage.
# Extension-owned relations are intentionally excluded on both sides. Partitioned
# tables are rejected separately until their publication semantics are supported.
TABLES = """
SELECT c.oid,c.relname,c.relkind,c.relowner,c.relrowsecurity,c.relispartition,
       c.relreplident
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p')
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
                AND d.objid=c.oid AND d.deptype='e')
"""
CATALOG_SQL = f"""
WITH tables AS ({TABLES})
SELECT jsonb_build_object(
 'tables',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'name',t.relname,'kind',t.relkind,'partition',t.relispartition,
   'rls',t.relrowsecurity,'identity',t.relreplident,
   'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,
       format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,
       pg_get_expr(ad.adbin,ad.adrelid),co.collname) ORDER BY a.attnum)
       FROM pg_attribute a LEFT JOIN pg_attrdef ad ON ad.adrelid=a.attrelid
       AND ad.adnum=a.attnum LEFT JOIN pg_collation co ON co.oid=a.attcollation
       WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped),
   'constraints',(SELECT jsonb_agg(pg_get_constraintdef(c.oid,true) ORDER BY c.conname)
       FROM pg_constraint c WHERE c.conrelid=t.oid),
   'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY ic.relname)
       FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid WHERE i.indrelid=t.oid),
   'triggers',(SELECT jsonb_agg(jsonb_build_array(pg_get_triggerdef(g.oid,true),
       g.tgenabled,pg_get_functiondef(g.tgfoid)) ORDER BY g.tgname)
       FROM pg_trigger g WHERE g.tgrelid=t.oid AND NOT g.tgisinternal)
 ) ORDER BY t.relname) FROM tables t),'[]'::jsonb),
 'enums',COALESCE((SELECT jsonb_agg(jsonb_build_array(ty.typname,e.enumlabel)
     ORDER BY ty.typname,e.enumsortorder) FROM pg_enum e
     JOIN pg_type ty ON ty.oid=e.enumtypid JOIN pg_namespace n ON n.oid=ty.typnamespace
     WHERE n.nspname='public'),'[]'::jsonb),
 'externalForeignKeys',(SELECT count(*) FROM pg_constraint c JOIN tables t
     ON t.oid=c.conrelid WHERE c.contype='f' AND c.confrelid NOT IN (SELECT oid FROM tables)),
 'unsafeTables',(SELECT count(*) FROM tables t WHERE t.relkind<>'r'
     OR t.relispartition OR t.relrowsecurity OR NOT EXISTS
       (SELECT 1 FROM pg_index i WHERE i.indrelid=t.oid AND i.indisprimary)),
 'owned',NOT EXISTS (SELECT 1 FROM tables t WHERE t.relowner<>(SELECT oid FROM pg_roles
     WHERE rolname=current_user))
)
"""


class Postgres:
    def __init__(self, config: Config):
        self.config = config
        self.password = ""

    def load_password(self) -> None:
        fd = os.open(self.config.password_file, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            require(
                stat.S_ISREG(info.st_mode)
                and info.st_uid == 0
                and stat.S_IMODE(info.st_mode) == 0o600,
                "unsafe_password_file",
            )
            with os.fdopen(fd, "r", encoding="utf-8", closefd=False) as stream:
                self.password = stream.read(8193).rstrip("\n")
            require(0 < len(self.password) <= 8192, "invalid_password_file")
            require("\n" not in self.password, "invalid_password_file")
        finally:
            os.close(fd)

    def query(self, side: str, sql: str) -> object:
        config = self.config
        # Explicitly scrub all ambient libpq settings; a developer's PGOPTIONS,
        # PGSERVICE or PGPASSFILE must never redirect an administrative query.
        env = docker_environment()
        command = ["docker", "--host", "unix:///var/run/docker.sock", "exec", "-i"]
        if side == "target":
            env.update(
                PGHOST=config.target_host,
                PGPORT="5432",
                PGDATABASE=config.target_database,
                PGUSER=config.target_user,
                PGPASSWORD=self.password,
                PGSSLMODE="verify-full",
                PGSSLROOTCERT="system",
                PGCHANNELBINDING="require",
                PGCONNECT_TIMEOUT="10",
            )
            for key in (
                "PGHOST",
                "PGPORT",
                "PGDATABASE",
                "PGUSER",
                "PGPASSWORD",
                "PGSSLMODE",
                "PGSSLROOTCERT",
                "PGCHANNELBINDING",
                "PGCONNECT_TIMEOUT",
            ):
                command.extend(["--env", key])
            connection = []
        else:
            connection = [
                "--host=/var/run/postgresql",
                "--dbname",
                config.source_database,
                "--username",
                config.source_user,
            ]
        command.extend(
            [
                config.container,
                "psql",
                "-X",
                "-w",
                "-qAt",
                "--set=ON_ERROR_STOP=1",
                *connection,
            ]
        )
        try:
            # An empty private client directory avoids reading the root user's
            # global context/config. Never alter that global configuration.
            with tempfile.TemporaryDirectory(
                prefix="neon-mirror-docker-"
            ) as client_config:
                result = subprocess.run(
                    [command[0], "--config", client_config, *command[1:]],
                    input="SET statement_timeout='15s'; SET lock_timeout='5s';\n"
                    "SET search_path=public,pg_catalog;\n" + sql + ";\n",
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=25,
                    check=False,
                )
        except (OSError, subprocess.TimeoutExpired):
            raise MirrorError("database_transport_failed") from None
        require(result.returncode == 0, "database_query_failed")
        if not result.stdout.strip():
            return None
        try:
            return json.loads(result.stdout)
        except (ValueError, TypeError):
            raise MirrorError("invalid_database_response") from None

    def disk_guard(self) -> None:
        # df runs inside the source container, measuring the data volume rather
        # than an unrelated host root filesystem. PGDATA is expanded there only.
        try:
            with tempfile.TemporaryDirectory(
                prefix="neon-mirror-docker-"
            ) as client_config:
                result = subprocess.run(
                    [
                        "docker",
                        "--config",
                        client_config,
                        "--host",
                        "unix:///var/run/docker.sock",
                        "exec",
                        self.config.container,
                        "sh",
                        "-c",
                        'df -Pk "$PGDATA" | tail -n 1',
                    ],
                    env=docker_environment(),
                    capture_output=True,
                    text=True,
                    timeout=10,
                    check=False,
                )
            require(result.returncode == 0, "disk_probe_failed")
            available = int(result.stdout.split()[-3]) * 1024
        except (ValueError, IndexError, OSError, subprocess.TimeoutExpired):
            raise MirrorError("disk_probe_failed") from None
        require(available >= self.config.minimum_free_bytes, "source_disk_low")


class Runner:
    def __init__(self, config: Config, database: Postgres):
        self.config = config
        self.db = database
        self.stage = "preflight"
        self.cleanup_safe = False

    def source(self, sql: str) -> object:
        return self.db.query("source", sql)

    def target(self, sql: str) -> object:
        return self.db.query("target", sql)

    def subscription(self) -> dict[str, Any] | None:
        value = self.target(f"""SELECT row_to_json(s) FROM (
          SELECT subenabled AS enabled,subslotname AS slot,subpublications AS publications,
            neon_mirror_control.subscription_identity(subname) AS connection_identity,
            subdisableonerr AS disable_on_error,
            subrunasowner AS run_as_owner,subpasswordrequired AS password_required,
            substream AS streaming,pg_get_userbyid(subowner) AS owner,
            (SELECT count(*) FROM pg_subscription WHERE subdbid=(SELECT oid FROM
              pg_database WHERE datname=current_database())) AS subscriptions,
            (SELECT count(*) FROM pg_stat_subscription WHERE subid=pg_subscription.oid
              AND pid IS NOT NULL) AS workers,
            (SELECT count(*) FROM pg_subscription_rel r WHERE r.srsubid=pg_subscription.oid
              AND r.srsubstate<>'r') AS unready,
            (SELECT json_agg(c.relname ORDER BY c.relname) FROM pg_subscription_rel r
              JOIN pg_class c ON c.oid=r.srrelid JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE r.srsubid=pg_subscription.oid AND n.nspname='public') AS tables,
            (SELECT count(*) FROM pg_subscription_rel r JOIN pg_class c ON c.oid=r.srrelid
              JOIN pg_namespace n ON n.oid=c.relnamespace WHERE r.srsubid=pg_subscription.oid
              AND n.nspname<>'public') AS other_tables
          FROM pg_subscription WHERE subname={literal(self.config.name)}
            AND subdbid=(SELECT oid FROM pg_database WHERE datname=current_database())
        ) s""")
        return None if value is None else record(value, "invalid_subscription_response")

    def slot(self) -> dict[str, Any] | None:
        value = self.source(f"""SELECT row_to_json(s) FROM (
          SELECT database,plugin,slot_type,active,wal_status,invalidation_reason,
            restart_lsn IS NOT NULL AS has_restart,safe_wal_size,
            pg_wal_lsn_diff(pg_current_wal_lsn(),restart_lsn) AS retained
          FROM pg_replication_slots WHERE slot_name={literal(self.config.name)}
        ) s""")
        return None if value is None else record(value, "invalid_slot_response")

    def validate_slot(self, slot: dict[str, Any] | None, *, inactive: bool) -> None:
        if not slot:
            raise MirrorError("slot_missing")
        require(
            slot["database"] == self.config.source_database
            and slot["plugin"] == "pgoutput"
            and slot["slot_type"] == "logical",
            "slot_identity_mismatch",
        )
        require(
            slot["wal_status"] in ("reserved", "extended")
            and not slot["invalidation_reason"]
            and slot["has_restart"],
            "slot_invalid_no_reseed",
        )
        require(
            slot["safe_wal_size"] is not None
            and slot["safe_wal_size"] >= self.config.minimum_safe_wal_bytes,
            "slot_wal_budget_low",
        )
        require(
            slot["retained"] <= self.config.maximum_wal_bytes, "slot_retained_wal_high"
        )
        if inactive:
            require(not slot["active"], "slot_already_active")

    def preflight(self) -> None:
        config = self.config
        identity = record(
            self.source("""SELECT json_build_object('database',current_database(),
          'user',current_user,'system_id',(SELECT system_identifier::text FROM pg_control_system()),
          'version',current_setting('server_version_num')::int,
          'wal_level',current_setting('wal_level'),
          'wal_cap',pg_size_bytes(current_setting('max_slot_wal_keep_size')))"""),
            "invalid_source_identity_response",
        )
        require(
            identity["database"] == config.source_database
            and identity["user"] == config.source_user
            and identity["system_id"] == config.source_system_id,
            "source_identity_mismatch",
        )
        require(180000 <= identity["version"] < 190000, "source_version_mismatch")
        require(
            identity["wal_level"] == "logical"
            and 0 < identity["wal_cap"] <= config.maximum_wal_bytes,
            "wal_cap_not_bounded",
        )
        # Neon terminates TLS at its managed proxy: pg_stat_ssl on the backend
        # can report false. The fixed libpq transport settings in Postgres.query
        # enforce TLS, hostname/certificate checks and channel binding instead.
        role = record(
            self.target("""SELECT json_build_object('database',current_database(),
          'user',current_user,'owns_database',d.datdba=r.oid,'restricted',NOT
          (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls),
          'memberships',COALESCE((SELECT json_agg(pg_get_userbyid(m.roleid)
            ORDER BY pg_get_userbyid(m.roleid)) FROM pg_auth_members m
            WHERE m.member=r.oid),'[]'::json))
          FROM pg_roles r CROSS JOIN pg_database d
          WHERE r.rolname=current_user AND d.datname=current_database()"""),
            "invalid_target_identity_response",
        )
        require(
            role["database"] == config.target_database
            and role["user"] == config.target_user
            and role["owns_database"]
            and role["restricted"]
            # Database ownership is checked above, not via an explicit role grant.
            and role["memberships"] in ([], ["pg_create_subscription"]),
            "target_identity_or_role_mismatch",
        )
        subscription = self.subscription()
        if not subscription:
            raise MirrorError("subscription_missing")
        require(
            subscription["owner"] == config.target_user
            and subscription["slot"] == config.name
            and subscription["publications"] == [config.name]
            and subscription["subscriptions"] == 1,
            "subscription_identity_mismatch",
        )
        require(
            subscription["disable_on_error"]
            and not subscription["run_as_owner"]
            and subscription["password_required"]
            and subscription["streaming"] == "f",
            "unsafe_subscription_options",
        )
        connection = subscription["connection_identity"]
        expected = {
            "host": config.publisher_host,
            "hostaddr": config.publisher_address,
            "port": config.publisher_port,
            "dbname": config.source_database,
            "user": config.publisher_user,
            "application_name": config.name,
            "sslmode": "verify-full",
            "sslrootcert": "system",
            "channel_binding": "require",
            "connect_timeout": "15",
            "options": "-crow_security=off",
        }
        require(
            isinstance(connection, dict)
            and connection.get("valid") is True
            and connection.keys() == expected.keys() | {"valid"}
            and all(connection.get(key) == value for key, value in expected.items()),
            "unsafe_subscription_connection",
        )
        require(
            not subscription["enabled"] and subscription["workers"] == 0,
            "subscription_already_running",
        )
        self.validate_slot(self.slot(), inactive=True)
        # Do not disable a pre-existing worker/active slot owned by another run.
        # Cleanup is safe only after identity and initial inactivity are proven.
        self.cleanup_safe = True
        self.db.disk_guard()
        source = record(self.source(CATALOG_SQL), "invalid_source_catalog_response")
        target = record(self.target(CATALOG_SQL), "invalid_target_catalog_response")
        require(
            bool(source["tables"])
            and not source["unsafeTables"]
            and source["externalForeignKeys"] == 0,
            "unsupported_source_schema",
        )
        require(target["owned"], "target_tables_not_owned")
        require(
            bool(target["tables"])
            and not target["unsafeTables"]
            and target["externalForeignKeys"] == 0,
            "unsupported_target_schema",
        )
        baseline = load_schema_baseline(config)
        require(
            catalog_sha256(source) == baseline["sourceCatalogSha256"]
            and catalog_sha256(target) == baseline["targetCatalogSha256"],
            "schema_drift",
        )
        names = [table["name"] for table in source["tables"]]
        require(
            [table["name"] for table in target["tables"]] == names,
            "schema_table_coverage_mismatch",
        )
        publication = record(
            self.source(f"""SELECT json_build_object(
          'valid',pg_get_userbyid(p.pubowner)=current_user
             AND NOT p.puballtables AND p.pubinsert AND p.pubupdate AND p.pubdelete
             AND p.pubtruncate AND NOT p.pubviaroot,
          'tables',(SELECT json_agg(c.relname ORDER BY c.relname) FROM pg_publication_rel pr
             JOIN pg_class c ON c.oid=pr.prrelid WHERE pr.prpubid=p.oid),
          'unsafe',(SELECT count(*) FROM pg_publication_rel pr JOIN pg_class c ON c.oid=pr.prrelid
             JOIN pg_namespace n ON n.oid=c.relnamespace WHERE pr.prpubid=p.oid
             AND (pr.prattrs IS NOT NULL OR pr.prqual IS NOT NULL OR n.nspname<>'public')),
          'schemas',(SELECT count(*) FROM pg_publication_namespace pn WHERE pn.pnpubid=p.oid))
          FROM pg_publication p WHERE p.pubname={literal(config.name)}"""),
            "publication_coverage_mismatch",
        )
        require(
            bool(publication["valid"])
            and not publication["unsafe"]
            and not publication["schemas"]
            and publication["tables"] == names,
            "publication_coverage_mismatch",
        )
        require(
            subscription["tables"] == names
            and subscription["unready"] == 0
            and subscription["other_tables"] == 0,
            "subscription_tables_not_ready",
        )

    def stop(self) -> None:
        self.target(f"ALTER SUBSCRIPTION {identifier(self.config.name)} DISABLE")
        deadline = time.monotonic() + 30
        while True:
            subscription = self.subscription()
            slot = self.slot()
            if (
                subscription
                and not subscription["enabled"]
                and subscription["workers"] == 0
                and slot
                and not slot["active"]
            ):
                return
            require(time.monotonic() < deadline, "stop_timeout")
            time.sleep(self.config.poll_interval)

    def cycle(self) -> str:
        deadline = time.monotonic() + self.config.timeout
        try:
            self.preflight()
            cutoff = self.source("SELECT to_json(pg_current_wal_flush_lsn()::text)")
            if not isinstance(cutoff, str) or not re.fullmatch(
                r"[0-9A-F]+/[0-9A-F]+", cutoff
            ):
                raise MirrorError("invalid_cutoff")
            self.stage = "enable"
            # Cleanup remains armed if ENABLE commits then its response is lost.
            require(time.monotonic() < deadline, "preflight_timeout")
            self.target(f"ALTER SUBSCRIPTION {identifier(self.config.name)} ENABLE")
            self.stage = "catch_up"
            while True:
                subscription = self.subscription()
                require(
                    bool(subscription and subscription["enabled"]),
                    "subscription_disabled_on_error",
                )
                self.validate_slot(self.slot(), inactive=False)
                self.db.disk_guard()
                applied = self.source(f"""SELECT to_json(COALESCE(bool_or(r.replay_lsn >=
                  {literal(cutoff)}::pg_lsn),false)) FROM pg_stat_replication r
                  JOIN pg_replication_slots s ON s.active_pid=r.pid
                  WHERE s.slot_name={literal(self.config.name)}
                    AND r.application_name={literal(self.config.name)}
                    AND r.usename={literal(self.config.publisher_user)}""")
                if applied is True:
                    break
                require(time.monotonic() < deadline, "catch_up_timeout")
                time.sleep(self.config.poll_interval)
            self.stage = "disable"
            self.stop()
            # A concurrent migration invalidates the cycle, even after catch-up.
            self.stage = "postflight"
            self.preflight()
            return cutoff
        except BaseException:
            if self.cleanup_safe:
                try:
                    self.stop()
                except BaseException:
                    raise MirrorError("cleanup_disable_failed") from None
            raise


def read_status(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_status(path: Path, value: dict) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".neon-mirror-", dir=path.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def healthy(status: dict, now: datetime | None = None) -> bool:
    try:
        age = (
            (now or datetime.now(UTC)) - datetime.fromisoformat(status["lastSuccessAt"])
        ).total_seconds()
        return status["status"] == "success" and 0 <= age <= 90 * 60
    except (KeyError, ValueError, TypeError):
        return False


def interrupted(_signum, _frame) -> None:
    raise MirrorError("interrupted")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--run", action="store_true")
    group.add_argument("--health", action="store_true")
    args = parser.parse_args()
    path = Path(os.environ.get("NEON_MIRROR_STATUS_FILE", str(Config.status_file)))
    if args.health:
        ok = healthy(read_status(path))
        print("neon_mirror_healthy" if ok else "neon_mirror_unhealthy")
        return 0 if ok else 1
    runner = None
    lock_fd = None
    status = {"status": "failure", "lastAttemptAt": utc_now()}
    previous = read_status(path)
    if isinstance(previous.get("lastSuccessAt"), str):
        status["lastSuccessAt"] = previous["lastSuccessAt"]
    try:
        require(os.geteuid() == 0, "root_required")
        verify_config_file()
        config = Config.from_environment()
        config.lock_file.parent.mkdir(parents=True, exist_ok=True)
        lock_fd = os.open(
            config.lock_file, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600
        )
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("neon_mirror_already_running")
            return 1
        previous = read_status(path)
        if isinstance(previous.get("lastSuccessAt"), str):
            status["lastSuccessAt"] = previous["lastSuccessAt"]
        signal.signal(signal.SIGTERM, interrupted)
        signal.signal(signal.SIGINT, interrupted)
        database = Postgres(config)
        database.load_password()
        runner = Runner(config, database)
        cutoff = runner.cycle()
        status.update(
            status="success", lastSuccessAt=utc_now(), appliedCutoffLsn=cutoff
        )
        write_status(path, status)
        print("neon_mirror_success")
        return 0
    except BaseException as error:
        code = error.code if isinstance(error, MirrorError) else "unexpected_failure"
        status.update(stage=runner.stage if runner else "configuration", code=code)
        try:
            write_status(path, status)
        except OSError:
            print("neon_mirror_status_write_failed", file=sys.stderr)
        print(
            f"neon_mirror_failed stage={status['stage']} code={code}", file=sys.stderr
        )
        return 1
    finally:
        # Keep the flock through failure-status persistence as well as success.
        if lock_fd is not None:
            os.close(lock_fd)


if __name__ == "__main__":
    sys.exit(main())
