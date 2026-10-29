"""Independent cross-domain contracts; parent owns registry/composition unit tests."""

import subprocess
from pathlib import Path


def test_historical_059_authorization_migration_is_byte_identical_to_baseline():
    """AC067/069: a new evaluator belongs in a new migration."""
    root = Path(__file__).resolve().parents[2]
    relative = "backend/app/migrations/versions/059_staff_access_policy.py"
    original = subprocess.check_output(["git", "show", f"028fd62c:{relative}"], cwd=root)
    assert (root / relative).read_bytes() == original


def test_segment_filter_uses_the_same_normalization_as_checkout_snapshot():
    from app.modules.buyers.sales_assignment import normalize_business_type
    from app.modules.reporting.sales_periods import normalize_segment

    for raw in ["  Retail  Shop  ", "Ｒetail", "தமிழ்  வணிகம்", "සිංහල\u00a0\u00a0වෙළඳ", "  ", None]:
        _label, captured_key = normalize_business_type(raw)
        filter_key, _display = normalize_segment(raw)
        assert filter_key == captured_key, (raw, captured_key, filter_key)
