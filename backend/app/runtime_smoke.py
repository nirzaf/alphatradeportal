"""Fixed production import smoke for API and worker runtime dependencies."""
from __future__ import annotations

import importlib
from collections.abc import Iterable


RUNTIME_MODULES = (
    "app.worker",
    "app.modules.orders.invoice_generator",
    "app.platform.storage.image_processing",
    "app.platform.storage.mai_image",
    "app.platform.storage.gemini_image",
)


def verify_runtime_imports(modules: Iterable[str] = RUNTIME_MODULES) -> None:
    """Import the fixed runtime graph and propagate the first import failure."""
    for module_name in modules:
        importlib.import_module(module_name)


def main() -> None:
    verify_runtime_imports()


if __name__ == "__main__":
    main()
