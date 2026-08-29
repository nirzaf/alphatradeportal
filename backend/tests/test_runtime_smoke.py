from __future__ import annotations

import pytest

from app.runtime_smoke import RUNTIME_MODULES, verify_runtime_imports


def test_runtime_smoke_imports_fixed_production_graph() -> None:
    verify_runtime_imports()
    assert "app.worker" in RUNTIME_MODULES
    assert "app.modules.orders.invoice_generator" in RUNTIME_MODULES


def test_runtime_smoke_fails_closed_for_missing_dependency() -> None:
    with pytest.raises(ModuleNotFoundError):
        verify_runtime_imports(("app.__required_runtime_module_is_missing__",))
