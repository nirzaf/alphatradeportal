"""The backend installs only exact, hashed, complete dependency locks."""

import re
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPOSITORY_ROOT / "backend"
PINNED = re.compile(r"([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+)(?:\s*;[^\\]+)?\s*\\")


def locked_versions(path: Path) -> dict[str, set[str]]:
    """Return every pinned version, failing on any entry without hashes."""
    versions: dict[str, set[str]] = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    for index, line in enumerate(lines):
        if not line or line.startswith(("#", " ")):
            continue
        pin = PINNED.fullmatch(line)
        assert pin, f"{path.name}: {line!r} is not an exact pin followed by hashes"
        next_line = lines[index + 1].strip() if index + 1 < len(lines) else ""
        assert next_line.startswith("--hash=sha256:"), f"{path.name}: {pin[1]} has no hash"
        versions.setdefault(canonicalize_name(pin[1]), set()).add(pin[2])
    assert versions, f"{path.name} pins nothing"
    return versions


def top_level_requirements(path: Path) -> list[Requirement]:
    requirements = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            requirements.append(Requirement(line))
    return requirements


def assert_lock_satisfies(source: Path, lock: dict[str, set[str]]) -> None:
    for requirement in top_level_requirements(source):
        name = canonicalize_name(requirement.name)
        assert name in lock, f"{source.name} names {requirement.name}; run pnpm run lock:py"
        stale = [
            version
            for version in lock[name]
            if not requirement.specifier.contains(version, prereleases=True)
        ]
        assert not stale, f"locked {requirement.name} {stale} violates {requirement}"


def test_runtime_lock_is_hashed_and_satisfies_its_inputs():
    assert_lock_satisfies(
        BACKEND / "requirements.in", locked_versions(BACKEND / "requirements.txt")
    )


def test_test_lock_extends_the_runtime_lock_with_identical_versions():
    runtime = locked_versions(BACKEND / "requirements.txt")
    test = locked_versions(BACKEND / "requirements-test.txt")
    mismatched = {
        name: (sorted(versions), sorted(test.get(name, set())))
        for name, versions in runtime.items()
        if test.get(name) != versions
    }
    assert not mismatched, f"test lock diverges from the runtime lock: {mismatched}"
    assert_lock_satisfies(BACKEND / "requirements-test.in", test)


def test_every_install_of_the_locks_requires_hashes():
    install_sources = [
        BACKEND / "Dockerfile",
        REPOSITORY_ROOT / ".github/workflows/ci.yml",
        REPOSITORY_ROOT / ".github/workflows/release-gate.yml",
    ]
    for source in install_sources:
        installs = [
            line
            for line in source.read_text(encoding="utf-8").splitlines()
            if "pip install" in line and "requirements" in line
        ]
        assert installs, f"{source.name} no longer installs the backend locks"
        unhashed = [line.strip() for line in installs if "--require-hashes" not in line]
        assert not unhashed, f"{source.name} installs without --require-hashes: {unhashed}"
