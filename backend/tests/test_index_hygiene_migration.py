"""Unit coverage for migration 057's guarded index changes."""

import importlib
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

migration = importlib.import_module("app.migrations.versions.057_index_hygiene")


class ScalarResult:
    def __init__(self, values: list[str]):
        self.values = values

    def scalars(self):
        return self

    def all(self) -> list[str]:
        return self.values


class FakeBind:
    def __init__(self, dialect_name: str, results: list[list[str]] | None = None):
        self.dialect = SimpleNamespace(name=dialect_name)
        self.results = results or []

    def execute(self, *_args, **_kwargs):
        return ScalarResult(self.results.pop(0) if self.results else [])


def fake_operations(monkeypatch, bind: FakeBind, statements: list[str]):
    context = SimpleNamespace(autocommit_block=nullcontext)
    operations = SimpleNamespace(
        get_bind=lambda: bind,
        get_context=lambda: context,
        execute=statements.append,
        create_index=lambda *args: statements.append(f"create_index:{args[0]}"),
        drop_index=lambda *args, **kwargs: statements.append(f"drop_index:{args[0]}"),
    )
    monkeypatch.setattr(migration, "op", operations)


def test_sqlite_upgrade_and_downgrade_keep_the_lightweight_path(monkeypatch):
    statements: list[str] = []
    fake_operations(monkeypatch, FakeBind("sqlite"), statements)

    migration.upgrade()
    assert statements == [
        "create_index:ix_audit_events_created_id",
        "create_index:ix_auth_audit_logs_created_id",
    ]

    statements.clear()
    migration.downgrade()
    assert statements == [
        "drop_index:ix_auth_audit_logs_created_id",
        "drop_index:ix_audit_events_created_id",
    ]


def test_postgres_upgrade_adds_audit_indexes_then_drops_only_declared_indexes(monkeypatch):
    statements: list[str] = []
    bind = FakeBind("postgresql", results=[[], []])
    fake_operations(monkeypatch, bind, statements)

    migration.upgrade()

    assert bind.results == []
    assert statements == [
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_audit_events_created_id "
        "ON audit_events (created_at DESC, id DESC)",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_auth_audit_logs_created_id "
        "ON auth_audit_logs (created_at DESC, id DESC)",
        "DROP INDEX CONCURRENTLY IF EXISTS ix_orders_buyer_date",
        "DROP INDEX CONCURRENTLY IF EXISTS ix_orders_order_number",
        "DROP INDEX CONCURRENTLY IF EXISTS ix_products_sku",
    ]


def test_postgres_upgrade_refuses_an_index_that_is_not_proven_redundant(monkeypatch):
    statements: list[str] = []
    fake_operations(
        monkeypatch,
        FakeBind("postgresql", results=[["ix_products_sku"]]),
        statements,
    )

    with pytest.raises(RuntimeError, match="not provably redundant"):
        migration.upgrade()
    assert statements == []


def test_postgres_upgrade_refuses_an_invalid_audit_index(monkeypatch):
    statements: list[str] = []
    fake_operations(
        monkeypatch,
        FakeBind("postgresql", results=[[], ["ix_audit_events_created_id"]]),
        statements,
    )

    with pytest.raises(RuntimeError, match="audit sort indexes are invalid"):
        migration.upgrade()
    assert statements == [
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_audit_events_created_id "
        "ON audit_events (created_at DESC, id DESC)",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_auth_audit_logs_created_id "
        "ON auth_audit_logs (created_at DESC, id DESC)",
    ]


def test_postgres_downgrade_restores_dropped_indexes_and_removes_new_ones(monkeypatch):
    statements: list[str] = []
    fake_operations(monkeypatch, FakeBind("postgresql"), statements)

    migration.downgrade()

    assert statements == [
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_buyer_date "
        "ON orders (buyer_id, created_at)",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_order_number ON orders (order_number)",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_products_sku ON products (sku)",
        "DROP INDEX CONCURRENTLY IF EXISTS ix_auth_audit_logs_created_id",
        "DROP INDEX CONCURRENTLY IF EXISTS ix_audit_events_created_id",
    ]
