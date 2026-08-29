import json
import os

repo_dir = "scratch/srilanka_cities"
target_file = "packages/shared/src/data/srilankaLocations.ts"

with open(os.path.join(repo_dir, "provinces.json"), encoding="utf-8") as f:
    provinces = json.load(f)

with open(os.path.join(repo_dir, "districts.json"), encoding="utf-8") as f:
    districts = json.load(f)

with open(os.path.join(repo_dir, "cities.json"), encoding="utf-8") as f:
    cities = json.load(f)

clean_provinces = [
    {
        "id": str(p["id"]),
        "name_en": p["name_en"].strip(),
        "name_si": p["name_si"].strip(),
        "name_ta": p["name_ta"].strip(),
    }
    for p in provinces
]

clean_districts = [
    {
        "id": str(d["id"]),
        "province_id": str(d["province_id"]),
        "name_en": d["name_en"].strip(),
        "name_si": d["name_si"].strip(),
        "name_ta": d["name_ta"].strip(),
    }
    for d in districts
]

clean_cities = []
for c in cities:
    item = {
        "id": str(c["id"]),
        "district_id": str(c["district_id"]),
        "name_en": c["name_en"].strip(),
        "name_si": c["name_si"].strip(),
        "name_ta": c["name_ta"].strip(),
    }
    postcode = c.get("postcode")
    if postcode and postcode not in ("NULL", "null", ""):
        item["postcode"] = str(postcode).strip()
    clean_cities.append(item)

ts_content = f"""// Generated from https://github.com/SKIDDOW/SriLankaCitiesDatabase.git
export type LocationProvince = {{
  id: string;
  name_en: string;
  name_si: string;
  name_ta: string;
}};

export type LocationDistrict = {{
  id: string;
  province_id: string;
  name_en: string;
  name_si: string;
  name_ta: string;
}};

export type LocationCity = {{
  id: string;
  district_id: string;
  name_en: string;
  name_si: string;
  name_ta: string;
  postcode?: string;
}};

export const PROVINCES: LocationProvince[] = {json.dumps(clean_provinces, ensure_ascii=False, indent=2)};

export const DISTRICTS: LocationDistrict[] = {json.dumps(clean_districts, ensure_ascii=False, indent=2)};

export const CITIES: LocationCity[] = JSON.parse({json.dumps(json.dumps(clean_cities, ensure_ascii=False))}) as LocationCity[];

export function getProvinces(): LocationProvince[] {{
  return PROVINCES;
}}

export function getDistrictsForProvince(provinceNameOrId?: string): LocationDistrict[] {{
  if (!provinceNameOrId) return DISTRICTS;
  const prov = PROVINCES.find(
    (p) =>
      p.id === provinceNameOrId ||
      p.name_en.toLowerCase() === provinceNameOrId.toLowerCase() ||
      p.name_si === provinceNameOrId ||
      p.name_ta === provinceNameOrId,
  );
  if (!prov) return DISTRICTS;
  return DISTRICTS.filter((d) => d.province_id === prov.id);
}}

export function getCitiesForDistrict(districtNameOrId?: string): LocationCity[] {{
  if (!districtNameOrId) return CITIES;
  const dist = DISTRICTS.find(
    (d) =>
      d.id === districtNameOrId ||
      d.name_en.toLowerCase() === districtNameOrId.toLowerCase() ||
      d.name_si === districtNameOrId ||
      d.name_ta === districtNameOrId,
  );
  if (!dist) return CITIES;
  return CITIES.filter((c) => c.district_id === dist.id);
}}

export function getProvinceForDistrict(districtNameOrId: string): LocationProvince | undefined {{
  const dist = DISTRICTS.find(
    (d) =>
      d.id === districtNameOrId ||
      d.name_en.toLowerCase() === districtNameOrId.toLowerCase() ||
      d.name_si === districtNameOrId ||
      d.name_ta === districtNameOrId,
  );
  if (!dist) return undefined;
  return PROVINCES.find((p) => p.id === dist.province_id);
}}
"""

os.makedirs(os.path.dirname(target_file), exist_ok=True)
with open(target_file, "w", encoding="utf-8") as f:
    f.write(ts_content)

print(
    f"Generated {target_file} with {len(clean_provinces)} provinces, {len(clean_districts)} districts, and {len(clean_cities)} cities."
)
