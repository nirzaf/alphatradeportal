import importlib.util
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def load_script(name: str):
    path = ROOT / "scripts" / name
    spec = importlib.util.spec_from_file_location(name.removesuffix(".py"), path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_head_is_derived_from_the_revision_graph(tmp_path):
    module = load_script("migration_head.py")
    (tmp_path / "first.py").write_text("revision = 'first'\ndown_revision = None\n", encoding="utf-8")
    (tmp_path / "second.py").write_text("revision = 'second'\ndown_revision = 'first'\n", encoding="utf-8")
    assert module.migration_head(tmp_path) == "second"


def test_diagnostic_output_redacts_personal_and_secret_values():
    module = load_script("diagnose.py")
    cleaned = module.safe_line(
        '{"correlation_id":"corr-a1b2c3d4","recipient":"buyer@example.test",'
        '"message":"phone +94771234567 token=unsafe"}'
    )
    assert "buyer@example.test" not in cleaned
    assert "+94771234567" not in cleaned
    assert "unsafe" not in cleaned
    assert "corr-a1b2c3d4" in cleaned
