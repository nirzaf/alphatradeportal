"""Regenerate backend/app/modules/buyers/location_data.json from the shared
Sri Lankan location dataset (packages/shared/src/data/srilankaLocations.ts).

Usage: PYTHONPATH=backend python scripts/generate_locations_data.py
"""

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE = REPO_ROOT / "packages/shared/src/data/srilankaLocations.ts"
TARGET = REPO_ROOT / "backend/app/modules/buyers/location_data.json"


def _extract_array(source_text: str, name: str) -> list[dict]:
    match = re.search(
        rf"export const {name}:\s*[^=]+=\s*(?P<body>\[.*?\]);", source_text, re.DOTALL
    )
    if not match:
        raise SystemExit(f"Could not extract '{name}' from {SOURCE}")
    return json.loads(match.group("body"))


def _extract_parsed_array(source_text: str, name: str) -> list[dict]:
    match = re.search(
        rf'export const {name}:\s*[^=]+=\s*JSON\.parse\("(?P<body>.*?)"\)',
        source_text,
        re.DOTALL,
    )
    if not match:
        raise SystemExit(f"Could not extract '{name}' from {SOURCE}")
    return json.loads(json.loads(f'"{match.group("body")}"'))


def main() -> None:
    source_text = SOURCE.read_text(encoding="utf-8")
    provinces = _extract_array(source_text, "PROVINCES")
    districts = _extract_array(source_text, "DISTRICTS")
    cities = _extract_parsed_array(source_text, "CITIES")

    province_by_id = {p["id"]: p for p in provinces}
    cities_by_district: dict[str, list[str]] = {}
    for city in cities:
        cities_by_district.setdefault(city["district_id"], []).append(city["name_en"])
    for names in cities_by_district.values():
        names.sort()

    data = {
        "provinces": {
            p["name_en"]: {
                "id": p["id"],
                "name_en": p["name_en"],
                "name_si": p["name_si"],
                "name_ta": p["name_ta"],
            }
            for p in provinces
        },
        "districts": {
            d["name_en"]: {
                "id": d["id"],
                "province_id": d["province_id"],
                "province": province_by_id[d["province_id"]]["name_en"],
                "name_en": d["name_en"],
                "name_si": d["name_si"],
                "name_ta": d["name_ta"],
            }
            for d in districts
        },
        "cities_by_district": {
            district_id: names
            for district_id, names in sorted(cities_by_district.items())
        },
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    total_cities = sum(len(names) for names in cities_by_district.values())
    print(
        f"Wrote {TARGET} ({len(provinces)} provinces, {len(districts)} districts, {total_cities} cities)"
    )


if __name__ == "__main__":
    main()
