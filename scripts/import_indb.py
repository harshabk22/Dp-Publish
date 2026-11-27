#!/usr/bin/env python3
"""
Deterministic INDB 2024 + IFCT 2017 catalog enricher & recipe importer.

Streams ANUVAAD_INDB_2024.xlsx and recipes.xlsx in memory (no binary temp artifacts),
preserves existing food IDs 1..176 in data/foods.json, enriches missing sodium, potassium,
saturated fat, and free sugar values from verified INDB records, and appends cooked Indian
recipes + key IFCT fruits/vegetables starting at id = 1001 with zero name/alias collisions.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import urllib.request
from pathlib import Path
from typing import Any

import openpyxl

INDB_XLSX_URL = "https://www.anuvaad.org.in/wp-content/uploads/2020/07/ANUVAAD_INDB_2024.xlsx"
RECIPES_XLSX_URL = "https://raw.githubusercontent.com/lindsayjaacks/Indian-Nutrient-Databank-INDB-/main/recipes.xlsx"

STARCHY_TUBER_RE = re.compile(
    r"\b(potato|potatoes|aloo|alu|sweet potato|shakarkand|yam|colocasia|arbi|tapioca|cassava|fries|chips)\b",
    re.I,
)
DAIRY_ING_RE = re.compile(
    r"\b(milk|curd|dahi|yogurt|paneer|cheese|ghee|butter|cream|malai|khoya|mawa|chena|rabri|lassi|chaas|buttermilk|condensed milk|whey)\b",
    re.I,
)
EGG_ING_RE = re.compile(r"\b(egg|eggs|anda|yolk|albumen|omelette|mayonnaise)\b", re.I)
NONVEG_ING_RE = re.compile(
    r"\b(chicken|mutton|lamb|goat|fish|prawn|prawns|shrimp|crab|beef|pork|meat|keema|tuna|salmon|rohu|pomfret|hilsa|katla|surmai|duck|turkey|bacon|ham|sausage|anchovy|sardine|squid|octopus|clam)\b",
    re.I,
)
JAIN_ING_RE = re.compile(
    r"\b(onion|onions|pyaz|shallot|garlic|lahsun|potato|potatoes|aloo|alu|carrot|carrots|gajar|beetroot|radish|mooli|turnip|yam|colocasia|arbi|ginger|mushroom|tapioca|sweet potato)\b",
    re.I,
)

ALLERGEN_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("dairy", DAIRY_ING_RE),
    ("egg", EGG_ING_RE),
    ("peanut", re.compile(r"\b(peanut|peanuts|groundnut|groundnuts|moongphali)\b", re.I)),
    ("tree_nut", re.compile(r"\b(almond|cashew|walnut|pistachio|hazelnut|pecan|badam|kaju|akhrot|pista)\b", re.I)),
    ("soy", re.compile(r"\b(soy|soya|soybean|tofu|edamame)\b", re.I)),
    ("wheat", re.compile(r"\b(wheat|atta|maida|semolina|suji|sooji|rava|rawa|dalia|vermicelli|bread|naan|roti|chapati|paratha|poori|puri|macaroni|noodles|pasta|biscuit|rusk|cake|pastry)\b", re.I)),
    ("fish", re.compile(r"\b(fish|salmon|tuna|rohu|pomfret|hilsa|katla|surmai|sardine|anchovy|mackerel)\b", re.I)),
    ("shellfish", re.compile(r"\b(prawn|prawns|shrimp|crab|lobster|clam|oyster|mussel|squid)\b", re.I)),
    ("sesame", re.compile(r"\b(sesame|gingelly|til)\b", re.I)),
]


def fetch_bytes(url_or_path: str) -> bytes:
    p = Path(url_or_path)
    if p.exists():
        return p.read_bytes()
    req = urllib.request.Request(url_or_path, headers={"User-Agent": "MessMate-INDB-Importer/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def fnum(val: Any, default: float = 0.0) -> float:
    try:
        v = float(val)
        return v if v == v and abs(v) != float("inf") else default
    except (TypeError, ValueError):
        return default


def r1(val: float) -> float:
    return round(val * 10.0) / 10.0


def r2(val: float) -> float:
    return round(val * 100.0) / 100.0


def map_serving_unit(serv_unit: str) -> str:
    su = (serv_unit or "").strip().lower()
    if su in ("small bowl", "katori", "soup bowl"):
        return "small_bowl"
    if su in ("bowl", "serving bowl", "curry bowl", "salad bowl", "big bowl"):
        return "standard_bowl"
    if su in ("plate", "dish", "thali"):
        return "dinner_plate"
    if su in ("cup", "tea cup", "coffee cup", "mug", "glass", "tall glass"):
        return "cup_mug"
    if su in ("tablespoon", "tbsp", "spoon"):
        return "tablespoon"
    if su:
        return "slice_piece"
    return "standard_bowl"


def approx_ing_grams(amount: Any, unit: Any) -> float:
    qty = fnum(amount, 0.0)
    if qty <= 0:
        return 0.0
    u = str(unit or "").strip().lower()
    if u in ("g", "gm", "gms", "ml"):
        return qty
    if u in ("c", "cup", "cups"):
        return qty * 200.0
    if u in ("tbsp", "t", "tablespoon"):
        return qty * 15.0
    if u in ("tsp", "teaspoon"):
        return qty * 5.0
    if u in ("kg", "l"):
        return qty * 1000.0
    return qty * 50.0


def split_recipe_names(raw_name: str) -> tuple[str, list[str]]:
    cleaned = re.sub(r"\s+", " ", raw_name).strip()
    paren_match = re.search(r"\(([^)]+)\)", cleaned)
    base = re.sub(r"\s*\([^)]*\)", "", cleaned).strip().lower()
    # Strip any unmatched stray parentheses, brackets, or trailing punctuation
    base = re.sub(r"[()\[\]]+", "", base).strip()
    base = re.sub(r"[,/]+$", "", base).strip()
    aliases: list[str] = []
    if paren_match:
        inner = re.sub(r"[()\[\]]+", "", paren_match.group(1)).strip().lower()
        orig_inner = paren_match.group(1).strip()
        words = orig_inner.split()
        is_latin = (
            len(words) == 2
            and words[0][:1].isupper()
            and words[1][:1].islower()
            and words[1].endswith(("a", "is", "us", "um", "ae", "ii", "i"))
        )
        if not is_latin and 2 <= len(inner) <= 45 and inner != base:
            aliases.append(inner)
    return base, aliases


SIZE_STOPWORDS = {
    "big", "small", "medium", "average", "local", "hybrid", "all", "varieties",
    "seeded", "seedless", "round", "long", "flesh", "only", "whole", "fresh",
    "poultry", "country", "hen", "black", "green", "red", "white", "brown",
    "ripe", "oval", "kashmir", "banganapalli", "gulabkhas", "himsagar",
    "kesar", "neelam", "paheri", "totapari",
}

PRESERVE_DISTINCT_KEYS = {
    "brown rice", "white rice", "raw brown rice", "green tea", "black tea",
    "black gram", "green gram", "red gram", "white sauce", "brown sauce",
    "apple green", "green apple", "black olive", "green olive",
    "tomato green", "raw mango", "mango green raw",
}


def canonical_stem_key(name: str) -> str:
    raw = re.sub(r"[^a-z0-9\s]", " ", name.lower()).strip()
    raw = re.sub(r"\s+", " ", raw)
    if raw in PRESERVE_DISTINCT_KEYS:
        return raw
    tokens = [t for t in raw.split() if t and t not in SIZE_STOPWORDS]
    # Normalize plurals like eggs->egg, tomatoes->tomato, potatoes->potato
    norm_tokens: list[str] = []
    for t in tokens:
        if t.endswith("es") and len(t) > 4:
            t = t[:-2]
        elif t.endswith("s") and not t.endswith("ss") and len(t) > 3:
            t = t[:-1]
        norm_tokens.append(t)
    return " ".join(sorted(set(norm_tokens)))


def is_macro_kcal_consistent(kcal: float, p: float, c: float, f: float) -> bool:
    if kcal <= 0:
        return False
    if p + c + f > 105.0:
        return False
    est = p * 4.0 + c * 4.0 + f * 9.0
    if kcal > 20.0 and abs(est - kcal) > max(80.0, kcal * 0.45):
        return False
    return True


def infer_recipe_group(name: str, ps: str, nin_group: str) -> str:
    n = name.lower()
    g = (nin_group or "").strip()
    if g == "Green leafy vegetables":
        return "Loose Greens & Salads"
    if g == "Other vegetables":
        return "Vegetables"
    if g == "Fruits":
        return "Fruits"
    if g == "Grain legumes":
        return "Legumes and Pulses"
    if g == "Cereals and millets":
        return "Grains & Breads"
    if g in ("Nuts and oil seeds",):
        return "Dense Proteins"
    if g == "Milk and milk products":
        return "Dairy Products"
    if g == "Egg and egg products":
        return "Eggs & Poultry"
    if g in ("Animal meat", "Poultry"):
        return "Meat & Poultry"
    if g in ("Marine fish", "Marine shellfish", "Marine Mollusks", "Freshwater fish and shellfish"):
        return "Fish & Seafood"
    if g in ("Roots and tubers",):
        return "Vegetables"
    if g == "Sugars":
        return "Sweets & Desserts"
    if g.startswith("Condiments"):
        return "Condiments & Sauces"

    if any(w in n for w in ("chicken", "mutton", "lamb", "goat", "keema", "meat", "pork", "beef", "nihari", "paya")):
        return "Meat & Poultry"
    if any(w in n for w in ("fish", "prawn", "shrimp", "crab", "rohu", "pomfret", "hilsa", "tuna", "salmon")):
        return "Fish & Seafood"
    if any(w in n for w in ("egg", "omelette", "bhurji egg", "anda")):
        return "Eggs & Poultry"
    if any(w in n for w in ("tea", "coffee", "juice", "lassi", "milkshake", "cooler", "lemonade", "panna", "punch", "buttermilk", "chaas", "smoothie", "coco", "egg nog")):
        return "Beverages"
    if any(w in n for w in ("kheer", "halwa", "laddu", "laddoo", "barfi", "burfi", "gulab jamun", "jalebi", "rasgulla", "payasam", "pudding", "cake", "custard", "ice cream", "mithai", "shrikhand", "rabri", "kulfi", "chikki", "sheera", "modak", "peda", "sandesh")):
        return "Sweets & Desserts"
    if any(w in n for w in ("salad", "kachumber", "kosambari")):
        return "Salads"
    if any(w in n for w in ("dal", "sambar", "rasam", "kadhi", "soup", "shorba", "rajma", "chole", "chana")):
        return "Liquids, Soups & Dal"
    if any(w in n for w in ("roti", "chapati", "paratha", "parantha", "poori", "puri", "naan", "kulcha", "bhakri", "thepla", "idli", "dosa", "uttapam", "upma", "poha", "khichdi", "pulao", "rice", "biryani")):
        return "Cooked Grains"
    if any(w in n for w in ("sabzi", "bhaji", "sabji", "palak", "methi", "gobi", "bhindi", "baingan", "tinda", "tori", "lauki", "karela", "matar", "curry", "korma", "kofta")):
        return "Vegetables & Curries"
    if any(w in n for w in ("pakora", "bhajji", "samosa", "kachori", "vada", "sandwich", "cutlet", "tikki", "dhokla", "chaat", "bhel", "sev", "cookie", "biscuit", "muffin")):
        return "Snacks & Savouries"
    if any(w in n for w in ("chutney", "pickle", "achar", "sauce", "raita", "masala powder", "powder", "dip", "jam", "ketchup")):
        return "Condiments & Sauces"
    return "Mixed Dishes"


def infer_density(group: str, serv_unit: str) -> float:
    if group in ("Beverages", "Liquids, Soups & Dal"):
        return 1.0
    if group in ("Vegetables & Curries", "Dairy Products", "Mixed Dishes"):
        return 0.92
    if group in ("Loose Greens & Salads", "Salads"):
        return 0.45
    if group in ("Cooked Grains", "Grains & Breads"):
        return 0.8
    if "soup" in (serv_unit or "").lower() or "bowl" in (serv_unit or "").lower():
        return 0.92
    return 0.85


def load_indb_data(indb_bytes: bytes, recipes_bytes: bytes) -> tuple[dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    wb = openpyxl.load_workbook(io.BytesIO(indb_bytes), read_only=True, data_only=True)
    ws = wb["INDB"]
    it = ws.iter_rows(values_only=True)
    headers = list(next(it))
    idx = {h: i for i, h in enumerate(headers)}

    rows_by_code: dict[str, dict[str, Any]] = {}
    for raw in it:
        code = str(raw[idx["food_code"]] or "").strip()
        if not code:
            continue
        rows_by_code[code] = {h: raw[i] for h, i in idx.items() if i < len(raw)}

    wb_r = openpyxl.load_workbook(io.BytesIO(recipes_bytes), read_only=True, data_only=True)
    ws_r = wb_r["Sheet1"]
    it_r = ws_r.iter_rows(values_only=True)
    r_headers = list(next(it_r))
    r_idx = {h: i for i, h in enumerate(r_headers)}

    recipe_ings: dict[str, list[dict[str, Any]]] = {}
    for raw in it_r:
        rc = str(raw[r_idx["recipe_code"]] or "").strip()
        if not rc:
            continue
        ing_code = str(raw[r_idx["food_code"]] or "").strip()
        ing_name = str(raw[r_idx["food_name"]] or raw[r_idx["ingredient_name_org"]] or "").strip()
        grams = approx_ing_grams(raw[r_idx["amount"]], raw[r_idx["unit"]])
        recipe_ings.setdefault(rc, []).append({
            "food_code": ing_code,
            "food_name": ing_name,
            "grams": grams,
        })
    return rows_by_code, recipe_ings


def classify_diet_and_produce(
    name: str,
    group: str,
    chol_mg: float,
    ings: list[dict[str, Any]],
    rows_by_code: dict[str, dict[str, Any]],
) -> tuple[list[str], list[str], float, bool]:
    diet_flags: set[str] = set()
    allergens: set[str] = set()
    has_free_sugar_ing = False

    text_sources = [name.lower()]
    total_non_water_g = 0.0
    produce_ing_g = 0.0

    for ing in ings:
        ic = ing["food_code"]
        iname = ing["food_name"].lower()
        text_sources.append(iname)
        pref = "".join(ch for ch in ic if ch.isalpha())
        nin_g = str((rows_by_code.get(ic) or {}).get("food_group_nin") or "")

        if "water" in iname or (pref == "K" and "water" in iname):
            continue
        g = max(0.0, ing["grams"])
        total_non_water_g += g

        if pref == "I" or nin_g == "Sugars" or re.search(
            r"\b(sugar|jaggery|gur|honey|syrup|condensed milk|jam|squash|chocolate|caramel|molasses|juice)\b",
            iname,
        ):
            has_free_sugar_ing = True

        if pref == "L" or nin_g == "Milk and milk products":
            diet_flags.add("dairy")
            allergens.add("dairy")
        elif pref == "M" or nin_g == "Egg and egg products":
            diet_flags.add("egg")
            allergens.add("egg")
        elif pref in ("N", "O", "P", "Q", "R", "S") or nin_g in (
            "Animal meat", "Poultry", "Marine fish", "Marine shellfish", "Marine Mollusks", "Freshwater fish and shellfish"
        ):
            diet_flags.add("non_veg")
            if pref in ("P", "R", "S") or "fish" in nin_g.lower():
                allergens.add("fish")
            if pref in ("Q",) or "shellfish" in nin_g.lower() or "mollusk" in nin_g.lower():
                allergens.add("shellfish")
        elif pref == "F" or nin_g == "Roots and tubers":
            diet_flags.add("jain_avoid")
        elif pref in ("C", "D", "E") or nin_g in ("Green leafy vegetables", "Other vegetables", "Fruits"):
            if not STARCHY_TUBER_RE.search(iname):
                produce_ing_g += g

    combined_text = " ".join(text_sources)
    if NONVEG_ING_RE.search(combined_text):
        diet_flags.add("non_veg")
    if EGG_ING_RE.search(combined_text):
        diet_flags.add("egg")
    if DAIRY_ING_RE.search(combined_text):
        diet_flags.add("dairy")
    if chol_mg > 0.5 and "non_veg" not in diet_flags and "egg" not in diet_flags:
        diet_flags.add("dairy")
        allergens.add("dairy")
    if JAIN_ING_RE.search(combined_text):
        diet_flags.add("jain_avoid")

    for allergen, pat in ALLERGEN_RULES:
        if pat.search(combined_text):
            allergens.add(allergen)

    if group == "Sugars" or re.search(
        r"\b(juice|squash|lemonade|cooler|punch|milkshake|chai|tea|coffee|lassi|jamun|halwa|laddu|kheer|barfi|jalebi|rasgulla|cake|cookie|biscuit|ice cream|kulfi|custard)\b",
        name.lower(),
    ):
        has_free_sugar_ing = True

    if group in ("Beverages", "Sweets & Desserts", "Condiments", "Condiments & Sauces", "Fats & Oils"):
        produce_frac = 0.0
    elif total_non_water_g > 0 and produce_ing_g > 0:
        produce_frac = round(min(1.0, max(0.0, produce_ing_g / total_non_water_g)), 2)
        if produce_frac < 0.05:
            produce_frac = 0.0
    elif STARCHY_TUBER_RE.search(name):
        produce_frac = 0.0
    elif group in ("Fruits", "Loose Greens & Salads", "Salads", "Vegetables"):
        produce_frac = 1.0
    elif group == "Vegetables & Curries":
        produce_frac = 0.55
    else:
        produce_frac = 0.0

    return sorted(diet_flags), sorted(allergens), produce_frac, has_free_sugar_ing


def main() -> None:
    parser = argparse.ArgumentParser(description="Enrich data/foods.json with open ANUVAAD INDB 2024 data.")
    parser.add_argument("--indb", default=INDB_XLSX_URL, help="URL or local path to ANUVAAD_INDB_2024.xlsx")
    parser.add_argument("--recipes", default=RECIPES_XLSX_URL, help="URL or local path to recipes.xlsx")
    parser.add_argument("--catalog", default="data/foods.json", help="Path to data/foods.json")
    args = parser.parse_args()

    catalog_path = Path(args.catalog)
    existing: list[dict[str, Any]] = json.loads(catalog_path.read_text("utf8"))

    indb_bytes = fetch_bytes(args.indb)
    recipes_bytes = fetch_bytes(args.recipes)
    rows_by_code, recipe_ings = load_indb_data(indb_bytes, recipes_bytes)

    # Preserve clean base catalog snapshot (1..176) by stripping previously imported >= 1001 entries on re-runs
    existing = [f for f in existing if int(f.get("id", 0)) < 1001]

    indb_by_name: dict[str, dict[str, Any]] = {}
    for code, row in rows_by_code.items():
        base, aliases = split_recipe_names(str(row.get("food_name") or ""))
        for key in [base, *aliases]:
            if key and key not in indb_by_name:
                indb_by_name[key] = row

    # Track occupied names, aliases, and normalized stems to prevent both exact and semantic duplicates
    occupied: set[str] = set()
    occupied_stems: set[str] = set()
    for f in existing:
        n_low = f["name_en"].strip().lower()
        occupied.add(n_low)
        occupied_stems.add(canonical_stem_key(n_low))
        for a in f.get("aliases", []):
            a_low = a.strip().lower()
            occupied.add(a_low)
            occupied_stems.add(canonical_stem_key(a_low))

    # Add non-colliding staple aliases on core base foods (prevents "oats"->"oats burfi", "egg"->"egg nog", "chicken"->"chicken stew")
    extra_base_aliases = {
        2: ["chicken"],
        7: ["oats", "plain oats"],
        14: ["spinach paneer"],
        106: ["egg"],
        171: ["apples"],
        170: ["bananas"],
    }
    for f in existing:
        for al in extra_base_aliases.get(f["id"], []):
            if al not in occupied:
                f.setdefault("aliases", []).append(al)
                occupied.add(al)
                occupied_stems.add(canonical_stem_key(al))

    # 1. Enrich existing 1..176 records cleanly without breaking IDs or existing names
    enriched_existing = 0
    for f in existing:
        if f.get("micros") is None:
            f["micros"] = {}
        micros = f["micros"]
        candidates = [f["name_en"].strip().lower(), *(a.strip().lower() for a in f.get("aliases", []))]
        matched_row = next((indb_by_name[c] for c in candidates if c in indb_by_name), None)
        if matched_row:
            code = str(matched_row.get("food_code") or "")
            ps_m = str(matched_row.get("primarysource") or "").strip().lower()
            is_recipe_m = ps_m in ("asc_manual", "bfp_manual", "open_source_recipes")
            ings_m = recipe_ings.get(code, [])
            _, _, p_frac_m, has_sweet = classify_diet_and_produce(
                str(matched_row.get("food_name") or ""),
                f.get("food_group", ""),
                fnum(matched_row.get("cholesterol_mg")),
                ings_m,
                rows_by_code,
            )
            if "sodium_mg" not in micros and fnum(matched_row.get("sodium_mg")) > 0:
                micros["sodium_mg"] = r1(fnum(matched_row.get("sodium_mg")))
            if "potassium_mg" not in micros and fnum(matched_row.get("potassium_mg")) > 0:
                micros["potassium_mg"] = r1(fnum(matched_row.get("potassium_mg")))
            if "saturated_fat_g" not in micros and fnum(matched_row.get("sfa_mg")) > 0:
                micros["saturated_fat_g"] = r2(fnum(matched_row.get("sfa_mg")) / 1000.0)
            fs = fnum(matched_row.get("freesugar_g"), -1.0)
            if fs >= 0:
                if is_recipe_m and has_sweet:
                    micros["free_sugar_g"] = r2(fs)
                else:
                    micros["free_sugar_g"] = 0.0
                    micros["total_sugar_g"] = r2(fs)
            if "produce_fraction" not in f and p_frac_m > 0:
                f["produce_fraction"] = p_frac_m
            enriched_existing += 1
        elif "saturated_fat_g" not in micros and f.get("fat_g", 0) > 0:
            if f.get("food_group") in ("Dairy Products", "Fats & Oils"):
                micros["saturated_fat_g"] = r2(float(f["fat_g"]) * 0.55)

        if "produce_fraction" not in f:
            fg = f.get("food_group", "")
            nm = f["name_en"].lower()
            if STARCHY_TUBER_RE.search(nm):
                f["produce_fraction"] = 0.0
            elif fg in ("Fruits", "Loose Greens & Salads", "Salads", "Vegetables"):
                f["produce_fraction"] = 1.0
            elif fg in ("Vegetables & Curries", "Vegetables & Soups"):
                f["produce_fraction"] = 0.55

    # 2. Import verified INDB cooked recipes + core IFCT fruits/greens/milk/paneer/egg/roots
    STAPLE_ALIAS_BY_CODE = {
        "D075": ["tomato", "tomatoes"],
        "D076": ["tomato", "tomatoes"],
        "E025": ["grapes"],
        "E040": ["mango"],
        "F006": ["potato", "potatoes", "boiled potato"],
        "L002": ["milk", "cow milk"],
        "L003": ["paneer", "fresh paneer"],
    }
    next_id = max([f["id"] for f in existing], default=0)
    next_id = max(next_id + 1, 1001)
    added_records: list[dict[str, Any]] = []
    skipped_outliers = 0
    skipped_dups = 0

    for code, row in rows_by_code.items():
        ps = str(row.get("primarysource") or "").strip().lower()
        nin_group = str(row.get("food_group_nin") or "").strip()
        is_cooked_recipe = ps in ("asc_manual", "bfp_manual", "open_source_recipes")
        is_core_ifct_staple = ps == "ifct2017" and nin_group in (
            "Fruits",
            "Green leafy vegetables",
            "Other vegetables",
            "Grain legumes",
            "Cereals and millets",
            "Milk and milk products",
            "Egg and egg products",
            "Roots and tubers",
        )
        if not (is_cooked_recipe or is_core_ifct_staple):
            continue

        kcal = fnum(row.get("energy_kcal"))
        p_g = fnum(row.get("protein_g"))
        c_g = fnum(row.get("carb_g"))
        f_g = fnum(row.get("fat_g"))
        if not is_macro_kcal_consistent(kcal, p_g, c_g, f_g):
            skipped_outliers += 1
            continue

        raw_name = str(row.get("food_name") or "").strip()
        if not raw_name:
            continue

        # Fix upstream INDB typos before normalization
        raw_name = raw_name.replace("quial", "quail")
        base_name, candidate_aliases = split_recipe_names(raw_name)
        if not base_name or base_name in occupied:
            skipped_dups += 1
            continue

        # Skip any candidate whose stem already matches an existing food or previously imported variant
        # (unless distinct culinary preparations like raw vs ripe)
        stem = canonical_stem_key(base_name)
        alias_collision = any(a in occupied or canonical_stem_key(a) in occupied_stems for a in candidate_aliases)
        if (stem and stem in occupied_stems) or alias_collision:
            skipped_dups += 1
            continue

        extra_staple_aliases = STAPLE_ALIAS_BY_CODE.get(code, [])
        all_candidate_aliases = extra_staple_aliases + candidate_aliases

        # Filter non-colliding aliases
        final_aliases: list[str] = []
        for alias in all_candidate_aliases:
            al = alias.strip().lower()
            if al and al not in occupied and al != base_name:
                final_aliases.append(al)
                occupied.add(al)
        occupied.add(base_name)
        if stem:
            occupied_stems.add(stem)

        group = infer_recipe_group(base_name, ps, nin_group)
        serv_unit_raw = str(row.get("servings_unit") or "").strip()
        default_unit = map_serving_unit(serv_unit_raw)
        unit_kcal = fnum(row.get("unit_serving_energy_kcal"))
        if kcal > 0 and unit_kcal > 0:
            pop_grams = max(5.0, min(800.0, r1((unit_kcal / kcal) * 100.0)))
        else:
            pop_grams = 150.0 if group not in ("Fruits", "Snacks & Savouries") else 100.0

        ings = recipe_ings.get(code, [])
        chol_mg = fnum(row.get("cholesterol_mg"))
        diet_flags, allergen_tags, produce_frac, has_free_sugar = classify_diet_and_produce(
            raw_name, group, chol_mg, ings, rows_by_code
        )

        micros: dict[str, float] = {}
        for m_key, col, scale in (
            ("calcium_mg", "calcium_mg", 1.0),
            ("iron_mg", "iron_mg", 1.0),
            ("sodium_mg", "sodium_mg", 1.0),
            ("potassium_mg", "potassium_mg", 1.0),
            ("saturated_fat_g", "sfa_mg", 0.001),
            ("vitamin_a_mcg", "vita_ug", 1.0),
            ("magnesium_mg", "magnesium_mg", 1.0),
        ):
            val = fnum(row.get(col), -1.0)
            if val >= 0:
                scaled = val * scale
                if scaled > 0 or m_key in ("sodium_mg", "saturated_fat_g"):
                    micros[m_key] = r2(scaled) if m_key == "saturated_fat_g" else r1(scaled)

        fs_val = fnum(row.get("freesugar_g"), -1.0)
        if fs_val >= 0:
            if is_cooked_recipe and has_free_sugar:
                micros["free_sugar_g"] = r2(fs_val)
            else:
                micros["free_sugar_g"] = 0.0
                if fs_val > 0:
                    micros["total_sugar_g"] = r2(fs_val)

        rec: dict[str, Any] = {
            "id": next_id,
            "source": "INDB" if is_cooked_recipe else "IFCT2017",
            "source_code": code,
            "name_en": base_name,
            "aliases": final_aliases,
            "food_group": group,
            "density_g_per_ml": infer_density(group, serv_unit_raw),
            "kcal_per_100g": r1(kcal),
            "protein_g": r1(fnum(row.get("protein_g"))),
            "fat_g": r1(fnum(row.get("fat_g"))),
            "carb_g": r1(fnum(row.get("carb_g"))),
            "fibre_g": r1(fnum(row.get("fibre_g"))),
            "micros": micros,
            "default_unit": default_unit,
            "pop_grams_per_unit": pop_grams,
            "provenance_note": f"ANUVAAD INDB 2024 ({ps}, {code})" if is_cooked_recipe else f"ICMR-NIN IFCT 2017 via INDB 2024 ({code})",
            "produce_fraction": produce_frac,
        }
        if diet_flags:
            rec["diet_flags"] = diet_flags
        if allergen_tags:
            rec["allergen_tags"] = allergen_tags

        added_records.append(rec)
        next_id += 1

    merged = existing + added_records
    catalog_path.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf8")
    print(f"Done: preserved {len(existing)} base (enriched {enriched_existing}), appended {len(added_records)} INDB/IFCT entries (skipped {skipped_outliers} macro outliers, {skipped_dups} near-duplicates) -> total {len(merged)} foods.")


if __name__ == "__main__":
    main()
