#!/usr/bin/env python3
"""Explicit, one-time publisher role/publication/slot provisioning; no reseeding."""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import stat
import subprocess
from pathlib import Path


def identifier(value: str) -> str:
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", value):
        raise ValueError("invalid_identifier")
    return '"' + value + '"'


def provision_sql(role: str, name: str, password: str) -> str:
    identifier(role)
    identifier(name)
    if not re.fullmatch(r"[A-Za-z0-9_-]{64}", password):
        raise ValueError("invalid_publisher_password")
    # COPY data is not SQL text or pg_stat_statements text. Nested secret-bearing
    # utility commands are excluded by a session-local track=top setting; errors
    # inside the block are replaced by a fixed message without original context.
    return f"""
BEGIN;
SET LOCAL pg_stat_statements.track='top';
SET LOCAL password_encryption='scram-sha-256';
SET LOCAL log_parameter_max_length_on_error=0;
CREATE TEMP TABLE atc_mirror_bootstrap_secret(value text) ON COMMIT DROP;
COPY atc_mirror_bootstrap_secret FROM STDIN;
{password}
\\.
DO $body$
DECLARE table_list text; table_count integer;
BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='{role}')
    OR EXISTS(SELECT 1 FROM pg_publication WHERE pubname='{name}') THEN
    RAISE EXCEPTION 'publisher_objects_already_exist';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND (c.relkind='p' OR c.relispartition OR c.relrowsecurity)) THEN
    RAISE EXCEPTION 'unsupported_publisher_table_policy';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_largeobject_metadata) THEN
    RAISE EXCEPTION 'large_objects_not_supported';
  END IF;
  SELECT string_agg(format('%I.%I',n.nspname,c.relname),',' ORDER BY c.relname),count(*)
  INTO table_list,table_count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r'
    AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
      AND d.objid=c.oid AND d.deptype='e');
  IF table_count=0 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r'
      AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
        AND d.objid=c.oid AND d.deptype='e')
      AND NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary)) THEN
    RAISE EXCEPTION 'publisher_primary_keys_required';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_constraint f JOIN pg_class child ON child.oid=f.conrelid
    JOIN pg_namespace cn ON cn.oid=child.relnamespace
    JOIN pg_class parent ON parent.oid=f.confrelid
    JOIN pg_namespace pn ON pn.oid=parent.relnamespace
    WHERE f.contype='f' AND cn.nspname='public' AND pn.nspname<>'public') THEN
    RAISE EXCEPTION 'cross_schema_foreign_key_not_supported';
  END IF;
  BEGIN
    EXECUTE format('CREATE ROLE %I LOGIN REPLICATION NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD %L',
      '{role}',(SELECT value FROM atc_mirror_bootstrap_secret));
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),'{role}');
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I','{role}');
    EXECUTE format('GRANT SELECT ON TABLE %s TO %I',table_list,'{role}');
    IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r'
        AND has_table_privilege('{role}',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE'))
      OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.prosecdef AND p.prorettype<>'trigger'::regtype
          AND has_function_privilege('{role}',p.oid,'EXECUTE')) THEN
      RAISE EXCEPTION 'publisher_has_unexpected_write_capability';
    END IF;
    EXECUTE format('CREATE PUBLICATION %I FOR TABLE %s WITH (publish=%L)',
      '{name}',table_list,'insert,update,delete,truncate');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'publisher_provision_failed' USING ERRCODE='P0001';
  END;
END
$body$;
COMMIT;
SELECT slot_name FROM pg_create_logical_replication_slot('{name}','pgoutput');
"""


def password_file(path: Path) -> str:
    if not path.is_absolute():
        raise ValueError("absolute_password_path_required")
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != 0
                or stat.S_IMODE(info.st_mode) != 0o600
            ):
                raise ValueError("unsafe_publisher_password_file")
            value = os.read(fd, 1024).decode().strip()
        finally:
            os.close(fd)
    else:
        value = base64.urlsafe_b64encode(os.urandom(48)).decode()
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(value + "\n")
    if not re.fullmatch(r"[A-Za-z0-9_-]{64}", value):
        raise ValueError("invalid_publisher_password_file")
    return value


def source_query(container: str, database: str, user: str, sql: str) -> str:
    result = subprocess.run(
        [
            "docker",
            "--host=unix:///var/run/docker.sock",
            "exec",
            "-i",
            container,
            "psql",
            "-X",
            "-qAt",
            "-w",
            "--host=/var/run/postgresql",
            "-U",
            user,
            "-d",
            database,
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=sql,
        capture_output=True,
        text=True,
        check=False,
        timeout=45,
    )
    if result.returncode:
        raise ValueError("source_provisioning_query_failed")
    return result.stdout.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--container", required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--publisher-role", required=True)
    parser.add_argument("--name", default="atc_neon_mirror")
    parser.add_argument("--password-file", type=Path, required=True)
    args = parser.parse_args()
    try:
        if os.geteuid() != 0 or not re.fullmatch(r"[A-Za-z0-9_.-]+", args.container):
            raise ValueError("root_and_container_required")
        os.environ.pop("DOCKER_CONTEXT", None)
        for value in (args.database, args.user, args.publisher_role, args.name):
            identifier(value)
        inspected = subprocess.run(
            ["docker", "--host=unix:///var/run/docker.sock", "inspect", args.container],
            capture_output=True,
            text=True,
            timeout=10,
            check=True,
        )
        container = json.loads(inspected.stdout)[0]
        labels = container["Config"]["Labels"]
        if (
            labels.get("com.docker.compose.project") != "ckc"
            or labels.get("com.docker.compose.service") != "db"
        ):
            raise ValueError("not_alphatrade_production_database")
        preflight = json.loads(
            source_query(
                args.container,
                args.database,
                args.user,
                """
SELECT json_build_object('database',current_database(),'user',current_user,
 'logical',current_setting('wal_level')='logical','ssl',current_setting('ssl')='on',
 'safe_logging',current_setting('log_statement')='none',
 'slot_exists',EXISTS(SELECT 1 FROM pg_replication_slots WHERE slot_name='"""
                + args.name
                + """'));
""",
            )
        )
        if (
            preflight["database"] != args.database
            or preflight["user"] != args.user
            or not preflight["logical"]
            or not preflight["ssl"]
            or not preflight["safe_logging"]
            or preflight["slot_exists"]
        ):
            raise ValueError("source_not_ready_or_slot_exists")
        value = password_file(args.password_file)
        source_query(
            args.container,
            args.database,
            args.user,
            provision_sql(args.publisher_role, args.name, value),
        )
        print(
            json.dumps(
                {"status": "prepared", "publication": args.name, "slot": args.name}
            )
        )
        return 0
    except (ValueError, OSError, subprocess.SubprocessError, KeyError):
        print(
            json.dumps(
                {
                    "status": "failed",
                    "code": "publisher_provisioning_failed",
                    "action": "inspect_before_retry",
                }
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
