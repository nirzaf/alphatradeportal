"""A writer fence requires current database, network and container observations."""

import importlib.util
from pathlib import Path

import pytest

SPEC = importlib.util.spec_from_file_location(
    "writer_fence", Path(__file__).resolve().parents[2] / "scripts/recovery_writer_fence.py"
)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


def db():
    return {"id": "database", "service": "db", "project": "ckc", "running": True}


def test_empty_inventory_does_not_prove_fence():
    assert module.assess("ckc", [], set(), 0)["status"] == "blocked"


@pytest.mark.parametrize("service", sorted(module.KNOWN_SERVICES - {"db"}))
def test_every_other_running_service_blocks_exclusive_fence(service):
    inventory = [db(), {"id": "writer", "service": service, "project": "ckc", "running": True}]
    assert (
        "PROJECT_RUNTIME_STILL_ACTIVE"
        in module.assess("ckc", inventory, {"database", "writer"}, 0)["faults"]
    )


def test_unlabelled_network_peer_blocks_without_being_stopped():
    result = module.assess("ckc", [db()], {"database", "foreign"}, 0)
    assert result["faults"] == ["FOREIGN_NETWORK_PEER"]


@pytest.mark.parametrize("clients", [-1, 1, True, "0"])
def test_unknown_or_present_database_clients_block(clients):
    assert (
        "FOREIGN_DATABASE_CLIENTS" in module.assess("ckc", [db()], {"database"}, clients)["faults"]
    )


def test_unknown_service_is_not_silently_ignored():
    row = {"id": "future", "service": "future-writer", "project": "ckc", "running": False}
    assert "UNKNOWN_PROJECT_SERVICE" in module.assess("ckc", [db(), row], {"database"}, 0)["faults"]


def test_database_only_is_scoped_fence_not_release_authorization():
    result = module.assess("ckc", [db()], {"database"}, 0)
    assert result["status"] == "fenced"
    assert "separately" in result["limitation"]


def test_unrelated_project_cannot_be_targeted():
    with pytest.raises(ValueError, match="unrelated"):
        module.observe("l4l")
