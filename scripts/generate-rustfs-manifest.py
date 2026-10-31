#!/usr/bin/env python3
"""Write a deterministic RustFS backup manifest and its checksum."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
from pathlib import Path
from typing import Any


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--emit-metadata",
        action="store_true",
        help="print the checksum without changing the existing status report",
    )
    args = parser.parse_args()

    config = os.environ["RCLONE_CONFIG"]
    destination = os.environ["RCLONE_DEST"]
    status_dir = Path(os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup"))
    result = subprocess.run(
        [
            "rclone",
            "lsjson",
            "--config",
            config,
            "--recursive",
            "--no-modtime",
            destination,
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=86_400,
    )
    entries = json.loads(result.stdout)
    if not isinstance(entries, list):
        raise ValueError("rclone returned an invalid manifest")
    manifest: list[dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("Path"), str):
            raise ValueError("manifest contains an invalid object entry")
        manifest.append(
            {
                "path": entry["Path"],
                "size": int(entry.get("Size", 0)),
                "hashes": entry.get("Hashes", {}),
            }
        )
    manifest.sort(key=lambda item: item["path"])
    encoded = (
        json.dumps(manifest, separators=(",", ":"), sort_keys=True) + "\n"
    ).encode()
    output = status_dir / "rustfs-manifest.json"
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary_output = output.with_name(f".{output.name}.tmp")
    temporary_output.write_bytes(encoded)
    temporary_output.chmod(0o600)
    temporary_output.replace(output)
    digest = hashlib.sha256(encoded).hexdigest()
    metadata = {"status": "success", "manifestSha256": digest, "objects": len(manifest)}
    if args.emit_metadata:
        print(json.dumps(metadata))
        return 0

    status_path = status_dir / "rustfs-last-success.json"
    status = json.loads(status_path.read_text(encoding="utf-8"))
    status["manifestSha256"] = digest
    status["manifestObjectCount"] = len(manifest)
    temporary_status = status_path.with_name(f".{status_path.name}.tmp")
    temporary_status.write_text(
        json.dumps(status, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    temporary_status.chmod(0o600)
    temporary_status.replace(status_path)
    print(json.dumps(metadata))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
