"""Fail-closed checks for the synthetic catalog rehearsal; not release evidence."""

from __future__ import annotations

import copy
import json

import pytest
from scripts import recovery_catalog_probe_058_to_074 as probe
from scripts import recovery_catalog_rehearsal_058_to_074 as runner


@pytest.fixture
def synthetic_catalog():
    rows = {
        table: [
            {"id": index, "value": f"synthetic-{index}"}
            for index in range(probe.EXPECTED_COUNTS.get(table, 2))
        ]
        for table in probe.TABLES
    }
    return rows, copy.deepcopy(probe.EXPECTED_REFERENCES)


@pytest.mark.parametrize(
    "mutation",
    ["missing_product", "changed_price", "lost_image", "changed_reference", "missing_table"],
)
def test_preservation_rejects_changed_synthetic_catalog(synthetic_catalog, mutation):
    before, references = synthetic_catalog
    after = copy.deepcopy(before)
    after_references = copy.deepcopy(references)
    if mutation == "missing_product":
        after["products"].pop()
    elif mutation == "changed_price":
        after["products"][0]["value"] = "different-price"
    elif mutation == "lost_image":
        after["product_images"].pop()
    elif mutation == "changed_reference":
        after_references["order_items"] -= 1
    else:
        del after["product_additional_categories"]
    with pytest.raises(ValueError):
        probe.validate_preservation(before, after, references, after_references)


def test_preservation_requires_real_fixture_and_accepts_identical_rows(synthetic_catalog):
    before, references = synthetic_catalog
    probe.validate_preservation(
        before, copy.deepcopy(before), references, copy.deepcopy(references)
    )
    before["products"].clear()
    with pytest.raises(ValueError, match="fixture is incomplete"):
        probe.validate_preservation(before, copy.deepcopy(before), references, references)


def test_probe_ignores_arbitrary_database_url_and_requires_random_disposable_identity():
    env = {
        "REHEARSAL_NAME": "recovery_074_0123456789abcdef",
        "REHEARSAL_PASSWORD": "a" * 32,
        "REHEARSAL_MARKER": "b" * 32,
        "DATABASE_URL": "postgresql://example.test/real_database",
    }
    params = probe.connection_parameters(env)
    assert params["host"] == "rehearsal-db"
    assert params["database"] == env["REHEARSAL_NAME"]
    for key, bad in (
        ("REHEARSAL_NAME", "alphatrade"),
        ("REHEARSAL_PASSWORD", "weak"),
        ("REHEARSAL_MARKER", ""),
    ):
        with pytest.raises(ValueError):
            probe.connection_parameters({**env, key: bad})


@pytest.fixture
def disposable_facts():
    project, network, container = "recovery-catalog-074-test", "private-net", "container-id"
    net = {
        "Name": network,
        "Internal": True,
        "Labels": {"alphatrade.rehearsal": project},
        "Containers": {container: {}},
    }
    db = {
        "Image": "pinned-postgres-image",
        "Config": {"Labels": {"alphatrade.rehearsal": project}},
        "State": {"Running": True},
        "NetworkSettings": {"Networks": {network: {"Aliases": ["rehearsal-db"]}}, "Ports": {}},
        "HostConfig": {
            "Tmpfs": {"/var/lib/postgresql": ""},
            "PortBindings": {},
            "Binds": None,
            "VolumesFrom": None,
        },
        "Mounts": [],
    }
    return project, network, container, net, db


@pytest.mark.parametrize(
    "mutation",
    [
        "external_network",
        "foreign_peer",
        "wrong_image",
        "wrong_label",
        "wrong_alias",
        "published_port",
        "host_binding",
        "host_volume",
        "no_tmpfs",
        "foreign_mount",
    ],
)
def test_disposable_database_guard_rejects_unsafe_targets(monkeypatch, disposable_facts, mutation):
    project, network, container, net, db = disposable_facts
    if mutation == "external_network":
        net["Internal"] = False
    elif mutation == "foreign_peer":
        net["Containers"]["unexpected"] = {}
    elif mutation == "wrong_image":
        db["Image"] = "different-image"
    elif mutation == "wrong_label":
        db["Config"]["Labels"]["alphatrade.rehearsal"] = "other"
    elif mutation == "wrong_alias":
        db["NetworkSettings"]["Networks"][network]["Aliases"] = ["wrong"]
    elif mutation == "published_port":
        db["NetworkSettings"]["Ports"] = {"5432/tcp": [{"HostPort": "5432"}]}
    elif mutation == "host_binding":
        db["HostConfig"]["PortBindings"] = {"5432/tcp": [{"HostPort": "5432"}]}
    elif mutation == "host_volume":
        db["HostConfig"]["Binds"] = ["/existing/data:/var/lib/postgresql"]
    elif mutation == "no_tmpfs":
        db["HostConfig"]["Tmpfs"] = {}
    else:
        db["Mounts"] = [{"Source": "/existing/data"}]

    def fake_command(*args):
        return json.dumps([net if args[1] == "network" else db])

    monkeypatch.setattr(runner, "command", fake_command)
    with pytest.raises(RuntimeError, match="isolation"):
        runner.validate_database_container(
            network, "network-id", container, project, "pinned-postgres-image"
        )


def test_disposable_database_guard_accepts_only_verified_facts(monkeypatch, disposable_facts):
    project, network, container, net, db = disposable_facts
    monkeypatch.setattr(
        runner, "command", lambda *args: json.dumps([net if args[1] == "network" else db])
    )
    runner.validate_database_container(
        network, "network-id", container, project, "pinned-postgres-image"
    )


@pytest.mark.parametrize(
    "mutation", ["wrong_id", "wrong_name", "wrong_label", "wrong_image", "no_tmpfs", "host_volume"]
)
def test_cleanup_does_not_remove_unowned_databases(monkeypatch, disposable_facts, mutation):
    project, _network, container, _net, db = disposable_facts
    db["Id"] = container
    db["Name"] = "/" + project + "-db"
    if mutation == "wrong_id":
        db["Id"] = "other"
    elif mutation == "wrong_name":
        db["Name"] = "/existing-db"
    elif mutation == "wrong_label":
        db["Config"]["Labels"]["alphatrade.rehearsal"] = "other"
    elif mutation == "wrong_image":
        db["Image"] = "other-image"
    elif mutation == "no_tmpfs":
        db["HostConfig"]["Tmpfs"] = {}
    else:
        db["HostConfig"]["Binds"] = ["/existing/data:/var/lib/postgresql"]
    calls = []

    def fake_command(*args):
        calls.append(args)
        return json.dumps([db])

    monkeypatch.setattr(runner, "command", fake_command)
    with pytest.raises(RuntimeError, match="unowned"):
        runner.remove_owned_container(
            container, project, project + "-db", pg_image="pinned-postgres-image"
        )
    assert all(call[1] != "rm" for call in calls)


@pytest.mark.parametrize("mutation", ["wrong_id", "wrong_name", "wrong_label", "occupied"])
def test_cleanup_does_not_remove_unowned_or_occupied_networks(
    monkeypatch, disposable_facts, mutation
):
    project, network, _container, net, _db = disposable_facts
    net["Id"] = "network-id"
    net["Containers"] = {}
    if mutation == "wrong_id":
        net["Id"] = "other"
    elif mutation == "wrong_name":
        net["Name"] = "other"
    elif mutation == "wrong_label":
        net["Labels"]["alphatrade.rehearsal"] = "other"
    else:
        net["Containers"] = {"foreign": {}}
    calls = []

    def fake_command(*args):
        calls.append(args)
        return json.dumps([net])

    monkeypatch.setattr(runner, "command", fake_command)
    with pytest.raises(RuntimeError, match="unowned or occupied"):
        runner.remove_owned_network("network-id", project, network)
    assert all(call[2] != "rm" for call in calls)
