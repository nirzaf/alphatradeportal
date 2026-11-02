"""Exporter must enrich included FastAPI routers without mutating runtime cache."""

import importlib.util
from copy import deepcopy
from pathlib import Path


def test_export_preserves_auth_annotations_for_included_routers(tmp_path):
    path = Path(__file__).parents[2] / "scripts/export_openapi.py"
    spec = importlib.util.spec_from_file_location("tested_openapi_export", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.OUTPUT_PATH = tmp_path / "openapi.json"
    original = deepcopy(module.app.openapi())
    module.main()
    import json

    output = json.loads(module.OUTPUT_PATH.read_text())
    for path in ["/api/v1/admin/orders/{order_id}", "/api/v1/admin/orders/{order_id}/activity"]:
        operation = output["paths"][path]["get"]
        assert operation["security"] == [{"bearerAuth": []}]
        assert "Requires admin role and MFA" in operation["description"]
    catalog = output["paths"]["/api/v1/admin/business-content"]["patch"]
    assert "Catalog Staff" in catalog["description"]
    assert module.app.openapi() == original

    # Generated clients can agree with a stale JSON file. Compare the saved
    # contract to the actual exporter as well, using the repository-pinned stack.
    saved = Path(__file__).parents[2] / "docs/openapi.json"
    assert output == json.loads(saved.read_text())
