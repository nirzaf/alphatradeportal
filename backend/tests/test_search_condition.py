"""Catalog search condition (P3) tests.

The search condition drives PostgreSQL FTS prefix matching plus a trigram
ILIKE substring match (index ix_products_trgm_search from migration 023).
These tests pin the generated SQL fragment and its bound parameters.
"""

from app.modules.catalog.service import _build_search_condition


def params_of(condition):
    return condition.compile().params


def test_empty_and_whitespace_search_yield_no_condition():
    assert _build_search_condition(None) is None
    assert _build_search_condition("") is None
    assert _build_search_condition("   ") is None


def test_prefix_search_uses_fts_prefix_query():
    condition = _build_search_condition("colg")
    params = params_of(condition)
    assert params["prefix_query"] == "colg:*"
    assert params["pattern"] == "%colg%"
    assert params["search"] == "colg"


def test_substring_search_uses_trigram_iliike():
    condition = _build_search_condition("gate")
    params = params_of(condition)
    assert params["prefix_query"] == "gate:*"
    assert params["pattern"] == "%gate%"


def test_search_is_case_insensitive():
    condition = _build_search_condition("COLGATE")
    params = params_of(condition)
    assert params["prefix_query"] == "COLGATE:*"
    assert params["pattern"] == "%COLGATE%"
    assert "ILIKE" in str(condition)


def test_sku_search_keeps_token_together():
    condition = _build_search_condition("AT10")
    params = params_of(condition)
    assert params["prefix_query"] == "AT10:*"
    assert params["pattern"] == "%AT10%"


def test_pack_term_is_searchable():
    condition = _build_search_condition("box")
    assert "coalesce(pack, '')" in str(condition)
    assert params_of(condition)["pattern"] == "%box%"


def test_multiple_tokens_are_and_joined():
    condition = _build_search_condition("colgate toothpaste")
    params = params_of(condition)
    assert params["prefix_query"] == "colgate:* & toothpaste:*"
    assert params["pattern"] == "%colgate toothpaste%"


def test_extra_whitespace_is_normalized():
    condition = _build_search_condition("  colgate   toothpaste  ")
    params = params_of(condition)
    assert params["prefix_query"] == "colgate:* & toothpaste:*"
    assert params["pattern"] == "%colgate toothpaste%"


def test_special_characters_are_tokenized():
    condition = _build_search_condition("colgate®")
    params = params_of(condition)
    assert params["prefix_query"] == "colgate:*"
    assert params["pattern"] == "%colgate®%"


def test_search_condition_includes_all_product_fields():
    condition = str(_build_search_condition("tea"))
    for column in ("name", "sku", "category", "badge", "pack"):
        assert f"coalesce({column}, '')" in condition
