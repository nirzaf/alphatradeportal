"""Safety and fail-closed checks for the non-authorizing 074 rehearsal."""

from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from scripts import recovery_preservation_070_to_073 as preservation
from scripts import recovery_release_plan as policy

ROOT = Path(__file__).parents[2]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load("recovery_runtime_074", "recovery-forward-runtime-058-to-074.py")
probe = load("recovery_probe_074", "recovery-forward-probe-058-to-074.py")


def test_code_provenance_detects_changed_or_missing_transitive_helper(monkeypatch, tmp_path):
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in runner.RUNNER_CODE_FILES:
        (scripts / name).write_text("original " + name)
    monkeypatch.setattr(runner, "ROOT", tmp_path)
    initial = runner.runner_code_hashes()
    assert len(initial) == 9
    helper = scripts / "recovery_preservation_070_to_073.py"
    helper.write_text("changed helper")
    assert runner.runner_code_hashes() != initial
    helper.unlink()
    with pytest.raises(FileNotFoundError):
        runner.runner_code_hashes()


def database_facts():
    project = "recovery-rehearsal-" + "1" * 16
    network = project + "-net"
    container_id = "2" * 64
    image_id = "sha256:" + "3" * 64
    network_facts = {
        "Name": network,
        "Internal": True,
        "Labels": {"alphatrade.rehearsal": project},
        "Containers": {container_id: {}},
    }
    container_facts = {
        "Id": container_id,
        "Name": "/" + project + "-db",
        "Image": image_id,
        "State": {"Running": True},
        "Config": {
            "Labels": {
                "alphatrade.rehearsal": project,
                "com.docker.compose.project": project,
            },
            "Env": [
                "POSTGRES_DB=forward_test",
                "POSTGRES_USER=rehearsal",
                "POSTGRES_PASSWORD=" + "4" * 32,
            ],
        },
        "HostConfig": {"Tmpfs": {"/var/lib/postgresql": ""}},
        "NetworkSettings": {"Networks": {network: {"Aliases": ["test-db"]}}, "Ports": {}},
        "Mounts": [],
    }
    return project, image_id, network_facts, container_facts


def test_disposable_database_must_match_all_owned_identity_facts(monkeypatch):
    project, image_id, net, db = database_facts()
    monkeypatch.setattr(
        runner,
        "command",
        lambda *args, **kwargs: json.dumps([net if args[1] == "network" else db]).encode(),
    )
    container_id, network, password = runner.validate_owned_database(project, image_id)
    assert container_id == db["Id"]
    assert network == net["Name"]
    assert password == "4" * 32


@pytest.mark.parametrize(
    "damage",
    [
        "project",
        "database_id",
        "database_image",
        "wrong_label",
        "unowned_network",
        "public_network",
        "unexpected_peer",
        "other_network",
        "wrong_alias",
        "published_port",
        "bind_mount",
        "persistent_volume",
        "not_tmpfs",
        "wrong_database",
        "wrong_user",
        "bad_password",
    ],
)
def test_disposable_database_guard_rejects_any_changed_fact(monkeypatch, damage):
    project, image_id, net, db = database_facts()
    if damage == "project":
        project = "production"
    elif damage == "database_id":
        db["Id"] = "bad"
    elif damage == "database_image":
        db["Image"] = "sha256:" + "5" * 64
    elif damage == "wrong_label":
        db["Config"]["Labels"]["alphatrade.rehearsal"] = "other"
    elif damage == "unowned_network":
        net["Labels"]["alphatrade.rehearsal"] = "other"
    elif damage == "public_network":
        net["Internal"] = False
    elif damage == "unexpected_peer":
        net["Containers"]["5" * 64] = {}
    elif damage == "other_network":
        db["NetworkSettings"]["Networks"]["other"] = {}
    elif damage == "wrong_alias":
        db["NetworkSettings"]["Networks"][net["Name"]]["Aliases"] = ["other"]
    elif damage == "published_port":
        db["NetworkSettings"]["Ports"] = {"5432/tcp": [{"HostIp": "127.0.0.1"}]}
    elif damage == "bind_mount":
        db["HostConfig"]["Binds"] = ["host:/var/lib/postgresql"]
    elif damage == "persistent_volume":
        db["Mounts"] = [{"Type": "volume"}]
    elif damage == "not_tmpfs":
        db["HostConfig"]["Tmpfs"] = {}
    elif damage == "wrong_database":
        db["Config"]["Env"][0] = "POSTGRES_DB=other"
    elif damage == "wrong_user":
        db["Config"]["Env"][1] = "POSTGRES_USER=other"
    else:
        db["Config"]["Env"][2] = "POSTGRES_PASSWORD=short"
    monkeypatch.setattr(
        runner,
        "command",
        lambda *args, **kwargs: json.dumps([net if args[1] == "network" else db]).encode(),
    )
    with pytest.raises((ValueError, RuntimeError)):
        runner.validate_owned_database(project, image_id)


def test_probe_only_accepts_its_generated_internal_connection(monkeypatch):
    monkeypatch.setattr(probe, "Path", lambda _: SimpleNamespace(is_file=lambda: True))
    environment = {
        "DATABASE_URL": "postgresql+asyncpg://rehearsal:" + "a" * 32 + "@test-db:5432/forward_test",
        "REHEARSAL_MARKER": "b" * 32,
    }
    assert probe.connection_parameters(environment)["host"] == "test-db"
    for find, replace in (
        ("test-db", "127.0.0.1"),
        ("forward_test", "production"),
        ("rehearsal:", "other:"),
        (":5432/", ":5433/"),
        ("forward_test", "forward_test?host=elsewhere"),
    ):
        changed = dict(environment, DATABASE_URL=environment["DATABASE_URL"].replace(find, replace))
        with pytest.raises(ValueError):
            probe.connection_parameters(changed)
    with pytest.raises(ValueError):
        probe.connection_parameters(dict(environment, REHEARSAL_MARKER=""))


def test_consent_grant_requires_an_epoch():
    epoch = uuid4()
    assert probe.require_consent_epoch(epoch) == epoch
    with pytest.raises(RuntimeError, match="consent grant did not return an epoch"):
        probe.require_consent_epoch(None)


def test_069_validator_failure_stops_074_before_any_work():
    calls = []

    def reject(*args):
        calls.append("validate")
        raise ValueError("069 check failed")

    with pytest.raises(ValueError, match="069 check failed"):
        runner.validate_baseline_then_extend(
            reject, lambda project: calls.append("extend"), {}, {}, {}
        )
    assert calls == ["validate"]


def test_074_failure_cannot_be_reported_as_baseline_success():
    calls = []

    def validate(*args):
        calls.append("validate")
        return {"status": "validated"}

    def fail_extension(project):
        calls.append("extend")
        raise ValueError("074 check failed")

    with pytest.raises(ValueError, match="074 check failed"):
        runner.validate_baseline_then_extend(
            validate, fail_extension, {}, {"rehearsal_project": "synthetic"}, {}
        )
    assert calls == ["validate", "extend"]


def smoke():
    return {
        "schema": "074_promotion_attribution",
        "registry_version": 4,
        "release_sha": "a" * 40,
        "before_http_sha256": "b" * 64,
        "after_http_sha256": "b" * 64,
        "requests": [
            {"scenario": name, "status": status}
            for name, status in (
                ("authenticated_control", 200),
                ("restricted", 403),
                ("low_stock_settings_ungranted", 403),
                ("revoked_session", 401),
                ("superseded_invoice", 401),
            )
        ],
    }


def test_074_security_smoke_checks_actual_responses_and_rows():
    baseline = smoke()
    runner.validate_smoke(baseline, "a" * 40)
    for mutation in (
        "wrong_status",
        "missing_scenario",
        "wrong_schema",
        "changed_rows",
        "missing_digest",
    ):
        result = copy.deepcopy(baseline)
        if mutation == "wrong_status":
            result["requests"][3]["status"] = 200
        elif mutation == "missing_scenario":
            result["requests"].pop()
        elif mutation == "wrong_schema":
            result["schema"] = "069_staff_low_stock_alerts"
        elif mutation == "changed_rows":
            result["after_http_sha256"] = "c" * 64
        else:
            result["before_http_sha256"] = result["after_http_sha256"] = None
        with pytest.raises(RuntimeError):
            runner.validate_smoke(result, "a" * 40)


def test_existing_070_to_073_measurement_detects_lost_product_or_sequence():
    before = {"products": [{"id": 9, "sku": "synthetic"}]}
    sequences = {"public.products_id_seq": 9}
    preservation._additive(before, copy.deepcopy(before), sequences, sequences)
    with pytest.raises(preservation.PreservationError):
        preservation._additive(before, {"products": []}, sequences, sequences)
    with pytest.raises(preservation.PreservationError):
        preservation._additive(before, before, sequences, {"public.products_id_seq": 8})


def test_result_parser_rejects_missing_duplicate_and_non_object_results():
    assert runner.read_result(b'RESULT={"ok":true}\n', "RESULT=") == {"ok": True}
    for raw in (b"none\n", b"RESULT={}\nRESULT={}\n", b"RESULT=[]\n"):
        with pytest.raises(RuntimeError):
            runner.read_result(raw, "RESULT=")


def test_subprocess_failure_does_not_expose_its_output(monkeypatch):
    secret = "local-test-credential-should-not-appear"
    result = subprocess.CompletedProcess([], 1, stdout=secret.encode(), stderr=secret.encode())
    monkeypatch.setattr(runner.subprocess, "run", lambda *args, **kwargs: result)
    with pytest.raises(RuntimeError) as error:
        runner.command("synthetic-command", secret)
    assert secret not in str(error.value)


def test_all_image_probe_containers_get_an_owner_without_overriding_run_owner():
    unlabeled = ("docker", "run", "--rm", "--network", "none", "image")
    labeled = runner.label_probe(unlabeled)
    assert labeled[:3] == ("docker", "run", "--label")
    assert labeled[3] == "alphatrade.rehearsal=" + runner.PREFLIGHT_OWNER
    owned = ("docker", "run", "--label", "alphatrade.rehearsal=own-project", "image")
    assert runner.label_probe(owned) == owned
    assert runner.label_probe(("docker", "inspect", "image")) == ("docker", "inspect", "image")


def test_auth_image_manifest_rejects_extra_missing_or_changed_files():
    expected = {"auth-service/src/auth.ts": "a" * 64}
    runner.require_same_manifest(expected, dict(expected))
    for actual in ({}, {"auth-service/src/auth.ts": "b" * 64}, {**expected, "extra": "c" * 64}):
        with pytest.raises(ValueError):
            runner.require_same_manifest(expected, actual)


def test_interrupted_phase_cleanup_requires_exact_owned_container(monkeypatch):
    project = "recovery-rehearsal-" + "1" * 16
    name = project + "-074-" + "2" * 12
    container_id = "3" * 64
    details = {
        "Id": container_id,
        "Name": "/" + name,
        "Config": {"Labels": {"alphatrade.rehearsal": project}},
    }
    monkeypatch.setattr(
        runner.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            [], 0, stdout=json.dumps([details]).encode()
        ),
    )
    removed = []
    monkeypatch.setattr(runner, "command", lambda *args: removed.append(args))
    runner.remove_owned_phase(name, project)
    assert removed == [("docker", "rm", "-f", container_id)]
    details["Config"]["Labels"]["alphatrade.rehearsal"] = "other"
    with pytest.raises(RuntimeError):
        runner.remove_owned_phase(name, project)
    assert len(removed) == 1


def test_synthetic_plan_is_only_a_plan_and_uses_profile_three():
    fixture_image = "sha256:" + "1" * 64
    plan = runner.synthetic_plan(policy, fixture_image, fixture_image, fixture_image)
    summary = policy.prepare_validation(plan)
    assert plan["version"] == 3
    assert summary["activation_authorized"] is False
    assert policy.plan_profile(4)["target_schema"] == "074_promotion_attribution"


@pytest.mark.parametrize("failure", [None, "process", "client", "revision", "ownership"])
def test_final_database_fence_rejects_remaining_processes_clients_or_wrong_database(
    monkeypatch, failure
):
    project = "recovery-rehearsal-" + "1" * 16
    database_id = "2" * 64
    calls = []

    def owned(*_args):
        if failure == "ownership":
            raise RuntimeError("ownership changed")
        return database_id, project + "-net", "3" * 32

    def command(*args):
        calls.append(args)
        if args[:2] == ("docker", "ps"):
            return (database_id + ("\n" + "4" * 64 if failure == "process" else "")).encode()
        return json.dumps(
            {
                "revision": "069_staff_low_stock_alerts"
                if failure == "revision"
                else "074_promotion_attribution",
                "clients": 1 if failure == "client" else 0,
            }
        ).encode()

    monkeypatch.setattr(runner, "validate_owned_database", owned)
    monkeypatch.setattr(runner, "command", command)
    if failure:
        with pytest.raises(RuntimeError):
            runner.final_database_fence(project, "image")
        if failure == "ownership":
            assert calls == []
        elif failure == "process":
            assert len(calls) == 1
    else:
        result = runner.final_database_fence(project, "image")
        assert result["scope"] == "disposable_database_only"
        assert result["clients"] == result["running_non_database_processes"] == 0
        assert "label=alphatrade.rehearsal=" + project in calls[0]


def test_service_startup_uses_bound_images_and_rejects_changed_source(monkeypatch):
    sources = {"candidate": "a" * 40, "post_schema_fallback": "b" * 40}
    sets = {
        role: {
            name: "sha256:" + str(index) * 64
            for name in (
                "app",
                "auth-service",
                "nginx",
                "auth-migrate",
                "rustfs-init",
                "worker",
                "worker-media",
                "worker-maintenance",
            )
        }
        for index, role in enumerate(sources, 1)
    }
    plan = {
        "approved_candidate_sha": sources["candidate"],
        "post_schema_fallback_sha": sources["post_schema_fallback"],
        "source_images": sets,
    }
    labels = {images["app"]: sources[role] for role, images in sets.items()}
    monkeypatch.setattr(
        runner,
        "image",
        lambda value: {"Config": {"Labels": {"org.opencontainers.image.revision": labels[value]}}},
    )
    result = runner.service_startup_images(plan, "example.test")
    assert result["candidate"]["images"] == sets["candidate"]
    assert result["post_schema_fallback"]["sha"] == "b" * 40
    labels[sets["candidate"]["app"]] = "c" * 40
    with pytest.raises(ValueError, match="source label"):
        runner.service_startup_images(plan, "example.test")


@pytest.mark.parametrize(
    "missing", ["auth-migrate", "rustfs-init", "worker", "worker-media", "worker-maintenance"]
)
def test_service_startup_requires_each_bound_one_off_and_worker_image(monkeypatch, missing):
    services = (
        "app",
        "auth-service",
        "nginx",
        "auth-migrate",
        "rustfs-init",
        "worker",
        "worker-media",
        "worker-maintenance",
    )
    plan = {
        "approved_candidate_sha": "a" * 40,
        "post_schema_fallback_sha": "b" * 40,
        "source_images": {
            "candidate": {name: "sha256:" + "1" * 64 for name in services},
            "post_schema_fallback": {name: "sha256:" + "2" * 64 for name in services},
        },
    }
    del plan["source_images"]["candidate"][missing]
    monkeypatch.setattr(
        runner,
        "image",
        lambda _: {"Config": {"Labels": {"org.opencontainers.image.revision": "a" * 40}}},
    )
    with pytest.raises(KeyError, match=missing):
        runner.service_startup_images(plan, "example.test")


@pytest.mark.parametrize(
    "plan,domain",
    [(None, "example.test"), ({}, ""), ({}, "https://example.test"), ({}, "example.test/path")],
)
def test_service_startup_rejects_missing_plan_or_non_domain_before_inspection(
    monkeypatch, plan, domain
):
    monkeypatch.setattr(
        runner, "image", lambda _: pytest.fail("must reject before Docker inspection")
    )
    with pytest.raises(ValueError):
        runner.service_startup_images(plan, domain)


@pytest.mark.parametrize(
    "damage", [None, "ownership", "public_network", "public_gateway", "duplicate_gateway"]
)
def test_startup_gateway_is_from_exact_owned_internal_network(monkeypatch, damage):
    detail = {
        "Name": "fixture-net",
        "Internal": True,
        "Labels": {"alphatrade.rehearsal": "fixture"},
        "IPAM": {"Config": [{"Gateway": "172.20.0.1"}]},
    }
    if damage == "ownership":
        detail["Labels"]["alphatrade.rehearsal"] = "other"
    elif damage == "public_network":
        detail["Internal"] = False
    elif damage == "public_gateway":
        detail["IPAM"]["Config"][0]["Gateway"] = "8.8.8.8"
    elif damage == "duplicate_gateway":
        detail["IPAM"]["Config"].append({"Gateway": "172.21.0.1"})
    monkeypatch.setattr(runner, "command", lambda *args: json.dumps([detail]).encode())
    if damage:
        with pytest.raises(RuntimeError):
            runner.fixture_gateway("fixture", "fixture-net")
    else:
        assert runner.fixture_gateway("fixture", "fixture-net") == "172.20.0.1"


@pytest.mark.parametrize("damage", [None, "ownership", "image", "running", "failed", "secret"])
def test_startup_reuses_only_successful_owned_auth_migration_secret(monkeypatch, damage):
    project = "recovery-rehearsal-" + "1" * 16
    image_id = "sha256:" + "2" * 64
    secret = "3" * 64
    detail = {
        "Name": "/" + project + "-auth-migrate-post-schema",
        "Image": image_id,
        "State": {"Running": False, "ExitCode": 0},
        "Config": {
            "Labels": {"alphatrade.rehearsal": project, "com.docker.compose.project": project},
            "Env": ["ENVIRONMENT=test", "BETTER_AUTH_SECRET=" + secret],
        },
    }
    if damage == "ownership":
        detail["Config"]["Labels"]["alphatrade.rehearsal"] = "other"
    elif damage == "image":
        detail["Image"] = "sha256:" + "4" * 64
    elif damage == "running":
        detail["State"]["Running"] = True
    elif damage == "failed":
        detail["State"]["ExitCode"] = 1
    elif damage == "secret":
        detail["Config"]["Env"] = ["ENVIRONMENT=test", "BETTER_AUTH_SECRET=invalid-secret"]
    monkeypatch.setattr(runner, "command", lambda *args: json.dumps([detail]).encode())
    monkeypatch.setattr(runner, "image", lambda _: {"Id": image_id})
    if damage:
        with pytest.raises(RuntimeError) as error:
            runner.fixture_auth_secret(project, image_id)
        assert secret not in str(error.value)
        assert "invalid-secret" not in str(error.value)
    else:
        assert runner.fixture_auth_secret(project, image_id) == secret


def test_evidence_bundle_retains_verbatim_baseline_and_publishes_hashes_last(tmp_path):
    import hashlib
    import stat

    directory = tmp_path / "evidence"
    baseline = {"artifacts_utf8": {"migration": '{"measured": true}\n'}}
    summary = {"activation_authorized": False, "security_smoke_measurements": {}}
    runner.write_evidence_bundle(directory, summary, baseline)
    manifest = json.loads((directory / "manifest.json").read_text())
    assert manifest["activation_authorized"] is False
    assert json.loads((directory / "baseline-069.json").read_text()) == baseline
    assert stat.S_IMODE(directory.stat().st_mode) == 0o700
    for name, digest in manifest["artifacts_sha256"].items():
        assert hashlib.sha256((directory / name).read_bytes()).hexdigest() == digest
        assert stat.S_IMODE((directory / name).stat().st_mode) == 0o600
    original = (directory / "manifest.json").read_bytes()
    with pytest.raises(FileExistsError):
        runner.write_evidence_bundle(directory, {}, {})
    assert (directory / "manifest.json").read_bytes() == original


def test_evidence_bundle_refuses_symlink_and_does_not_publish_failed_run(tmp_path):
    target = tmp_path / "target"
    target.mkdir()
    link = tmp_path / "link"
    link.symlink_to(target, target_is_directory=True)
    with pytest.raises(FileExistsError):
        runner.write_evidence_bundle(link, {}, {})
    assert list(target.iterdir()) == []
    failed = tmp_path / "failed"
    with pytest.raises(TypeError):
        runner.write_evidence_bundle(failed, {}, {"invalid": object()})
    assert not (failed / "manifest.json").exists()
