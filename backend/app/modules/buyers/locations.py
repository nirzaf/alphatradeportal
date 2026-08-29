"""Sri Lankan location hierarchy and validation helpers.

Validation is strict: provinces, districts, and cities must exist in the
official reference dataset generated from
``packages/shared/src/data/srilankaLocations.ts``
(see ``scripts/generate_locations_data.py``).  Unknown or mismatched values
are rejected instead of being stored verbatim.
"""

import json
from pathlib import Path
from typing import Any

_LOCATION_DATA_PATH = Path(__file__).resolve().parent / "location_data.json"

with _LOCATION_DATA_PATH.open(encoding="utf-8") as _file:
    _LOCATION_DATA: dict[str, Any] = json.load(_file)

# Canonical English name -> entry, plus lowercase aliases for lookup
_PROVINCES: dict[str, dict[str, Any]] = _LOCATION_DATA["provinces"]
_DISTRICTS: dict[str, dict[str, Any]] = _LOCATION_DATA["districts"]
_CITIES_BY_DISTRICT: dict[str, list[str]] = _LOCATION_DATA["cities_by_district"]

_PROVINCES_BY_ID = {entry["id"]: name for name, entry in _PROVINCES.items()}

_PROVINCE_ALIASES: dict[str, str] = {}
for _name, _entry in _PROVINCES.items():
    _PROVINCE_ALIASES[_name.lower()] = _name
    for _alias in (_entry.get("name_si"), _entry.get("name_ta")):
        if _alias:
            _PROVINCE_ALIASES[_alias.strip().lower()] = _name

_DISTRICT_ALIASES: dict[str, str] = {}
for _name, _entry in _DISTRICTS.items():
    _DISTRICT_ALIASES[_name.lower()] = _name
    for _alias in (_entry.get("name_si"), _entry.get("name_ta")):
        if _alias:
            _DISTRICT_ALIASES[_alias.strip().lower()] = _name

# Canonical English district name -> set of canonical English city names
DISTRICT_CITIES: dict[str, set[str]] = {
    district_name: set(_CITIES_BY_DISTRICT.get(district["id"], []))
    for district_name, district in _DISTRICTS.items()
}

# Map of Province -> set of Districts (canonical English names)
SRI_LANKA_PROVINCES: dict[str, set[str]] = {}
for _district_name, _district in _DISTRICTS.items():
    SRI_LANKA_PROVINCES.setdefault(_district["province"], set()).add(_district_name)

DISTRICT_TO_PROVINCE: dict[str, str] = {
    _name.lower(): _district["province"] for _name, _district in _DISTRICTS.items()
}


def normalize_province(province: str | None) -> str | None:
    if not province or not province.strip():
        return None
    return _PROVINCE_ALIASES.get(province.strip().lower())


def normalize_district(district: str | None) -> str | None:
    if not district or not district.strip():
        return None
    return _DISTRICT_ALIASES.get(district.strip().lower())


def validate_sri_lankan_location(
    province: str | None = None,
    district: str | None = None,
    city: str | None = None,
) -> tuple[str | None, str | None, str | None]:
    """Validates province, district, and city against the Sri Lankan reference
    dataset.

    The district must be a known district.  When a province is supplied it
    must match the district's actual province; otherwise the province is
    inferred.  When a city is supplied it must belong to the district.

    Raises ValueError with a descriptive message on invalid combinations.
    Returns normalized (province, district, city) using canonical English names.
    """
    norm_province = normalize_province(province)
    norm_district = normalize_district(district)
    norm_city = city.strip() if city and city.strip() else None

    if province and province.strip() and norm_province is None:
        raise ValueError(
            f"Unknown province '{province}'. Province must be one of the 9 Sri Lankan provinces."
        )

    if norm_district is None:
        raise ValueError(
            f"Unknown district '{district}'. District must be one of the 25 Sri Lankan districts."
        )

    expected_province = DISTRICT_TO_PROVINCE[norm_district.lower()]
    if norm_province and norm_province.lower() != expected_province.lower():
        raise ValueError(
            f"District '{norm_district}' belongs to '{expected_province}' province, not '{norm_province}'"
        )
    norm_province = norm_province or expected_province

    if norm_city is not None:
        district_cities = DISTRICT_CITIES[norm_district]
        matching_city = next(
            (candidate for candidate in district_cities if candidate.lower() == norm_city.lower()),
            None,
        )
        if matching_city is None:
            raise ValueError(
                f"City '{norm_city}' is not a recognised city in district '{norm_district}'"
            )
        norm_city = matching_city

    return norm_province, norm_district, norm_city
