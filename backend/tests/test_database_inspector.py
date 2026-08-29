import pytest
from app.modules.administration.database_inspector import ENTITY_REGISTRY, _safe_value
from app.modules.administration.router import _build_loki_query, _normalize_loki_row, _safe_csv_cell
from fastapi import HTTPException


def test_database_registry_is_explicit_and_excludes_authentication_secrets():
    forbidden_entities = {
        "auth_users",
        "auth_accounts",
        "auth_sessions",
        "auth_verifications",
        "auth_jwks",
        "auth_super_admin_challenges",
        "idempotency_keys",
    }
    assert forbidden_entities.isdisjoint(ENTITY_REGISTRY)
    assert len(ENTITY_REGISTRY) == 17
    for entity in ENTITY_REGISTRY.values():
        table_fields = set(entity.model.__mapper__.column_attrs.keys())
        assert set(entity.fields) <= table_fields
        assert set(entity.search_fields) <= set(entity.fields)
        assert set(entity.filter_fields) <= set(entity.fields)
        assert set(entity.sort_fields) <= set(entity.fields)
        assert entity.default_sort in entity.sort_fields


def test_database_registry_redacts_sensitive_settings_and_nested_values():
    settings_entity = ENTITY_REGISTRY["system_settings"]
    value, redacted, truncated = _safe_value(
        settings_entity,
        "value_json",
        "v1:encrypted-value",
        {"key": "image_enhancement_api_key", "value_json": "v1:encrypted-value"},
    )
    assert value == "[redacted]"
    assert redacted is True
    assert truncated is False

    audit_entity = ENTITY_REGISTRY["audit_events"]
    value, redacted, _ = _safe_value(
        audit_entity,
        "new_values",
        {"status": "active", "access_token": "must-not-leak"},
        {},
    )
    assert value == {"status": "active", "access_token": "[redacted]"}
    assert redacted is True


def test_database_registry_offers_only_named_domain_actions_and_no_delete():
    actions = {action for entity in ENTITY_REGISTRY.values() for action in entity.actions}
    assert actions == {
        "manage_users",
        "manage_catalog",
        "manage_orders",
        "retry_outbox",
        "reprocess_images",
        "manage_settings",
    }
    assert all("delete" not in action for action in actions)


def test_log_query_builder_prevents_label_injection_and_csv_formulas():
    assert _build_loki_query(None, None, None) == '{service=~".+"}'
    assert (
        _build_loki_query("alphatrade-app", "error", 'failed "request"')
        == '{service="alphatrade-app",level="error"} |= "failed \\"request\\""'
    )
    with pytest.raises(HTTPException) as service_error:
        _build_loki_query('app"} |= "secret', None, None)
    assert service_error.value.detail == "INVALID_LOG_SERVICE"
    assert _safe_csv_cell("=IMPORTXML(1)") == "'=IMPORTXML(1)"


def test_log_normalization_extracts_correlation_without_creating_loki_labels():
    row = _normalize_loki_row(
        {
            "stream": {"service": "alphatrade-app", "level": "info"},
            "values": [
                [
                    "1710000000000000000",
                    '{"message":{"path":"/api/health","correlation_id":"trace-123","access_token":"hidden"}}',
                ]
            ],
        },
        0,
    )
    assert row.labels["correlation_id"] == "trace-123"
    assert (
        row.message
        == '{"path": "/api/health", "correlation_id": "trace-123", "access_token": "[redacted]"}'
    )
