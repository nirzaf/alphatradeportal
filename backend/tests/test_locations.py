import pytest
from app.modules.buyers.locations import (
    SRI_LANKA_PROVINCES,
    DISTRICT_TO_PROVINCE,
    DISTRICT_CITIES,
    normalize_province,
    normalize_district,
    validate_sri_lankan_location,
)


def test_sri_lanka_province_and_district_mapping():
    assert "Colombo" in SRI_LANKA_PROVINCES["Western"]
    assert "Kandy" in SRI_LANKA_PROVINCES["Central"]
    assert "Galle" in SRI_LANKA_PROVINCES["Southern"]
    assert "Jaffna" in SRI_LANKA_PROVINCES["Northern"]
    assert "Batticaloa" in SRI_LANKA_PROVINCES["Eastern"]
    assert "Kurunegala" in SRI_LANKA_PROVINCES["North Western"]
    assert "Anuradhapura" in SRI_LANKA_PROVINCES["North Central"]
    assert "Badulla" in SRI_LANKA_PROVINCES["Uva"]
    assert "Ratnapura" in SRI_LANKA_PROVINCES["Sabaragamuwa"]


def test_reference_dataset_is_populated():
    # 2170 raw city entries; 7 duplicate names within a district are deduplicated
    assert sum(len(cities) for cities in DISTRICT_CITIES.values()) == 2163
    assert all(len(DISTRICT_CITIES[district]) > 0 for district in DISTRICT_CITIES)


def test_validate_sri_lankan_location_valid():
    prov, dist, city = validate_sri_lankan_location("Western", "Colombo", "Pettah")
    assert prov == "Western"
    assert dist == "Colombo"
    assert city == "Pettah"


def test_validate_sri_lankan_location_infers_province():
    prov, dist, city = validate_sri_lankan_location(None, "Galle", " Galle ")
    assert prov == "Southern"
    assert dist == "Galle"
    assert city == "Galle"


def test_validate_sri_lankan_location_mismatch_raises():
    with pytest.raises(ValueError, match="belongs to 'Western' province, not 'Central'"):
        validate_sri_lankan_location("Central", "Colombo", "Pettah")


def test_validate_rejects_unknown_district():
    with pytest.raises(ValueError, match="Unknown district"):
        validate_sri_lankan_location("Western", "Atlantis", "Pettah")


def test_validate_rejects_fabricated_province():
    with pytest.raises(ValueError, match="Unknown province 'FakeProvince'"):
        validate_sri_lankan_location("FakeProvince", "Colombo", "Pettah")


def test_validate_rejects_city_from_another_district():
    with pytest.raises(ValueError, match="not a recognised city in district 'Kandy'"):
        validate_sri_lankan_location(None, "Kandy", "Pettah")


def test_validate_rejects_unknown_city():
    with pytest.raises(ValueError, match="not a recognised city"):
        validate_sri_lankan_location(None, "Colombo", "Not A Real City")


def test_normalize_helpers():
    assert normalize_province(" western ") == "Western"
    assert normalize_district(" kandy ") == "Kandy"
    assert normalize_province(None) is None
    assert normalize_district(None) is None
    assert normalize_district("not-a-district") is None
    assert normalize_province("not-a-province") is None