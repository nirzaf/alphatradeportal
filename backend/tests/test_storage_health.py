from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace


def load_script():
    path = Path(__file__).parents[2] / "scripts" / "check-storage-health.py"
    spec = importlib.util.spec_from_file_location("check_storage_health", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_storage_size_parser_and_thresholds():
    storage = load_script()
    assert storage.parse_size("31.2GB") == 31_200_000_000
    assert storage.parse_size("2 GiB") == 2 * 1024**3
    assert storage.classify(69.9, 70, 80, 90) == "healthy"
    assert storage.classify(70, 70, 80, 90) == "warning"
    assert storage.classify(90, 70, 80, 90) == "emergency"
    assert storage.api_status("warning") == "degraded"
    assert storage.overall_level([{"level": "warning"}, {"level": "unknown"}]) == "unknown"


def test_storage_health_writes_metadata_and_suppresses_initial_healthy_alert(tmp_path, monkeypatch):
    storage = load_script()
    status_path = tmp_path / "storage-health.json"
    monkeypatch.setattr(storage, "STATUS_PATH", status_path)
    monkeypatch.setattr(
        storage.shutil, "disk_usage", lambda _: SimpleNamespace(total=100, used=40, free=60)
    )
    docker_df = "\n".join(
        (
            json.dumps({"Type": "Images", "Size": "2GB"}),
            json.dumps({"Type": "Build Cache", "Size": "3GB"}),
        )
    )
    monkeypatch.setattr(
        storage.subprocess,
        "run",
        lambda *args, **kwargs: SimpleNamespace(returncode=0, stdout=docker_df),
    )

    assert storage.main() == 0
    written = json.loads(status_path.read_text(encoding="utf-8"))
    assert written["status"] == "healthy"
    assert written["lastNotifiedLevel"] == "healthy"
    assert written["rootDisk"]["usedPercent"] == 40.0
    assert written["ciCache"]["sizeBytes"] == 5_000_000_000


def test_storage_health_alerts_on_critical_transition(tmp_path, monkeypatch):
    storage = load_script()
    status_path = tmp_path / "storage-health.json"
    status_path.write_text(json.dumps({"lastNotifiedLevel": "healthy"}), encoding="utf-8")
    monkeypatch.setattr(storage, "STATUS_PATH", status_path)
    monkeypatch.setattr(
        storage.shutil, "disk_usage", lambda _: SimpleNamespace(total=100, used=82, free=18)
    )
    monkeypatch.setattr(
        storage, "ci_cache", lambda: {"status": "healthy", "level": "healthy", "sizeBytes": 0}
    )
    sent: list[dict[str, str]] = []
    monkeypatch.setattr(storage, "send_alert", lambda payload: sent.append(payload) or True)

    assert storage.main() == 0
    written = json.loads(status_path.read_text(encoding="utf-8"))
    assert written["status"] == "critical"
    assert written["lastNotifiedLevel"] == "critical"
    assert sent[0]["rootDiskUsage"] == "82.0%"
