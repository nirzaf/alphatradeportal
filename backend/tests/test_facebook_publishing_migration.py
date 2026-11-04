"""The additive Facebook publishing migration stays limited to its declared DDL."""

import importlib


def test_facebook_publishing_migration_executes_additive_schema_and_irreversible_downgrade(
    monkeypatch,
):
    migration = importlib.import_module("app.migrations.versions.075_meta_facebook_publishing")
    statements = []
    monkeypatch.setattr(migration.op, "execute", statements.append)

    migration.upgrade()
    migration.downgrade()

    assert len(statements) == 6
    assert "CREATE TABLE meta_facebook_oauth_states" in statements[0]
    assert "CREATE INDEX ix_meta_facebook_oauth_expiry" in statements[1]
    assert "CREATE TABLE meta_facebook_page_connections" in statements[2]
    assert "CREATE TABLE meta_facebook_publications" in statements[3]
    assert "CREATE INDEX ix_meta_facebook_publications_revision" in statements[4]
    assert statements[5] == "SELECT 1"
    assert migration.migration_safety["requires_recovery_point"] is True
    assert migration.migration_safety["recovery_strategy"] == "recovery_controlled_release"
