"""Independent cross-domain contracts; parent owns registry/composition unit tests."""

import hashlib
from pathlib import Path

BASELINE_COMMIT = "028fd62c00b21744d53846d0798471d72ba1dc27"
BASELINE_MIGRATION_SHA256 = "ef64a120ed8b18325b0ba0b48b0cb8f7db67831ec969e670fb7f7d6d41dc1ce4"


def test_historical_059_authorization_migration_is_byte_identical_to_baseline():
    """AC067/069: a new evaluator belongs in a new migration."""
    root = Path(__file__).resolve().parents[2]
    relative = "backend/app/migrations/versions/059_staff_access_policy.py"
    # This digest pins the migration bytes from BASELINE_COMMIT for shallow CI checkouts.
    current_digest = hashlib.sha256((root / relative).read_bytes()).hexdigest()
    assert current_digest == BASELINE_MIGRATION_SHA256, f"migration changed from {BASELINE_COMMIT}"


def test_segment_filter_uses_the_same_normalization_as_checkout_snapshot():
    from app.modules.buyers.sales_assignment import normalize_business_type
    from app.modules.reporting.sales_periods import normalize_segment

    for raw in ["  Retail  Shop  ", "Ｒetail", "தமிழ்  வணிகம்", "සිංහල\u00a0\u00a0වෙළඳ", "  ", None]:
        _label, captured_key = normalize_business_type(raw)
        filter_key, _display = normalize_segment(raw)
        assert filter_key == captured_key, (raw, captured_key, filter_key)
