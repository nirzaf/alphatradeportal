#!/usr/bin/env bash
# Regenerate the backend's hashed Python locks from requirements*.in.
#
# Usage: pnpm run lock:py [-- --upgrade | --upgrade-package NAME ...]
#
# The resolution is universal (every platform marker) for Python 3.12, so the
# same lock installs in the Linux images, the CI runners, and macOS checkouts.
# uv is pinned and installed into a throwaway environment, so the output does
# not depend on whatever resolver the maintainer has installed.
set -euo pipefail

uv_version=0.12.13
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tool_dir="$(mktemp -d)"
trap 'rm -rf "$tool_dir"' EXIT

python3 -m venv "$tool_dir"
"$tool_dir/bin/python" -m pip install --quiet --disable-pip-version-check "uv==$uv_version"

cd "$repo_dir/backend"
for lock in requirements requirements-test; do
  "$tool_dir/bin/uv" pip compile --quiet --universal --python-version 3.12 \
    --generate-hashes --strip-extras --output-file "$lock.txt" "$lock.in" "$@"
done
