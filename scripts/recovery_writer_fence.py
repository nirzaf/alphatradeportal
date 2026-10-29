#!/usr/bin/env python3
"""Observe a Compose project's fence; never stops, starts or changes a service."""

import argparse
import json
import re
import subprocess

KNOWN_SERVICES = frozenset(
    {
        "db",
        "rustfs",
        "nginx",
        "app",
        "auth-service",
        "worker",
        "worker-media",
        "worker-maintenance",
        "health-monitor",
        "vector",
        "grafana",
        "loki",
        "loki-init",
        "migrate",
        "auth-migrate",
        "rustfs-init",
        "seed",
        "seed-auth",
        "certbot",
    }
)
INSPECT = (
    '{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},'
    '"service":{{json (index .Config.Labels "com.docker.compose.service")}},'
    '"project":{{json (index .Config.Labels "com.docker.compose.project")}},'
    '"networks":{{json .NetworkSettings.Networks}}}'
)


def output(args: list[str]) -> str:
    result = subprocess.run(args, capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise RuntimeError("Docker/PostgreSQL fence observation failed")
    return result.stdout


def assess(
    project: str, inventory: list[dict], network_members: set[str], clients: int
) -> dict:
    faults = []
    if not inventory or any(row.get("project") != project for row in inventory):
        faults.append("INVENTORY_PROJECT_MISMATCH")
    ids = {row.get("id") for row in inventory}
    if network_members - ids:
        faults.append("FOREIGN_NETWORK_PEER")
    if any(row.get("service") not in KNOWN_SERVICES for row in inventory):
        faults.append("UNKNOWN_PROJECT_SERVICE")
    databases = [
        row for row in inventory if row.get("service") == "db" and row.get("running")
    ]
    if len(databases) != 1:
        faults.append("EXCLUSIVE_DATABASE_NOT_OBSERVED")
    active = [
        row for row in inventory if row.get("running") and row.get("service") != "db"
    ]
    if active:
        faults.append("PROJECT_RUNTIME_STILL_ACTIVE")
    if type(clients) is not int or clients != 0:
        faults.append("FOREIGN_DATABASE_CLIENTS")
    return {
        "status": "blocked" if faults else "fenced",
        "project": project,
        "faults": faults,
        "running_non_database_containers": len(active),
        "foreign_database_clients": clients,
        "runtime_inventory": [
            {
                "id": row.get("id"),
                "service": row.get("service"),
                "project": row.get("project"),
                "running": row.get("running"),
            }
            for row in inventory
        ],
        "limitation": "Read-only observation; host-job locks, ingress 503 and root-operator exclusivity must be checked separately.",
    }


def observe(project: str) -> dict:
    if not re.fullmatch(r"(?:ckc|alphatrade-rehearsal-[a-z0-9-]+)", project):
        raise ValueError("unsupported project; unrelated projects cannot be inspected")
    ids = output(
        [
            "docker",
            "ps",
            "-aq",
            "--filter",
            f"label=com.docker.compose.project={project}",
        ]
    ).split()
    inventory = []
    for identifier in ids:
        row = json.loads(output(["docker", "inspect", "--format", INSPECT, identifier]))
        row["networks"] = sorted(row.get("networks", {}))
        inventory.append(row)
    network_members = set()
    for network in {name for row in inventory for name in row["networks"]}:
        members = json.loads(
            output(
                [
                    "docker",
                    "network",
                    "inspect",
                    "--format",
                    "{{json .Containers}}",
                    network,
                ]
            )
        )
        network_members.update(members or {})
    databases = [
        row for row in inventory if row.get("service") == "db" and row.get("running")
    ]
    clients = -1
    if len(databases) == 1:
        clients = int(
            output(
                [
                    "docker",
                    "exec",
                    databases[0]["id"],
                    "sh",
                    "-c",
                    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 -c '
                    '"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() '
                    "AND pid <> pg_backend_pid() AND backend_type IN ('client backend','walsender')\"",
                ]
            ).strip()
        )
    return assess(project, inventory, network_members, clients)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", default="ckc")
    args = parser.parse_args()
    try:
        report = observe(args.project)
    except (ValueError, RuntimeError, subprocess.SubprocessError, json.JSONDecodeError):
        parser.exit(1, "Fence unavailable; no writer exclusion proven.\n")
    print(json.dumps(report))
    raise SystemExit(0 if report["status"] == "fenced" else 1)
