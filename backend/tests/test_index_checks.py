from app.platform.database.index_checks import EXPECTED_QUEUE_INDEXES, verify_index_rows


def complete_rows():
    return [
        {
            "index_schema": "public",
            "index_name": expected.name,
            "table_schema": "public",
            "table_name": expected.table,
            "key_parts": list(expected.key_parts),
            "predicate": expected.predicate,
            "is_unique": expected.unique,
            "is_valid": True,
            "is_ready": True,
        }
        for expected in EXPECTED_QUEUE_INDEXES
    ]


def test_queue_index_contract_accepts_all_migration_definitions():
    assert verify_index_rows(complete_rows()) == []


def test_queue_index_contract_reports_missing_and_structural_drift():
    rows = complete_rows()
    rows.pop()
    rows[0]["key_parts"] = ["wrong_key"]
    rows[1]["is_ready"] = False

    errors = verify_index_rows(rows)

    assert "missing public.ix_media_asset_jobs_claimable" in errors
    assert "ix_email_outbox_due: key definition mismatch" in errors
    assert "ix_sms_outbox_due: index is not ready" in errors


def test_queue_index_contract_accepts_postgres_rendered_predicates():
    rows = complete_rows()
    rendered_due = "status::text = 'pending'::text AND retry_count < 5"
    rows[0]["predicate"] = rendered_due
    rows[1]["predicate"] = rendered_due
    rendered_active = (
        "status::text = ANY (ARRAY['queued'::character varying, "
        "'processing'::character varying, 'provider_pending'::character varying]::text[])"
    )
    rows[2]["predicate"] = rendered_active
    rows[3]["predicate"] = rendered_active
    rows[5]["predicate"] = rendered_active
    rows[6]["predicate"] = rendered_active

    assert verify_index_rows(rows) == []
