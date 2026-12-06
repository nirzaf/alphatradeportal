"""Native mirror orchestration contracts; synthetic fixtures, no network or Docker."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import subprocess
import sys
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = Path(__file__).parents[2] / "scripts/neon-mirror.py"
SPEC = importlib.util.spec_from_file_location("neon_mirror", SCRIPT)
assert SPEC and SPEC.loader
mirror = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = mirror
SPEC.loader.exec_module(mirror)

# Full nonsecret payload returned by bootstrap.mjs's IDENTITY_HELPER. The contract
# test below cross-checks its field set against the actual bootstrap DDL return.
BOOTSTRAP_IDENTITY = {
    "valid": True,
    "host": "publisher.example.test",
    "hostaddr": "192.0.2.50",
    "port": "6432",
    "dbname": "source_db",
    "user": "replicator",
    "sslmode": "verify-full",
    "sslrootcert": "system",
    "channel_binding": "require",
    "connect_timeout": "15",
    "application_name": "atc_neon_mirror",
    "options": "-crow_security=off",
}


def baseline_document(config, source=None, target=None):
    database = FakeDatabase(config)
    source = source if source is not None else database.query("source", mirror.CATALOG_SQL)
    target = target if target is not None else database.query("target", mirror.CATALOG_SQL)

    def digest(catalog):
        return hashlib.sha256(
            json.dumps(
                {key: value for key, value in catalog.items() if key != "owned"},
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()

    return {
        "version": 1,
        "sourceSystemId": config.source_system_id,
        "sourceDatabase": config.source_database,
        "targetHost": config.target_host,
        "targetDatabase": config.target_database,
        "targetUser": config.target_user,
        "sourceDumpSha256": "a" * 64,
        "sourceCatalogSha256": digest(source),
        "targetCatalogSha256": digest(target),
    }


@pytest.fixture
def config(tmp_path, monkeypatch):
    config = mirror.Config(
        container="fixture-db",
        source_database="source_db",
        source_user="source_admin",
        source_system_id="123456",
        publisher_host="publisher.example.test",
        publisher_address="192.0.2.50",
        publisher_port="6432",
        publisher_user="replicator",
        target_host="target.example.test",
        target_database="mirror_db",
        target_user="mirror_owner",
        password_file=tmp_path / "password",
        schema_baseline_file=tmp_path / "schema-baseline.json",
        status_file=tmp_path / "status.json",
        lock_file=tmp_path / "mirror.lock",
        timeout=1,
    )
    config.schema_baseline_file.write_text(json.dumps(baseline_document(config)))
    config.schema_baseline_file.chmod(0o600)
    identity = config.schema_baseline_file.stat()
    fstat = mirror.os.fstat

    def root_baseline_fixture(fd):
        info = fstat(fd)
        if (info.st_dev, info.st_ino) == (identity.st_dev, identity.st_ino):
            return SimpleNamespace(st_mode=info.st_mode, st_uid=0)
        return info

    # Tests emulate only the approved fixture file's root ownership, without
    # root privileges or changing ownership of any actual host file.
    monkeypatch.setattr(mirror.os, "fstat", root_baseline_fixture)
    return config


class FakeDatabase:
    def __init__(self, config):
        self.config = config
        self.calls = []
        self.enabled = False
        self.workers = 0
        self.applied = True
        self.fail_disable = False
        self.disable_on_poll = False
        self.slot_override = {}
        self.subscription_override = {}
        self.publication_override = {}
        self.role_override = {}
        self.target_drift = False
        self.identity_override = {}

    def disk_guard(self):
        self.calls.append(("disk", "check"))

    def query(self, side, sql):
        self.calls.append((side, sql))
        if sql.startswith("ALTER SUBSCRIPTION"):
            if sql.endswith(" DISABLE"):
                if self.fail_disable:
                    raise mirror.MirrorError("database_query_failed")
                self.enabled = False
            else:
                self.enabled = True
            return None
        if "pg_control_system()" in sql:
            return {
                "database": self.config.source_database,
                "user": self.config.source_user,
                "system_id": self.config.source_system_id,
                "version": 180004,
                "wal_level": "logical",
                "wal_cap": self.config.maximum_wal_bytes,
                **self.identity_override,
            }
        if "owns_database" in sql:
            return {
                "database": self.config.target_database,
                "user": self.config.target_user,
                "owns_database": True,
                "restricted": True,
                "memberships": ["pg_create_subscription"],
                "tls": True,
                **self.role_override,
            }
        if "subslotname AS slot" in sql:
            connection = dict(BOOTSTRAP_IDENTITY)
            return {
                "enabled": self.enabled,
                "slot": self.config.name,
                "publications": [self.config.name],
                "connection_identity": connection,
                "disable_on_error": True,
                "run_as_owner": False,
                "password_required": True,
                "streaming": "f",
                "owner": self.config.target_user,
                "subscriptions": 1,
                "workers": self.workers,
                "unready": 0,
                "tables": ["children", "parents"],
                "other_tables": 0,
                **self.subscription_override,
            }
        if "SELECT database,plugin,slot_type" in sql:
            return {
                "database": self.config.source_database,
                "plugin": "pgoutput",
                "slot_type": "logical",
                "active": self.enabled,
                "wal_status": "reserved",
                "invalidation_reason": None,
                "has_restart": True,
                "safe_wal_size": 1024**3,
                "retained": 100,
                **self.slot_override,
            }
        if "WITH tables AS" in sql:
            schema = {
                "tables": [{"name": "children"}, {"name": "parents"}],
                "enums": [],
                "unsafeTables": 0,
                "externalForeignKeys": 0,
                "owned": True,
            }
            if side == "target" and self.target_drift:
                schema["enums"] = [["changed", "label"]]
            return schema
        if "FROM pg_publication p" in sql:
            return {
                "valid": True,
                "tables": ["children", "parents"],
                "unsafe": 0,
                "schemas": 0,
                **self.publication_override,
            }
        if "pg_current_wal_flush_lsn()" in sql:
            return "0/AF123"
        if "bool_or(r.replay_lsn" in sql:
            if self.disable_on_poll:
                self.enabled = False
            return self.applied
        raise AssertionError(f"unrecognized query on {side}")


def enabled_calls(database):
    return [sql for _, sql in database.calls if sql.endswith(" ENABLE")]


def test_cycle_proves_applied_cutoff_then_stops_and_rechecks_schema(config):
    database = FakeDatabase(config)
    assert mirror.Runner(config, database).cycle() == "0/AF123"
    queries = [sql for _, sql in database.calls]
    enable = next(i for i, sql in enumerate(queries) if sql.endswith(" ENABLE"))
    cutoff = next(i for i, sql in enumerate(queries) if "pg_current_wal_flush_lsn()" in sql)
    progress = next(i for i, sql in enumerate(queries) if "bool_or(r.replay_lsn" in sql)
    disable = next(i for i, sql in enumerate(queries) if sql.endswith(" DISABLE"))
    assert cutoff < enable < progress < disable
    assert queries[progress].count("replay_lsn") == 1
    assert "s.active_pid=r.pid" in queries[progress]
    assert "write_lsn" not in queries[progress] and "flush_lsn" not in queries[progress]
    assert sum("WITH tables AS" in sql for sql in queries) == 4
    assert not database.enabled


def test_full_bootstrap_ddl_identity_contract_is_accepted(config):
    bootstrap = (SCRIPT.parents[1] / "infra/neon-mirror/bootstrap.mjs").read_text()
    result = re.search(r"RETURN jsonb_build_object\('valid',true,(.*?)\);", bootstrap, re.DOTALL)
    assert result is not None
    ddl_keys = {"valid", *re.findall(r"'([a-z_]+)'\s*,", result.group(1))}
    assert ddl_keys == BOOTSTRAP_IDENTITY.keys()
    assert BOOTSTRAP_IDENTITY["connect_timeout"] == "15"
    assert mirror.Runner(config, FakeDatabase(config)).cycle() == "0/AF123"


@pytest.mark.parametrize("timeout", [None, "10", "0", "", 15])
def test_missing_or_altered_bootstrap_connect_timeout_rejected(config, timeout):
    database = FakeDatabase(config)
    identity = dict(BOOTSTRAP_IDENTITY)
    if timeout is None:
        del identity["connect_timeout"]
    else:
        identity["connect_timeout"] = timeout
    database.subscription_override["connection_identity"] = identity
    with pytest.raises(mirror.MirrorError, match="^unsafe_subscription_connection$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


@pytest.mark.parametrize(
    ("attribute", "override", "code"),
    [
        ("identity_override", {"system_id": "999"}, "source_identity_mismatch"),
        ("identity_override", {"wal_cap": -1}, "wal_cap_not_bounded"),
        ("identity_override", {"wal_cap": 2 * 1024**3}, "wal_cap_not_bounded"),
        ("role_override", {"restricted": False}, "target_identity_or_role_mismatch"),
        ("role_override", {"owns_database": False}, "target_identity_or_role_mismatch"),
        ("role_override", {"memberships": ["neon_superuser"]}, "target_identity_or_role_mismatch"),
        (
            "role_override",
            {"memberships": ["neon_superuser", "pg_create_subscription"]},
            "target_identity_or_role_mismatch",
        ),
        (
            "role_override",
            {"memberships": ["pg_read_all_data"]},
            "target_identity_or_role_mismatch",
        ),
        ("subscription_override", {"owner": "wrong"}, "subscription_identity_mismatch"),
        ("subscription_override", {"streaming": "p"}, "unsafe_subscription_options"),
        ("subscription_override", {"run_as_owner": True}, "unsafe_subscription_options"),
        ("subscription_override", {"unready": 1}, "subscription_tables_not_ready"),
        ("publication_override", {"tables": ["parents"]}, "publication_coverage_mismatch"),
        ("publication_override", {"unsafe": 1}, "publication_coverage_mismatch"),
        ("slot_override", {"active": True}, "slot_already_active"),
        ("slot_override", {"wal_status": "lost"}, "slot_invalid_no_reseed"),
        ("slot_override", {"invalidation_reason": "wal_removed"}, "slot_invalid_no_reseed"),
        ("slot_override", {"safe_wal_size": None}, "slot_wal_budget_low"),
        ("slot_override", {"retained": 8 * 1024**3}, "slot_retained_wal_high"),
    ],
)
def test_guard_fails_before_enable(config, attribute, override, code):
    database = FakeDatabase(config)
    setattr(database, attribute, override)
    with pytest.raises(mirror.MirrorError, match=f"^{code}$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)
    assert not any("CREATE" in sql or "DROP" in sql for _, sql in database.calls)


def test_schema_drift_prevents_enable(config):
    database = FakeDatabase(config)
    database.target_drift = True
    with pytest.raises(mirror.MirrorError, match="^schema_drift$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)
    assert not database.enabled


def test_missing_baseline_never_creates_or_enables(config):
    config.schema_baseline_file.unlink()
    database = FakeDatabase(config)
    with pytest.raises(mirror.MirrorError, match="^schema_baseline_missing$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)
    assert not config.schema_baseline_file.exists()


@pytest.mark.parametrize("contents", ["{", "[]", '{"version":1,"version":1}', "\ud800"])
def test_malformed_baseline_rejected(config, contents):
    config.schema_baseline_file.write_bytes(contents.encode("utf-8", errors="surrogatepass"))
    database = FakeDatabase(config)
    with pytest.raises(mirror.MirrorError, match="^invalid_schema_baseline$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


@pytest.mark.parametrize(
    "field", ["sourceSystemId", "sourceDatabase", "targetHost", "targetDatabase", "targetUser"]
)
def test_baseline_identity_is_bound_to_config(config, field):
    document = baseline_document(config)
    document[field] = "different-identity"
    config.schema_baseline_file.write_text(json.dumps(document))
    database = FakeDatabase(config)
    with pytest.raises(mirror.MirrorError, match="^schema_baseline_identity_mismatch$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


@pytest.mark.parametrize(
    "field", ["sourceDumpSha256", "sourceCatalogSha256", "targetCatalogSha256"]
)
def test_baseline_requires_well_formed_digests(config, field):
    document = baseline_document(config)
    document[field] = "not-a-sha256"
    config.schema_baseline_file.write_text(json.dumps(document))
    database = FakeDatabase(config)
    with pytest.raises(mirror.MirrorError, match="^invalid_schema_baseline_digest$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


@pytest.mark.parametrize("field", ["sourceCatalogSha256", "targetCatalogSha256"])
def test_baseline_digest_must_match_exact_current_endpoint_catalog(config, field):
    document = baseline_document(config)
    document[field] = "b" * 64
    config.schema_baseline_file.write_text(json.dumps(document))
    database = FakeDatabase(config)
    with pytest.raises(mirror.MirrorError, match="^schema_drift$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


def test_baseline_refuses_symlinks_instead_of_following(config):
    link = config.schema_baseline_file.parent / "linked-baseline.json"
    link.symlink_to(config.schema_baseline_file)
    with pytest.raises(mirror.MirrorError, match="^schema_baseline_unavailable$"):
        mirror.load_schema_baseline(replace(config, schema_baseline_file=link))


def test_baseline_requires_root_and_0600(config, monkeypatch):
    config.schema_baseline_file.chmod(0o644)
    with pytest.raises(mirror.MirrorError, match="^unsafe_schema_baseline_file$"):
        mirror.load_schema_baseline(config)
    config.schema_baseline_file.chmod(0o600)
    with monkeypatch.context() as scoped_patch:
        scoped_patch.setattr(
            mirror.os,
            "fstat",
            lambda _: SimpleNamespace(st_mode=0o100600, st_uid=1),
        )
        with pytest.raises(mirror.MirrorError, match="^unsafe_schema_baseline_file$"):
            mirror.load_schema_baseline(config)


@pytest.mark.parametrize("side", ["source", "target", "both"])
def test_unapproved_catalog_changes_fail_even_when_both_endpoints_match(config, side):
    database = FakeDatabase(config)
    query = database.query

    def changed(query_side, sql):
        result = query(query_side, sql)
        if sql == mirror.CATALOG_SQL and (side == "both" or query_side == side):
            result["tables"][0]["constraints"] = ["CHECK (unapproved_column IS NOT NULL)"]
        return result

    database.query = changed
    with pytest.raises(mirror.MirrorError, match="^schema_drift$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


def test_approved_endpoint_deparse_difference_matches_immutable_baseline(config):
    database = FakeDatabase(config)
    query = database.query

    def approved_catalog(query_side, sql):
        result = query(query_side, sql)
        if sql == mirror.CATALOG_SQL:
            # Equivalent representations require explicit operator approval;
            # the runner neither parses SQL nor equates these expressions.
            result["tables"][0]["constraints"] = [
                "CHECK (state = ANY (ARRAY['queued'::character varying]::text[]))"
                if query_side == "source"
                else "CHECK (state = ANY (ARRAY['queued'::character varying::text]))"
            ]
        return result

    database.query = approved_catalog
    source = database.query("source", mirror.CATALOG_SQL)
    target = database.query("target", mirror.CATALOG_SQL)
    document = baseline_document(config, source, target)
    assert document["sourceCatalogSha256"] != document["targetCatalogSha256"]
    config.schema_baseline_file.write_text(json.dumps(document))
    before = config.schema_baseline_file.read_bytes()
    assert mirror.Runner(config, database).cycle() == "0/AF123"
    assert config.schema_baseline_file.read_bytes() == before


def test_catalog_hash_uses_canonical_json_and_excludes_only_top_level_owned():
    first = {"z": ["x"], "owned": True, "a": 1}
    second = {"a": 1, "owned": False, "z": ["x"]}
    expected = hashlib.sha256(b'{"a":1,"z":["x"]}').hexdigest()
    assert mirror.catalog_sha256(first) == mirror.catalog_sha256(second) == expected
    assert mirror.catalog_sha256({**first, "z": ["changed"]}) != expected


@pytest.mark.parametrize(
    ("side", "marker", "response", "code"),
    [
        ("source", "pg_control_system()", None, "invalid_source_identity_response"),
        ("target", "owns_database", [], "invalid_target_identity_response"),
        ("target", "subslotname AS slot", None, "subscription_missing"),
        ("source", "WITH tables AS", None, "invalid_source_catalog_response"),
        ("target", "WITH tables AS", False, "invalid_target_catalog_response"),
        ("source", "pg_current_wal_flush_lsn()", None, "invalid_cutoff"),
    ],
)
def test_missing_or_malformed_query_results_fail_before_enable(
    config, side, marker, response, code
):
    database = FakeDatabase(config)
    query = database.query

    def invalid_response(query_side, sql):
        if query_side == side and marker in sql:
            return response
        return query(query_side, sql)

    database.query = invalid_response
    with pytest.raises(mirror.MirrorError, match=f"^{code}$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


def test_enable_transport_failure_still_disables_possible_committed_enable(config):
    database = FakeDatabase(config)
    query = database.query

    def lose_response(side, sql):
        result = query(side, sql)
        if sql.endswith(" ENABLE"):
            raise mirror.MirrorError("database_transport_failed")
        return result

    database.query = lose_response
    with pytest.raises(mirror.MirrorError, match="^database_transport_failed$"):
        mirror.Runner(config, database).cycle()
    assert not database.enabled
    assert any(sql.endswith(" DISABLE") for _, sql in database.calls)


def test_migration_during_cycle_fails_postflight_after_disabling(config):
    database = FakeDatabase(config)
    query = database.query

    def migrate_during_apply(side, sql):
        result = query(side, sql)
        if "bool_or(r.replay_lsn" in sql:
            database.target_drift = True
        return result

    database.query = migrate_during_apply
    with pytest.raises(mirror.MirrorError, match="^schema_drift$"):
        mirror.Runner(config, database).cycle()
    assert enabled_calls(database)
    assert not database.enabled


def test_timeout_attempts_disable_and_never_uses_receipt_position(config, monkeypatch):
    database = FakeDatabase(config)
    database.applied = False
    # Preflight, before enable, deadline check after first polling attempt.
    clock = iter([0, 0, 2, 2])
    monkeypatch.setattr(mirror.time, "monotonic", lambda: next(clock))
    with pytest.raises(mirror.MirrorError, match="^catch_up_timeout$"):
        mirror.Runner(config, database).cycle()
    assert enabled_calls(database)
    assert not database.enabled
    assert any(sql.endswith(" DISABLE") for _, sql in database.calls)


def test_cleanup_failure_is_reported_instead_of_false_stopped_state(config, monkeypatch):
    database = FakeDatabase(config)
    database.applied = False
    database.fail_disable = True
    clock = iter([0, 0, 2])
    monkeypatch.setattr(mirror.time, "monotonic", lambda: next(clock))
    with pytest.raises(mirror.MirrorError, match="^cleanup_disable_failed$"):
        mirror.Runner(config, database).cycle()
    assert database.enabled


def test_subscriber_disable_on_error_is_failure_with_cleanup(config, monkeypatch):
    database = FakeDatabase(config)
    database.applied = False
    database.disable_on_poll = True
    monkeypatch.setattr(mirror.time, "sleep", lambda _: None)
    with pytest.raises(mirror.MirrorError, match="^subscription_disabled_on_error$"):
        mirror.Runner(config, database).cycle()
    assert not database.enabled


@pytest.mark.parametrize("mode", ["require", "prefer", "disable"])
def test_publisher_tls_cannot_be_downgraded(config, mode):
    database = FakeDatabase(config)
    connection = database.query("target", "subslotname AS slot")["connection_identity"]
    database.subscription_override["connection_identity"] = {**connection, "sslmode": mode}
    with pytest.raises(mirror.MirrorError, match="^unsafe_subscription_connection$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)
    assert not any(sql.endswith(" DISABLE") for _, sql in database.calls)


@pytest.mark.parametrize(
    "change",
    [
        None,
        "postgresql://private-connection",
        {"valid": False},
        {"valid": 1},
        {"hostaddr": "192.0.2.99"},
        {"hostaddr": None},
        {"channel_binding": "prefer"},
        {"sslrootcert": "/untrusted/ca.pem"},
        {"password": "must-not-be-returned"},
        {"unexpected": "duplicate-or-escaped-option"},
    ],
)
def test_identity_helper_requires_exact_valid_nonsecret_metadata(config, change):
    database = FakeDatabase(config)
    original = database.query("target", "subslotname AS slot")["connection_identity"]
    database.subscription_override["connection_identity"] = (
        {**original, **change} if isinstance(change, dict) else change
    )
    with pytest.raises(mirror.MirrorError, match="^unsafe_subscription_connection$"):
        mirror.Runner(config, database).cycle()
    assert not enabled_calls(database)


def test_managed_proxy_backend_ssl_false_uses_strict_client_transport(config, monkeypatch):
    database = FakeDatabase(config)
    database.role_override["tls"] = False
    query = database.query
    transport = mirror.Postgres(config)
    transport.password = "private-target-password"

    def proxy_query(side, sql):
        response = query(side, sql)
        if side == "target" and "owns_database" in sql:
            assert "pg_stat_ssl" not in sql

            def successful_tls_proxy(argv, **kwargs):
                env = kwargs["env"]
                assert env["PGSSLMODE"] == "verify-full"
                assert env["PGSSLROOTCERT"] == "system"
                assert env["PGCHANNELBINDING"] == "require"
                return SimpleNamespace(returncode=0, stdout=json.dumps(response), stderr="")

            monkeypatch.setattr(mirror.subprocess, "run", successful_tls_proxy)
            return transport.query("target", sql)
        return response

    database.query = proxy_query
    assert mirror.Runner(config, database).cycle() == "0/AF123"
    assert not database.enabled
    subscription_sql = next(sql for side, sql in database.calls if "subslotname AS slot" in sql)
    assert "neon_mirror_control.subscription_identity(subname)" in subscription_sql
    assert "subconninfo" not in subscription_sql


def test_psql_uses_environment_names_and_sanitizes_failures(config, monkeypatch):
    database = mirror.Postgres(config)
    database.password = "PRIVATE-password"
    calls = []

    def execute(argv, **kwargs):
        calls.append((argv, kwargs))
        return SimpleNamespace(returncode=1, stdout="PRIVATE-password", stderr="PRIVATE-password")

    monkeypatch.setattr(mirror.subprocess, "run", execute)
    monkeypatch.setenv("PGSERVICE", "untrusted-service")
    with pytest.raises(mirror.MirrorError, match="^database_query_failed$") as error:
        database.query("target", "SELECT 1")
    argv, kwargs = calls[0]
    assert "PRIVATE-password" not in repr(argv)
    assert "PGPASSWORD" in argv and not any("PGPASSWORD=" in arg for arg in argv)
    assert kwargs["env"]["PGPASSWORD"] == "PRIVATE-password"
    assert kwargs["env"]["PGSSLMODE"] == "verify-full"
    assert kwargs["env"]["PGSSLROOTCERT"] == "system"
    assert kwargs["env"]["PGCHANNELBINDING"] == "require"
    assert "PGSERVICE" not in kwargs["env"]
    assert "PRIVATE-password" not in str(error.value)


def test_transport_timeout_does_not_include_connection_or_output(config, monkeypatch):
    def execute(*args, **kwargs):
        raise subprocess.TimeoutExpired(["PRIVATE-password"], 25, output="PRIVATE-password")

    monkeypatch.setattr(mirror.subprocess, "run", execute)
    with pytest.raises(mirror.MirrorError, match="^database_transport_failed$"):
        mirror.Postgres(config).query("target", "SELECT 1")


def test_source_uses_explicit_unix_socket_and_local_admin(config, monkeypatch):
    calls = []

    def execute(argv, **kwargs):
        calls.append((argv, kwargs))
        return SimpleNamespace(returncode=0, stdout="true\n", stderr="")

    monkeypatch.setattr(mirror.subprocess, "run", execute)
    assert mirror.Postgres(config).query("source", "SELECT to_json(true)") is True
    argv, _ = calls[0]
    assert "--host=/var/run/postgresql" in argv
    assert config.source_user in argv and config.source_database in argv


@pytest.mark.parametrize("operation", ["source", "target", "disk"])
def test_docker_is_local_and_ignores_ambient_context_and_config(config, monkeypatch, operation):
    for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS_VERIFY"):
        monkeypatch.setenv(key, "untrusted-remote-or-config")
    configs = []

    def execute(argv, **kwargs):
        assert argv[argv.index("--host") + 1] == "unix:///var/run/docker.sock"
        assert not any(key.startswith("DOCKER") for key in kwargs["env"])
        private = Path(argv[argv.index("--config") + 1])
        assert private.is_dir() and private.stat().st_mode & 0o777 == 0o700
        assert not list(private.iterdir())
        configs.append(private)
        output = "/dev/fixture 10000000 10 9999990 1% /data\n" if operation == "disk" else "true\n"
        return SimpleNamespace(returncode=0, stdout=output, stderr="")

    monkeypatch.setattr(mirror.subprocess, "run", execute)
    database = mirror.Postgres(config)
    if operation == "disk":
        database.disk_guard()
    else:
        assert database.query(operation, "SELECT to_json(true)") is True
    assert configs and all(not path.exists() for path in configs)
    assert mirror.os.environ["DOCKER_CONFIG"] == "untrusted-remote-or-config"


def test_source_disk_guard_checks_data_volume(config, monkeypatch):
    calls = []

    def execute(argv, **kwargs):
        calls.append(argv)
        return SimpleNamespace(returncode=0, stdout="/dev/fixture 100 90 10 90% /data\n")

    monkeypatch.setattr(mirror.subprocess, "run", execute)
    with pytest.raises(mirror.MirrorError, match="^source_disk_low$"):
        mirror.Postgres(config).disk_guard()
    assert 'df -Pk "$PGDATA"' in calls[0][-1]


def test_status_is_atomic_private_and_retains_success_on_failure(tmp_path):
    path = tmp_path / "status.json"
    success = "2026-10-23T10:00:00+00:00"
    mirror.write_status(path, {"status": "success", "lastSuccessAt": success})
    previous = mirror.read_status(path)
    mirror.write_status(path, {**previous, "status": "failure", "code": "schema_drift"})
    assert json.loads(path.read_text())["lastSuccessAt"] == success
    assert path.stat().st_mode & 0o777 == 0o600
    assert list(tmp_path.glob(".neon-mirror-*")) == []


@pytest.mark.parametrize(
    ("age", "state", "expected"),
    [
        (0, "success", True),
        (90, "success", True),
        (91, "success", False),
        (5, "failure", False),
        (-1, "success", False),
    ],
)
def test_health_requires_recent_success(age, state, expected):
    now = datetime(2026, 10, 23, 12, tzinfo=UTC)
    status = {"status": state, "lastSuccessAt": (now - timedelta(minutes=age)).isoformat()}
    assert mirror.healthy(status, now) is expected


def test_health_missing_or_naive_timestamp_is_unhealthy():
    assert not mirror.healthy({})
    assert not mirror.healthy({"status": "success", "lastSuccessAt": "2026-10-23T12:00:00"})


def test_health_mode_never_connects_or_rewrites_status(tmp_path, monkeypatch, capsys):
    path = tmp_path / "status.json"
    mirror.write_status(path, {"status": "success", "lastSuccessAt": mirror.utc_now()})
    original = path.read_bytes()
    monkeypatch.setenv("NEON_MIRROR_STATUS_FILE", str(path))
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "--health"])
    monkeypatch.setattr(mirror.Config, "from_environment", lambda: pytest.fail("must not connect"))
    assert mirror.main() == 0
    assert path.read_bytes() == original
    assert capsys.readouterr().out.strip() == "neon_mirror_healthy"


def test_main_failure_status_does_not_leak_exception_text(config, monkeypatch, capsys):
    mirror.write_status(
        config.status_file, {"status": "success", "lastSuccessAt": mirror.utc_now()}
    )
    previous = mirror.read_status(config.status_file)["lastSuccessAt"]
    monkeypatch.setenv("NEON_MIRROR_STATUS_FILE", str(config.status_file))
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "--run"])
    monkeypatch.setattr(mirror.os, "geteuid", lambda: 0)
    monkeypatch.setattr(mirror, "verify_config_file", lambda: None)
    monkeypatch.setattr(mirror.Config, "from_environment", lambda: config)
    monkeypatch.setattr(mirror.Postgres, "load_password", lambda _: None)

    def fail(_):
        raise RuntimeError("postgresql://owner:PRIVATE-password@private-host/db")

    monkeypatch.setattr(mirror.Runner, "cycle", fail)
    assert mirror.main() == 1
    status = mirror.read_status(config.status_file)
    assert status["lastSuccessAt"] == previous
    assert status["code"] == "unexpected_failure"
    output = capsys.readouterr()
    assert "PRIVATE-password" not in output.err + config.status_file.read_text()
    assert "private-host" not in output.err + config.status_file.read_text()


def test_singleflight_does_not_connect_or_overwrite_other_runner_status(config, monkeypatch):
    mirror.write_status(
        config.status_file, {"status": "success", "lastSuccessAt": mirror.utc_now()}
    )
    original = config.status_file.read_bytes()
    monkeypatch.setenv("NEON_MIRROR_STATUS_FILE", str(config.status_file))
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "--run"])
    monkeypatch.setattr(mirror.os, "geteuid", lambda: 0)
    monkeypatch.setattr(mirror, "verify_config_file", lambda: None)
    monkeypatch.setattr(mirror.Config, "from_environment", lambda: config)

    def busy(*args):
        raise BlockingIOError

    monkeypatch.setattr(mirror.fcntl, "flock", busy)
    monkeypatch.setattr(mirror.Postgres, "load_password", lambda _: pytest.fail("must not connect"))
    assert mirror.main() == 1
    assert config.status_file.read_bytes() == original


@pytest.mark.parametrize(
    ("key", "value", "code"),
    [
        ("NAME", "x;DROP", "invalid_identifier"),
        ("TARGET_HOST", "target-pooler.example.test", "pooled_host_forbidden"),
        ("TIMEOUT_SECONDS", "9000", "invalid_timeout"),
        ("PASSWORD_FILE", "relative-password", "password_path_not_absolute"),
        ("PUBLISHER_ADDRESS", "hostname.example.test", "invalid_publisher_address"),
    ],
)
def test_invalid_configuration_fails_closed(config, monkeypatch, key, value, code):
    keys = {
        "CONTAINER": config.container,
        "SOURCE_DATABASE": config.source_database,
        "SOURCE_USER": config.source_user,
        "SOURCE_SYSTEM_ID": config.source_system_id,
        "PUBLISHER_HOST": config.publisher_host,
        "PUBLISHER_ADDRESS": config.publisher_address,
        "PUBLISHER_PORT": config.publisher_port,
        "PUBLISHER_USER": config.publisher_user,
        "TARGET_HOST": config.target_host,
        "TARGET_DATABASE": config.target_database,
        "TARGET_USER": config.target_user,
        "PASSWORD_FILE": str(config.password_file),
    }
    for name, setting in keys.items():
        monkeypatch.setenv("NEON_MIRROR_" + name, setting)
    monkeypatch.setenv("NEON_MIRROR_" + key, value)
    with pytest.raises(mirror.MirrorError, match=f"^{code}$"):
        mirror.Config.from_environment()


def test_password_rejects_symlink_and_world_readable_file(config, monkeypatch):
    config.password_file.write_text("PRIVATE-password")
    config.password_file.chmod(0o644)
    with pytest.raises(mirror.MirrorError, match="^unsafe_password_file$"):
        mirror.Postgres(config).load_password()
    link = config.password_file.parent / "link"
    link.symlink_to(config.password_file)
    with pytest.raises(OSError):
        mirror.Postgres(replace(config, password_file=link)).load_password()


def test_systemd_is_hourly_utc_bounded_and_uses_private_config():
    root = SCRIPT.parents[1]
    service = (root / "infra/systemd/alphatrade-neon-mirror.service").read_text()
    timer = (root / "infra/systemd/alphatrade-neon-mirror.timer").read_text()
    assert "EnvironmentFile=/etc/ckc-neon-mirror.env" in service
    assert "TimeoutStartSec=15min" in service
    assert "UMask=0077" in service
    assert "OnCalendar=*-*-* *:00:00 UTC" in timer
    assert "Persistent=true" in timer
    assert "password=" not in service.lower() + timer.lower()
