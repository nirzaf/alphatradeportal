"""Safety contracts for publisher orchestration, without privileged side effects."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest


@pytest.fixture
def publisher():
    path = Path(__file__).parents[2] / "scripts/neon-mirror-publisher.py"
    spec = importlib.util.spec_from_file_location("neon_mirror_publisher", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def configuration():
    return {
        "sourceContainer": "alphatrade-db",
        "sourceDatabase": "alphatrade",
        "sourceUser": "alphatrade",
        "publisherRole": "atc_neon_replicator",
        "publisherHostname": "trade.example.com",
        "publisherAddress": "8.8.8.8",
        "publisherPort": 55433,
        "region": "aws-us-east-2",
        "certificateEmail": "operator@example.com",
        "walCap": "1GB",
    }


def test_nat_parser_selects_only_requested_region_and_emits_exact_hosts(publisher):
    document = "| `aws-us-west-2` | 1.1.1.1 |\n| `aws-us-east-2` | 18.117.23.33, 13.58.218.179 |"
    assert publisher.parse_nat_row(document, "aws-us-east-2") == [
        "13.58.218.179/32",
        "18.117.23.33/32",
    ]


@pytest.mark.parametrize(
    "row",
    [
        "",
        "10.0.0.1",
        "127.0.0.1",
        "169.254.1.1",
        "192.0.2.1",
        "224.0.0.1",
        "0.0.0.0/0",
        "13.58.0.0/16",
        "13.58.218.179/32",
        "[link](13.58.218.179)",
        "::1",
        "13.58.218.179, 13.58.218.179",
        ",".join(["13.58.218.179"] * 257),
    ],
)
def test_nat_parser_rejects_private_broad_duplicate_or_unbounded_lists(publisher, row):
    with pytest.raises((publisher.PublisherError, ValueError)):
        publisher.parse_nat_row(f"| `aws-us-east-2` | {row} |", "aws-us-east-2")


def test_nat_parser_rejects_missing_and_ambiguous_region(publisher):
    for doc in ("unrelated", "| aws-us-east-2 | 1.1.1.1 |\n| aws-us-east-2 | 8.8.8.8 |"):
        with pytest.raises(publisher.PublisherError):
            publisher.parse_nat_row(doc, "aws-us-east-2")


def test_hba_preserves_local_but_replaces_public_legacy_trust(publisher):
    original = "local all all trust\nlocal replication all peer\nhost all all 0.0.0.0/0 trust\nhost all all ::/0 trust\n"
    policy = publisher.hba_policy(
        original, "alphatrade", "atc_neon_replicator", ["13.58.218.179/32"], ["172.20.0.0/16"]
    )
    assert "local all all trust\nlocal replication all peer" in policy
    assert "host all all 0.0.0.0/0 trust" not in policy
    assert "hostssl alphatrade atc_neon_replicator 13.58.218.179/32 scram-sha-256" in policy
    assert policy.index("host all atc_neon_replicator 0.0.0.0/0 reject") < policy.index(
        "host all all 172.20.0.0/16 scram-sha-256"
    )
    assert "hostnossl all atc_neon_replicator ::/0 reject" in policy
    assert policy.endswith("host all all 0.0.0.0/0 reject\nhost all all ::/0 reject\n")


@pytest.mark.parametrize(
    "original",
    [
        "include 'other.conf'",
        "include_dir 'hba.d'",
        "local all @userlist trust",
        "mystery all all trust",
        "host all all 0.0.0.0/0 trust",
    ],
)
def test_hba_rejects_unsupported_inherited_policy(publisher, original):
    with pytest.raises(publisher.PublisherError):
        publisher.hba_policy(
            original, "alphatrade", "atc_neon_replicator", ["13.58.218.179/32"], ["172.20.0.0/16"]
        )


@pytest.mark.parametrize("subnet", ["0.0.0.0/0", "10.0.0.0/8", "8.8.8.0/24", "::/0"])
def test_hba_rejects_broad_or_public_internal_network(publisher, subnet):
    with pytest.raises(publisher.PublisherError):
        publisher.hba_policy(
            "local all all trust", "alphatrade", "atc_neon_replicator", [], [subnet]
        )


def test_firewall_scopes_original_destination_and_never_flushes_shared_chains(publisher):
    rules = publisher.firewall_rules("8.8.8.8", 55433, ["13.58.218.179/32"], True).decode()
    assert "-F ATC_NEON_MIRROR\n" in rules
    assert "-F DOCKER-USER" not in rules and "-F FORWARD" not in rules
    assert "--ctdir ORIGINAL --ctorigdst 8.8.8.8 --ctorigdstport 55433" in rules
    assert "--connlimit-above 8 --connlimit-mask 32" in rules
    assert "--connlimit-above 12 --connlimit-mask 0" in rules
    assert "-A ATC_NEON_MIRROR -s 13.58.218.179/32 -j ACCEPT" in rules
    assert rules.endswith("-j ATC_NEON_MIRROR\nCOMMIT\n")
    closed = publisher.firewall_rules("8.8.8.8", 55433, [], False).decode()
    assert "ACCEPT" not in closed and "-I DOCKER-USER" not in closed


def test_firewall_retests_atomic_restore_and_accepts_normalized_option_order(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    existing = b"-A DOCKER-USER -p tcp -m conntrack --ctorigdst 8.8.8.8 --ctorigdstport 55433 --ctdir ORIGINAL -j ATC_NEON_MIRROR\n"
    runner = Mock(side_effect=[existing, b"", b""])
    monkeypatch.setattr(publisher, "run", runner)
    instance.firewall(["13.58.218.179/32"])
    assert runner.call_args_list[1].args[0][-1] == "--test"
    assert runner.call_args_list[1].args[1] == runner.call_args_list[2].args[1]
    assert b"-I DOCKER-USER" not in runner.call_args_list[2].args[1]


def test_firewall_rejects_changed_scope_without_mutation(publisher, tmp_path, monkeypatch):
    runner = Mock(return_value=b"-A DOCKER-USER -p tcp --dport 5432 -j ATC_NEON_MIRROR\n")
    monkeypatch.setattr(publisher, "run", runner)
    with pytest.raises(publisher.PublisherError):
        publisher.Publisher(configuration(), tmp_path).firewall([])
    assert runner.call_count == 1


def recovery_fixture(publisher):
    now = datetime.now(UTC)
    date = now.isoformat()
    reports = {
        "postgres-last-success.json": {
            "status": "success",
            "completedAt": date,
            "sha256": "a" * 64,
        },
        "rustfs-last-success.json": {
            "status": "success",
            "completedAt": date,
            "manifestSha256": "b" * 64,
        },
        "verification-last-success.json": {
            "status": "success",
            "completedAt": date,
            "manifestSha256": "b" * 64,
        },
        "media-reference-last-success.json": {
            "status": "success",
            "completedAt": date,
            "manifestSha256": "b" * 64,
        },
    }
    point = {
        "schemaVersion": 2,
        "status": "verified",
        "evidenceScope": "release_checkpoint",
        "recoveryPointId": now.strftime("RP-%Y%m%d-%H%M%S"),
        "applicationReleaseSha": "c" * 40,
        "createdAt": date,
        "database": {"completedAt": date, "checksum": "a" * 64, "archiveAvailable": True},
        "media": {"completedAt": date, "manifestChecksum": "b" * 64, "appendPreserving": True},
        "verification": {
            "backupCompletedAt": date,
            "mediaReferencesCompletedAt": date,
            "manifestSha256": "b" * 64,
            "mediaReferencesManifestSha256": "b" * 64,
        },
        "checksums": {
            "databaseMetadata": hashlib.sha256(
                json.dumps(
                    reports["postgres-last-success.json"],
                    sort_keys=True,
                    separators=(",", ":"),
                    ensure_ascii=True,
                ).encode()
            ).hexdigest(),
            "mediaMetadata": hashlib.sha256(
                json.dumps(
                    reports["rustfs-last-success.json"],
                    sort_keys=True,
                    separators=(",", ":"),
                    ensure_ascii=True,
                ).encode()
            ).hexdigest(),
        },
    }
    return point, reports, now


def test_recovery_requires_fresh_exact_release_and_verified_metadata(publisher):
    point, reports, now = recovery_fixture(publisher)
    publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now)
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "d" * 40, "c" * 40, now)
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now + timedelta(hours=2))
    reports["postgres-last-success.json"]["sha256"] = "e" * 64
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now)


def test_recovery_requires_release_scope_and_matching_media_lineage(publisher):
    point, reports, now = recovery_fixture(publisher)
    point["evidenceScope"] = "routine_backup"
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now)
    point["evidenceScope"] = "release_checkpoint"
    reports["media-reference-last-success.json"]["manifestSha256"] = "f" * 64
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now)


def test_recovery_rejects_verification_report_timestamp_mismatch(publisher):
    point, reports, now = recovery_fixture(publisher)
    reports["verification-last-success.json"]["completedAt"] = (
        now - timedelta(seconds=1)
    ).isoformat()
    with pytest.raises(publisher.PublisherError):
        publisher.verify_recovery(point, reports, "c" * 40, "c" * 40, now)


def test_prepare_validates_certificate_before_persisting_allowlist(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    order = []
    monkeypatch.setattr(
        publisher,
        "fetch_allowlist",
        lambda region: order.append("fetch") or {"addresses": ["13.58.218.179/32"]},
    )
    monkeypatch.setattr(instance, "obtain_certificate", lambda: order.append("obtain"))
    monkeypatch.setattr(
        instance,
        "verify_certificate",
        lambda: order.append("verify") or (b"cert", b"key", "f" * 64),
    )
    monkeypatch.setattr(publisher, "atomic_write", lambda path, value: order.append("write"))
    instance.prepare()
    assert order == ["fetch", "obtain", "verify", "write"]


def test_prepare_bad_certificate_does_not_stage_success(publisher, tmp_path, monkeypatch):
    instance = publisher.Publisher(configuration(), tmp_path)
    monkeypatch.setattr(publisher, "fetch_allowlist", lambda region: {"addresses": []})
    monkeypatch.setattr(instance, "obtain_certificate", lambda: None)
    monkeypatch.setattr(
        instance,
        "verify_certificate",
        Mock(side_effect=publisher.PublisherError("untrusted_certificate")),
    )
    writer = Mock()
    monkeypatch.setattr(publisher, "atomic_write", writer)
    with pytest.raises(publisher.PublisherError):
        instance.prepare()
    writer.assert_not_called()


def test_activation_recovery_gate_precedes_every_mutation(publisher, tmp_path, monkeypatch):
    instance = publisher.Publisher(configuration(), tmp_path)
    gate = Mock(side_effect=publisher.PublisherError("recovery_not_fresh"))
    monkeypatch.setattr(instance, "recovery", gate)
    operations = Mock()
    monkeypatch.setattr(instance, "firewall", operations)
    monkeypatch.setattr(instance, "discover", operations)
    with pytest.raises(publisher.PublisherError):
        instance.activate(SimpleNamespace())
    gate.assert_called_once()
    operations.assert_not_called()


def test_refresh_error_closes_only_publisher_boundary(publisher, tmp_path, monkeypatch):
    instance = publisher.Publisher(configuration(), tmp_path)
    instance.pgdata = "/var/lib/postgresql/18/docker"
    monkeypatch.setattr(
        publisher,
        "private_file",
        lambda path, *args: publisher.encoded(
            {"config": configuration(), "pgdata": instance.pgdata}
        ),
    )
    monkeypatch.setattr(instance, "discover", lambda: (instance.pgdata, ["172.20.0.0/16"]))
    monkeypatch.setattr(
        instance, "prepare", Mock(side_effect=publisher.PublisherError("certificate_invalid"))
    )
    monkeypatch.setattr(instance, "sql", lambda query: None)
    firewall = Mock()
    monkeypatch.setattr(instance, "firewall", firewall)
    with pytest.raises(publisher.PublisherError):
        instance.refresh()
    firewall.assert_called_once_with([])


def test_compose_command_only_points_at_expected_root_override(publisher, tmp_path, monkeypatch):
    monkeypatch.setattr(publisher, "APP", tmp_path)
    instance = publisher.Publisher(configuration(), tmp_path / "root")
    command = instance.compose()
    assert "-p" in command and command[command.index("-p") + 1] == "ckc"
    assert command[-1] == str(tmp_path / "root/compose.yml")
    assert "l4l" not in " ".join(command)
    assert "volumes:" not in publisher.COMPOSE and "ports: !override" in publisher.COMPOSE


def test_activation_orders_closed_firewall_tls_and_readiness_before_public_access(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    instance.source_address = "172.20.0.2"
    instance.pgdata = "/var/lib/postgresql/18/docker"
    order = []
    config_hash = hashlib.sha256(publisher.encoded(configuration())).hexdigest()
    evidence = {
        "region": "aws-us-east-2",
        "configSha256": config_hash,
        "fetchedAt": datetime.now(UTC).isoformat(),
        "addresses": ["13.58.218.179/32"],
        "certificateSha256": "f" * 64,
    }
    monkeypatch.setattr(
        instance, "recovery", lambda args: order.append("recovery") or "RP-20260101-000000"
    )
    monkeypatch.setattr(publisher, "private_file", lambda path, *args: publisher.encoded(evidence))
    monkeypatch.setattr(
        instance,
        "verify_certificate",
        lambda: order.append("cert-verify") or (b"cert", b"key", "f" * 64),
    )
    monkeypatch.setattr(instance, "discover", lambda: (instance.pgdata, ["172.20.0.0/16"]))
    monkeypatch.setattr(
        instance,
        "sql",
        lambda query: instance.pgdata + "/pg_hba.conf" if query == "SHOW hba_file" else "t",
    )
    monkeypatch.setattr(instance, "policy", lambda *args: "local all all trust\n")
    monkeypatch.setattr(instance, "scope", lambda *args: {"image": "synthetic", "mounts": []})
    monkeypatch.setattr(
        instance, "owned_values", lambda: {key: "original" for key in publisher.OWNED_SETTINGS}
    )
    monkeypatch.setattr(publisher, "private_directory", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        publisher,
        "atomic_write",
        lambda path, data: order.append("port-map" if path.name == "compose.yml" else "write"),
    )
    monkeypatch.setattr(
        instance, "firewall", lambda addresses: order.append("open" if addresses else "closed")
    )
    monkeypatch.setattr(
        instance,
        "container_write",
        lambda path, data: order.append("key-copy" if path.endswith(".key") else "container-write"),
    )
    monkeypatch.setattr(instance, "check_hba", lambda: order.append("hba-valid"))
    monkeypatch.setattr(instance, "install_boot_guard", lambda: order.append("boot-guard"))
    monkeypatch.setattr(instance, "install_refresh", lambda: order.append("install-refresh"))

    def runner(args, *rest, **kwargs):
        if "up" in args:
            assert args[-1] == "db"
            assert "--no-deps" in args and "--force-recreate" in args
            order.append("db-recreate")
        if args[:2] == ["openssl", "s_client"]:
            assert "-verify_return_error" in args
            order.append("tls-live-verify")
        return (
            b"# private configuration preimage\n"
            if args[-1].endswith("auto.conf")
            else b"local all all trust\n"
        )

    monkeypatch.setattr(publisher, "run", runner)
    instance.activate(SimpleNamespace(expected_sha="c" * 40))
    assert order.index("recovery") < order.index("closed")
    assert order.index("closed") < order.index("boot-guard") < order.index("port-map")
    assert order.index("cert-verify") < order.index("key-copy") < order.index("port-map")
    assert (
        order.index("closed")
        < order.index("db-recreate")
        < order.index("tls-live-verify")
        < order.index("open")
    )


def test_certificate_verification_checks_hostname_trust_expiry_and_key_pair(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    cert, chain, key = (tmp_path / name for name in ("cert.pem", "chain.pem", "key.pem"))
    cert.write_bytes(b"cert")
    chain.write_bytes(b"chain")
    monkeypatch.setattr(instance, "certificate_paths", lambda: (cert, chain, key))
    monkeypatch.setattr(publisher, "private_file", lambda path, *args: b"synthetic-key")
    calls = []

    def command(args):
        calls.append(args)
        if "subjectAltName" in args:
            return b"DNS:trade.example.com"
        if "-pubout" in args or "-pubkey" in args:
            return b"same-public-key"
        return b""

    monkeypatch.setattr(publisher, "run", command)
    certificate, secret, _ = instance.verify_certificate()
    assert certificate == b"certchain" and secret == b"synthetic-key"
    assert any(
        command[:2] == ["openssl", "verify"] and "-untrusted" in command for command in calls
    )
    assert any("-checkend" in command and "604800" in command for command in calls)
    monkeypatch.setattr(publisher, "run", lambda args: b"DNS:wrong.example.com")
    with pytest.raises(publisher.PublisherError, match="certificate_hostname_mismatch"):
        instance.verify_certificate()


def test_failed_firewall_syntax_test_never_applies_rules(publisher, tmp_path, monkeypatch):
    runner = Mock(side_effect=[b"", publisher.PublisherError("command_failed")])
    monkeypatch.setattr(publisher, "run", runner)
    with pytest.raises(publisher.PublisherError):
        publisher.Publisher(configuration(), tmp_path).firewall([])
    assert runner.call_count == 2
    assert runner.call_args_list[-1].args[0][-1] == "--test"


def test_http01_preflight_and_pinned_certbot_webroot_no_nginx_restart(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    instance.webroot = tmp_path / "webroot"
    monkeypatch.setattr(publisher.secrets, "token_hex", lambda size: "fixture-token")
    response = Mock()
    response.read.return_value = b"fixture-token"

    class Context:
        def __enter__(self):
            return response

        def __exit__(self, *args):
            return False

    requests = []

    def open_probe(request, **kwargs):
        requests.append(request)
        return Context()

    monkeypatch.setattr(publisher.urllib.request, "urlopen", open_probe)
    monkeypatch.setattr(
        publisher,
        "private_directory",
        lambda path, **kwargs: path.mkdir(mode=0o700, parents=True, exist_ok=True),
    )
    runner = Mock(return_value=b"")
    monkeypatch.setattr(publisher, "run", runner)
    instance.obtain_certificate()
    command = runner.call_args.args[0]
    assert requests[0].get_header("User-agent") == publisher.PROBE_USER_AGENT
    assert (
        publisher.CERTBOT_IMAGE.startswith("certbot/certbot:v2.11.0@sha256:")
        and publisher.CERTBOT_IMAGE in command
    )
    assert "--webroot" in command and "--keep-until-expiring" in command
    assert "--standalone" not in command and "stop" not in command and "nginx" not in command
    assert not (instance.webroot / ".well-known/acme-challenge/fixture-token").exists()
    response.read.return_value = b"wrong-routing"
    runner.reset_mock()
    with pytest.raises(publisher.PublisherError, match="http01_route_unreachable"):
        instance.obtain_certificate()
    runner.assert_not_called()


def test_configuration_rollback_restores_only_owned_preimage_and_retains_current_other_keys(
    publisher,
):
    preimage = b"# original\nwal_level = 'replica'\nssl = 'off'\nwork_mem = '4MB'\n"
    current = b"# current\nwal_level = 'logical'\nssl = 'on'\nssl_key_file = '/new/key'\nwork_mem = '64MB'\nmy_extension.value = 'new-current-value'\n"
    restored = publisher.restore_owned_settings(preimage, current)
    assert (
        restored
        == b"# current\nwork_mem = '64MB'\nmy_extension.value = 'new-current-value'\nwal_level = 'replica'\nssl = 'off'\n"
    )
    assert len(publisher.OWNED_SETTINGS) == 7


@pytest.mark.parametrize(
    "invalid", [b"include 'other.conf'\n", b"ssl = 'unterminated\n", b"ssl = 'multi\nline'\n"]
)
def test_rollback_does_not_guess_at_unsupported_auto_configuration(publisher, invalid):
    with pytest.raises(publisher.PublisherError, match="unsupported_auto_configuration"):
        publisher.restore_owned_settings(invalid, b"ssl = 'on'\n")


def test_failed_db_restart_restores_private_configuration_and_original_readiness(
    publisher, tmp_path, monkeypatch
):
    config = configuration()
    instance = publisher.Publisher(config, tmp_path)
    instance.pgdata = "/var/lib/postgresql/18/docker"
    original = b"# original auto.conf\nwal_level = 'replica'\nssl = 'off'\nwork_mem = '4MB'\n"
    state = {"auto": original, "running": True, "restarts": 0}
    order = []
    system_id = "1234567890123456789"
    scope = {
        "image": "sha256:" + "a" * 64,
        "mounts": [
            {
                "Type": "volume",
                "Name": "fixture",
                "Source": "/fixture",
                "Destination": "/var/lib/postgresql",
                "RW": True,
            }
        ],
    }
    evidence = {
        "region": config["region"],
        "configSha256": hashlib.sha256(publisher.encoded(config)).hexdigest(),
        "fetchedAt": datetime.now(UTC).isoformat(),
        "addresses": ["13.58.218.179/32"],
        "certificateSha256": "f" * 64,
    }
    publisher.atomic_write(instance.allowlist, publisher.encoded(evidence))
    monkeypatch.setattr(publisher, "private_file", lambda path, *args: path.read_bytes())
    monkeypatch.setattr(
        publisher,
        "private_directory",
        lambda path, **kwargs: path.mkdir(mode=0o700, parents=True, exist_ok=True),
    )
    monkeypatch.setattr(instance, "recovery", lambda args: "RP-20260101-000000")
    monkeypatch.setattr(instance, "verify_certificate", lambda: (b"cert", b"key", "f" * 64))
    monkeypatch.setattr(instance, "discover", lambda: (instance.pgdata, ["172.20.0.0/16"]))
    monkeypatch.setattr(instance, "scope", lambda *args: scope)
    monkeypatch.setattr(instance, "policy", lambda *args: "local all all trust\n")
    monkeypatch.setattr(instance, "install_boot_guard", lambda: order.append("boot-guard"))
    monkeypatch.setattr(instance, "container_write", lambda *args: None)
    monkeypatch.setattr(instance, "check_hba", lambda: None)
    monkeypatch.setattr(
        instance, "firewall", lambda addresses: order.append("DROP" if not addresses else "ACCEPT")
    )

    def owned_values():
        require_restored = (
            b"ssl = 'off'\n" in state["auto"] and b"ssl = 'on'\n" not in state["auto"]
        )
        assert require_restored
        return {key: "original" for key in publisher.OWNED_SETTINGS}

    monkeypatch.setattr(instance, "owned_values", owned_values)

    def sql(query):
        if query == "SHOW hba_file":
            return instance.pgdata + "/pg_hba.conf"
        if query.startswith("ALTER SYSTEM"):
            match = re.fullmatch(r"ALTER SYSTEM SET (\w+) = '([^']*)'", query)
            state["auto"] += f"{match.group(1)} = '{match.group(2)}'\n".encode()
            return ""
        if query == "SELECT system_identifier FROM pg_control_system()":
            assert state["running"]
            return system_id
        if query == "SELECT 1":
            assert state["running"]
            order.append("original-ready")
            return "1"
        return "t"

    monkeypatch.setattr(instance, "sql", sql)

    def runner(args, data=None, **kwargs):
        if "up" in args:
            state["restarts"] += 1
            if state["restarts"] == 1:
                state["running"] = False
                state["auto"] = state["auto"].replace(b"work_mem = '4MB'", b"work_mem = '64MB'")
                order.append("restart-failed")
                raise publisher.PublisherError("command_failed")
            assert (
                str(tmp_path / "compose.yml") not in args
                and str(tmp_path / "compose.env") not in args
            )
            assert args[-1] == "db" and "--no-deps" in args
            state["running"] = True
            order.append("original-restart")
        elif "stop" in args:
            assert args[-1] == "db"
            state["running"] = False
            order.append("db-stop")
        elif "pg_controldata" in args:
            return f"Database system identifier: {system_id}\n".encode()
        elif "cat" in args:
            if args[-1].endswith("auto.conf"):
                return state["auto"]
            return b"local all all trust\n"
        elif data is not None and args[-2:] == [
            "restore",
            instance.pgdata + "/postgresql.auto.conf",
        ]:
            assert not state["running"]
            state["auto"] = data
            order.append("configuration-restored")
        return b""

    monkeypatch.setattr(publisher, "run", runner)
    with pytest.raises(
        publisher.PublisherError, match="^activation_failed_configuration_restored$"
    ):
        instance.activate(SimpleNamespace(expected_sha="c" * 40))
    assert state["running"] and state["restarts"] == 2
    assert (
        state["auto"]
        == b"# original auto.conf\nwork_mem = '64MB'\nwal_level = 'replica'\nssl = 'off'\n"
    )
    assert not (tmp_path / "compose.yml").exists() and not (tmp_path / "compose.env").exists()
    assert (tmp_path / "rollback/postgresql.auto.conf").read_bytes() == original
    assert json.loads((tmp_path / "rollback/restoration.json").read_bytes())["status"] == "restored"
    assert (
        order.index("restart-failed")
        < order.index("db-stop")
        < order.index("configuration-restored")
        < order.index("original-restart")
        < order.index("original-ready")
    )
    assert "ACCEPT" not in order


def test_rollback_failure_is_reported_without_false_readiness(publisher, tmp_path, monkeypatch):
    instance = publisher.Publisher(configuration(), tmp_path)
    (tmp_path / "rollback").mkdir()
    monkeypatch.setattr(instance, "firewall", lambda addresses: None)
    monkeypatch.setattr(publisher, "run", lambda *args, **kwargs: b"")
    monkeypatch.setattr(
        instance,
        "restore_auto_configuration",
        Mock(side_effect=publisher.PublisherError("rollback_cluster_identity_changed")),
    )
    with pytest.raises(
        publisher.PublisherError, match="activation_failed_configuration_restore_failed"
    ):
        instance.rollback_configuration({"sourceSystemId": "original-cluster"})
    assert json.loads((tmp_path / "rollback/restoration.json").read_bytes())["status"] == "failed"


def test_rollback_preserves_port_file_changed_by_another_operator(publisher, tmp_path, monkeypatch):
    instance = publisher.Publisher(configuration(), tmp_path)
    (tmp_path / "rollback").mkdir()
    path = tmp_path / "compose.env"
    instance.created_files[path] = b"our-values"
    path.write_bytes(b"operator-changed-values")
    monkeypatch.setattr(publisher, "private_file", lambda path, *args: path.read_bytes())
    monkeypatch.setattr(instance, "firewall", lambda addresses: None)
    monkeypatch.setattr(publisher, "run", lambda *args, **kwargs: b"")
    monkeypatch.setattr(instance, "restore_auto_configuration", lambda *args: None)
    monkeypatch.setattr(
        instance, "sql", lambda query: "original" if "system_identifier" in query else "1"
    )
    monkeypatch.setattr(instance, "owned_values", lambda: {})
    monkeypatch.setattr(instance, "scope", lambda: {})
    with pytest.raises(
        publisher.PublisherError, match="activation_failed_configuration_restore_failed"
    ):
        instance.rollback_configuration(
            {"sourceSystemId": "original", "ownedValues": {}, "scope": {}}
        )
    assert path.read_bytes() == b"operator-changed-values"


def test_administrative_sql_uses_clean_container_environment_and_explicit_socket(
    publisher, tmp_path, monkeypatch
):
    runner = Mock(return_value=b"1\n")
    monkeypatch.setattr(publisher, "run", runner)
    assert publisher.Publisher(configuration(), tmp_path).sql("SELECT 1") == "1"
    command = runner.call_args.args[0]
    assert "env" in command and "-i" in command[command.index("env") + 1 :]
    assert "--host=/var/run/postgresql" in command and "--port=5432" in command
    assert "-X" in command and "-w" in command
    assert runner.call_args.args[1] == b"SELECT 1"


def test_configuration_recovery_refuses_different_volume_or_image_before_read_or_write(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    runner = Mock(return_value=b"")
    monkeypatch.setattr(publisher, "run", runner)
    monkeypatch.setattr(instance, "scope", lambda name: {"image": "changed-image"})
    with pytest.raises(publisher.PublisherError, match="rollback_image_or_mount_scope_changed"):
        instance.restore_auto_configuration({"scope": {"image": "original-image"}})
    commands = [call.args[0] for call in runner.call_args_list]
    assert len(commands) == 2
    assert "--rm" in commands[0] and "--no-deps" in commands[0] and "--entrypoint" in commands[0]
    assert "--service-ports" not in commands[0] and commands[0][-3:] == ["db", "-ec", "sleep 300"]
    assert commands[1][:3] == ["docker", "rm", "-f"]
    assert all(len(call.args) == 1 for call in runner.call_args_list)


def cached_firewall_evidence(publisher, config):
    state = {"config": config, "certificateSha256": "c" * 64}
    evidence = {
        "source": publisher.REGIONS_URL,
        "region": config["region"],
        "configSha256": hashlib.sha256(publisher.encoded(config)).hexdigest(),
        "documentSha256": "d" * 64,
        "certificateSha256": "c" * 64,
        "fetchedAt": datetime.now(UTC).isoformat(),
        "addresses": ["13.58.218.179/32", "18.117.23.33/32"],
    }
    return state, evidence


def test_pre_daemon_restoration_creates_missing_user_chain_without_docker_or_network(
    publisher, tmp_path, monkeypatch
):
    config = configuration()
    instance = publisher.Publisher(config, tmp_path)
    state, evidence = cached_firewall_evidence(publisher, config)
    monkeypatch.setattr(
        publisher,
        "private_file",
        lambda path, *args: publisher.encoded(state if path == instance.state else evidence),
    )
    runner = Mock(side_effect=[b"-P INPUT ACCEPT\n-P FORWARD ACCEPT\n-P OUTPUT ACCEPT\n", b"", b""])
    monkeypatch.setattr(publisher, "run", runner)
    monkeypatch.setattr(
        publisher, "fetch_allowlist", Mock(side_effect=AssertionError("boot must be offline"))
    )
    monkeypatch.setattr(
        instance,
        "discover",
        Mock(side_effect=AssertionError("Docker unavailable during pre-start")),
    )
    assert instance.restore_firewall() == "regional_allowlist"
    commands = [call.args[0] for call in runner.call_args_list]
    assert commands == [
        ["iptables", "-w", "5", "-S"],
        ["iptables-restore", "--wait", "5", "--noflush", "--test"],
        ["iptables-restore", "--wait", "5", "--noflush"],
    ]
    rules = runner.call_args_list[-1].args[1]
    assert b":DOCKER-USER - [0:0]" in rules
    assert b"-F DOCKER-USER" not in rules and b"-F FORWARD" not in rules
    assert b"--ctorigdst 8.8.8.8 --ctorigdstport 55433" in rules
    assert rules.count(b"-j ACCEPT") == 2


@pytest.mark.parametrize(
    "problem",
    [
        "missing",
        "stale",
        "future",
        "different-config",
        "different-region",
        "broad-address",
        "duplicate",
        "different-certificate",
    ],
)
def test_pre_daemon_bad_cached_evidence_installs_drop_only(
    publisher, tmp_path, monkeypatch, problem
):
    config = configuration()
    instance = publisher.Publisher(config, tmp_path)
    state, evidence = cached_firewall_evidence(publisher, config)
    if problem == "stale":
        evidence["fetchedAt"] = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    if problem == "future":
        evidence["fetchedAt"] = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    if problem == "different-config":
        state["config"] = {}
    if problem == "different-region":
        evidence["region"] = "aws-us-west-2"
    if problem == "broad-address":
        evidence["addresses"] = ["0.0.0.0/0"]
    if problem == "duplicate":
        evidence["addresses"] = ["13.58.218.179/32"] * 2
    if problem == "different-certificate":
        state["certificateSha256"] = "e" * 64

    def cached(path, *args):
        if problem == "missing":
            raise FileNotFoundError
        return publisher.encoded(state if path == instance.state else evidence)

    monkeypatch.setattr(publisher, "private_file", cached)
    runner = Mock(side_effect=[b"-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n", b"", b""])
    monkeypatch.setattr(publisher, "run", runner)
    assert instance.restore_firewall() == "drop_only"
    rules = runner.call_args_list[-1].args[1]
    assert b"ACCEPT" not in rules and b"-A ATC_NEON_MIRROR -j DROP" in rules
    assert b":DOCKER-USER" not in rules and b"-F DOCKER-USER" not in rules


def test_boot_guard_is_stable_private_digest_checked_and_installed_without_restart(
    publisher, tmp_path, monkeypatch
):
    instance = publisher.Publisher(configuration(), tmp_path)
    directory = tmp_path / "systemd-dropin"
    monkeypatch.setattr(publisher, "DOCKER_DROPIN_DIRECTORY", directory)
    real_lstat = Path.lstat

    def directory_owned_by_root(path):
        info = real_lstat(path)
        return SimpleNamespace(st_mode=info.st_mode, st_uid=0) if path == directory else info

    monkeypatch.setattr(Path, "lstat", directory_owned_by_root)
    monkeypatch.setattr(publisher, "private_file", lambda path, *args: path.read_bytes())
    runner = Mock(return_value=b"")
    monkeypatch.setattr(publisher, "run", runner)
    instance.install_boot_guard()
    runtime = tmp_path / "publisher-runtime.py"
    digest = tmp_path / "publisher-runtime.sha256"
    assert runtime.read_bytes() == Path(publisher.__file__).read_bytes()
    assert digest.read_text().strip() == hashlib.sha256(runtime.read_bytes()).hexdigest()
    assert runtime.stat().st_mode & 0o777 == 0o600
    assert digest.stat().st_mode & 0o777 == 0o600
    dropin = (directory / "90-alphatrade-neon-publisher.conf").read_text()
    assert f"ExecStartPre=/usr/bin/python3 {runtime} --restore-firewall" in dropin
    assert "/opt/ckc/scripts" not in dropin and "After=netfilter-persistent.service" in dropin
    assert "ExecStartPre=\n" not in dropin  # Do not reset existing Docker hooks.
    assert runner.call_args_list[0].args[0] == ["systemctl", "daemon-reload"]
    assert all(
        "restart" not in call.args[0] and "start" not in call.args[0]
        for call in runner.call_args_list
    )
    instance.verify_runtime()
    runtime.write_bytes(b"changed-code")
    with pytest.raises(publisher.PublisherError, match="publisher_runtime_checksum_mismatch"):
        instance.verify_runtime()


def test_pre_daemon_main_does_not_acquire_runner_lock_or_prepare_docker_client(
    publisher, tmp_path, monkeypatch
):
    import sys

    monkeypatch.setattr(sys, "argv", ["publisher-runtime.py", "--restore-firewall"])
    monkeypatch.setattr(publisher.os, "geteuid", lambda: 0)
    monkeypatch.setattr(publisher, "config_from", lambda path: configuration())
    monkeypatch.setattr(publisher.Publisher, "verify_runtime", lambda self: None)
    restore = Mock(return_value="drop_only")
    monkeypatch.setattr(publisher.Publisher, "restore_firewall", restore)
    forbidden = Mock(side_effect=AssertionError("must not wait on a Docker-dependent job"))
    monkeypatch.setattr(publisher.os, "open", forbidden)
    monkeypatch.setattr(publisher, "private_directory", forbidden)
    assert publisher.main() == 0
    restore.assert_called_once()
    forbidden.assert_not_called()


@pytest.mark.parametrize("client", ["172.20.0.12", "172.20.0.12/32", "::1", "::1/128"])
def test_existing_private_clients_accept_postgres_inet_host_masks(
    publisher, tmp_path, monkeypatch, client
):
    instance = publisher.Publisher(configuration(), tmp_path)
    monkeypatch.setattr(instance, "sql", lambda query: client)
    policy = instance.policy(["13.58.218.179/32"], "local all all trust\n", ["172.20.0.0/16"])
    assert "host all all 172.20.0.0/16 scram-sha-256" in policy
    assert "hostssl alphatrade atc_neon_replicator 13.58.218.179/32 scram-sha-256" in policy


@pytest.mark.parametrize("client", ["8.8.8.8/32", "8.8.8.8/0", "172.21.0.12/32"])
def test_existing_client_mask_cannot_expand_permitted_network(
    publisher, tmp_path, monkeypatch, client
):
    instance = publisher.Publisher(configuration(), tmp_path)
    monkeypatch.setattr(instance, "sql", lambda query: client)
    with pytest.raises(publisher.PublisherError, match="unapproved_existing_database_client"):
        instance.policy(["13.58.218.179/32"], "local all all trust\n", ["172.20.0.0/16"])
