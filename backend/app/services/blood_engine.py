import base64
import logging
import os
import re
from datetime import date, datetime, timezone
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from app.services.gemini_client import run_structured_interaction

logger = logging.getLogger("bodylog.blood")

MarkerKey = str
MarkerStatus = Literal["low", "normal", "high", "borderline"]
DietPref = Literal["veg", "non_veg"]

BLOOD_DISCLAIMER = (
    "Informational lab summary & nutrition reference only—not a medical diagnosis "
    "or treatment plan. Always review lab results with a qualified doctor."
)

BLOOD_EXTRACTION_INSTRUCTION = (
    "You are a precise medical lab data extractor. Extract EVERY laboratory test row "
    "visibly printed in the uploaded blood report (PDF or image), across any panel "
    "(CBC, LFT, KFT, Lipid, Thyroid, Vitamins, Glucose, Electrolytes, etc.). "
    "Use canonical snake_case marker_key names for these core markers when present: "
    "hemoglobin, vitamin_d, vitamin_b12, iron, ferritin, fasting_glucose, hba1c, "
    "total_cholesterol, ldl, hdl, triglycerides, tsh. For all other printed tests "
    "(e.g., lymphocyte, monocytes, mchc, platelet_count, rbc_count, wbc_count, sgpt_alt, "
    "creatinine, uric_acid), use a clean normalized snake_case marker_key matching the printed name. "
    "NEVER invent, estimate, or guess missing tests or values. Omit rows without a clear numeric value. "
    "Extract exact printed numeric value, unit, printed ref_min/ref_max (if both numeric bounds exist), "
    "raw printed ref_range_text (e.g., '< 2', '13 - 17', 'Up to 150'), and any printed abnormal flag "
    "('L', 'H', 'Low', 'High', or null). Never output a diagnosis."
)

# Canonical alias mapping so core biomarkers keep consistent keys & Indian food guides
CANONICAL_MARKER_ALIASES: dict[str, str] = {
    "hb": "hemoglobin",
    "hgb": "hemoglobin",
    "haemoglobin": "hemoglobin",
    "hemoglobin": "hemoglobin",
    "vitamin_d": "vitamin_d",
    "vit_d": "vitamin_d",
    "vitamin_d3": "vitamin_d",
    "25_oh_vitamin_d": "vitamin_d",
    "25_hydroxy_vitamin_d": "vitamin_d",
    "cholecalciferol": "vitamin_d",
    "vitamin_b12": "vitamin_b12",
    "vit_b12": "vitamin_b12",
    "vitamin_b_12": "vitamin_b12",
    "cyanocobalamin": "vitamin_b12",
    "b12": "vitamin_b12",
    "iron": "iron",
    "serum_iron": "iron",
    "ferritin": "ferritin",
    "serum_ferritin": "ferritin",
    "fasting_glucose": "fasting_glucose",
    "glucose_fasting": "fasting_glucose",
    "fasting_blood_sugar": "fasting_glucose",
    "fbs": "fasting_glucose",
    "hba1c": "hba1c",
    "hb_a1c": "hba1c",
    "glycated_hemoglobin": "hba1c",
    "glycosylated_hemoglobin": "hba1c",
    "a1c": "hba1c",
    "total_cholesterol": "total_cholesterol",
    "cholesterol_total": "total_cholesterol",
    "cholesterol": "total_cholesterol",
    "ldl": "ldl",
    "ldl_c": "ldl",
    "ldl_cholesterol": "ldl",
    "hdl": "hdl",
    "hdl_c": "hdl",
    "hdl_cholesterol": "hdl",
    "triglycerides": "triglycerides",
    "triglyceride": "triglycerides",
    "tg": "triglycerides",
    "tsh": "tsh",
    "s_tsh": "tsh",
    "thyroid_stimulating_hormone": "tsh",
    "rbc": "rbc_count",
    "rbc_count": "rbc_count",
    "red_blood_cell_count": "rbc_count",
    "total_rbc": "rbc_count",
    "hematocrit": "hematocrit",
    "haematocrit": "hematocrit",
    "hct": "hematocrit",
    "pcv": "hematocrit",
    "packed_cell_volume": "hematocrit",
    "mchc": "mchc",
    "mcv": "mcv",
    "mch": "mch",
    "lymphocyte": "lymphocytes",
    "lymphocytes": "lymphocytes",
    "lymphocyte_count": "lymphocytes",
    "absolute_lymphocyte_count": "lymphocytes",
    "monocyte": "monocytes",
    "monocytes": "monocytes",
    "monocyte_count": "monocytes",
    "absolute_monocyte_count": "monocytes",
    "wbc": "wbc_count",
    "wbc_count": "wbc_count",
    "total_leukocyte_count": "wbc_count",
    "total_leucocyte_count": "wbc_count",
    "tlc": "wbc_count",
    "neutrophil": "neutrophils",
    "neutrophils": "neutrophils",
    "neutrophil_count": "neutrophils",
    "polymorphs": "neutrophils",
    "platelet": "platelet_count",
    "platelets": "platelet_count",
    "platelet_count": "platelet_count",
    "plt": "platelet_count",
}

# Standard adult fallback ranges used ONLY when the uploaded lab sheet omits ranges for core markers
FALLBACK_RANGES: dict[str, tuple[str, str, float | None, float | None]] = {
    "hemoglobin": ("Hemoglobin", "g/dL", 12.5, 17.0),
    "vitamin_d": ("Vitamin D (25-OH)", "ng/mL", 30.0, 100.0),
    "vitamin_b12": ("Vitamin B12", "pg/mL", 211.0, 911.0),
    "iron": ("Serum Iron", "mcg/dL", 60.0, 170.0),
    "ferritin": ("Ferritin", "ng/mL", 30.0, 300.0),
    "fasting_glucose": ("Fasting Glucose", "mg/dL", 70.0, 99.0),
    "hba1c": ("HbA1c", "%", 4.0, 5.6),
    "total_cholesterol": ("Total Cholesterol", "mg/dL", 125.0, 200.0),
    "ldl": ("LDL Cholesterol", "mg/dL", 0.0, 100.0),
    "hdl": ("HDL Cholesterol", "mg/dL", 40.0, 90.0),
    "triglycerides": ("Triglycerides", "mg/dL", 0.0, 150.0),
    "tsh": ("TSH", "mIU/L", 0.45, 4.5),
}


class ExtractedBloodMarker(BaseModel):
    marker_key: str
    display_name: str
    value: float
    unit: str
    ref_min: float | None = None
    ref_max: float | None = None
    ref_range_text: str | None = None
    printed_flag: str | None = None


class ExtractedBloodReportSchema(BaseModel):
    report_date: str | None = None
    lab_name: str | None = None
    markers: list[ExtractedBloodMarker]


class ClassifiedBloodMarker(BaseModel):
    marker_key: MarkerKey
    display_name: str
    value: float
    unit: str
    ref_min: float | None
    ref_max: float | None
    reference_source: Literal["lab_printed", "general_reference"]
    status: MarkerStatus


class FoodSuggestion(BaseModel):
    marker_key: MarkerKey
    title: str
    indian_foods: list[str]
    practical_note: str


RecommendationCategory = Literal[
    "targeted_nutrient",
    "supportive_recovery",
    "maintenance",
]


class NutritionRecommendation(BaseModel):
    category: RecommendationCategory
    triggered_by: list[str]
    title: str
    why_it_matters: str
    indian_foods: list[str]
    avoid_or_watch: list[str]


class BloodAnalyzeResponse(BaseModel):
    disclaimer: str
    report_date: str
    lab_name: str | None
    markers: list[ClassifiedBloodMarker]
    summary_notes: str
    food_suggestions: list[FoodSuggestion]
    nutrition_recommendations: list[NutritionRecommendation]
    doctor_prep_questions: list[str]
    model_used: str


class MarkerTrendPoint(BaseModel):
    report_id: str
    recorded_at: str
    value: float
    unit: str
    ref_min: float | None
    ref_max: float | None
    status: MarkerStatus


class MarkerTrendSeries(BaseModel):
    marker_key: MarkerKey
    display_name: str
    unit: str
    latest_value: float
    latest_status: MarkerStatus
    delta_from_previous: float | None
    points: list[MarkerTrendPoint]


class BloodTrendsResponse(BaseModel):
    disclaimer: str
    series: list[MarkerTrendSeries]


def normalize_marker_key(raw_key: str, display_name: str = "") -> str:
    """Normalize arbitrary lab marker names to clean snake_case and map core aliases."""
    candidate = re.sub(r"[^a-z0-9]+", "_", raw_key.strip().lower()).strip("_")
    if candidate in CANONICAL_MARKER_ALIASES:
        return CANONICAL_MARKER_ALIASES[candidate]

    name_candidate = re.sub(r"[^a-z0-9]+", "_", display_name.strip().lower()).strip("_")
    if name_candidate in CANONICAL_MARKER_ALIASES:
        return CANONICAL_MARKER_ALIASES[name_candidate]

    return candidate or name_candidate or "lab_marker"


def parse_reference_range_text(ref_range_text: str | None) -> tuple[float | None, float | None]:
    """Deterministically parse printed lab ranges like '13 - 17', '< 2', '> 40', 'Up to 150'."""
    if not ref_range_text:
        return None, None

    cleaned = ref_range_text.strip().replace(",", "").replace("–", "-").replace("—", "-")
    if not cleaned:
        return None, None

    range_match = re.search(
        r"(-?\d+(?:\.\d+)?)\s*(?:-|to)\s*(-?\d+(?:\.\d+)?)",
        cleaned,
        flags=re.IGNORECASE,
    )
    if range_match:
        low_val = float(range_match.group(1))
        high_val = float(range_match.group(2))
        return (low_val, high_val) if low_val <= high_val else (high_val, low_val)

    upper_match = re.search(
        r"(?:<=|<|up\s*to|below|under|less\s*than)\s*(-?\d+(?:\.\d+)?)",
        cleaned,
        flags=re.IGNORECASE,
    )
    if upper_match:
        return None, float(upper_match.group(1))

    lower_match = re.search(
        r"(?:>=|>|above|over|greater\s*than|at\s*least)\s*(-?\d+(?:\.\d+)?)",
        cleaned,
        flags=re.IGNORECASE,
    )
    if lower_match:
        return float(lower_match.group(1)), None

    return None, None


def _normalize_printed_flag(printed_flag: str | None) -> Literal["low", "high"] | None:
    if not printed_flag:
        return None
    token = printed_flag.strip().lower()
    if token in ("l", "low", "below", "decreased", "deficient"):
        return "low"
    if token in ("h", "high", "above", "elevated", "increased"):
        return "high"
    return None


def classify_marker_status(
    *,
    marker_key: MarkerKey,
    value: float,
    ref_min: float | None,
    ref_max: float | None,
    ref_range_text: str | None = None,
    printed_flag: str | None = None,
) -> tuple[MarkerStatus, float | None, float | None, Literal["lab_printed", "general_reference"]]:
    """Deterministically classify a blood marker value against lab ranges, printed flags, or adult fallbacks."""
    parsed_min, parsed_max = parse_reference_range_text(ref_range_text)
    lab_min = ref_min if ref_min is not None else parsed_min
    lab_max = ref_max if ref_max is not None else parsed_max
    has_lab_bounds = lab_min is not None or lab_max is not None
    normalized_flag = _normalize_printed_flag(printed_flag)

    fb_min: float | None = None
    fb_max: float | None = None
    if marker_key in FALLBACK_RANGES:
        _, _, fb_min, fb_max = FALLBACK_RANGES[marker_key]

    used_min = lab_min if has_lab_bounds else fb_min
    used_max = lab_max if has_lab_bounds else fb_max
    ref_source: Literal["lab_printed", "general_reference"] = (
        "lab_printed" if (has_lab_bounds or normalized_flag is not None) else "general_reference"
    )

    if used_min is not None and value < used_min:
        return "low", used_min, used_max, ref_source
    if used_max is not None and value > used_max:
        return "high", used_min, used_max, ref_source

    # Respect explicit lab flags ('L' / 'H') when printed on the sheet
    if normalized_flag == "low":
        return "low", used_min, used_max, ref_source
    if normalized_flag == "high":
        return "high", used_min, used_max, ref_source

    if used_min is not None and used_max is not None and used_max > used_min:
        band = (used_max - used_min) * 0.05
        near_low = used_min > 0 and value <= used_min + band
        near_high = value >= used_max - band
        if near_low or near_high:
            return "borderline", used_min, used_max, ref_source

    return "normal", used_min, used_max, ref_source


def build_food_suggestions(
    markers: list[ClassifiedBloodMarker],
    diet_pref: DietPref = "non_veg",
) -> list[FoodSuggestion]:
    """Deterministically map out-of-range core nutrient/metabolic markers to Indian foods."""
    suggestions: list[FoodSuggestion] = []
    seen_keys: set[MarkerKey] = set()

    for m in markers:
        if m.status == "normal" or m.marker_key in seen_keys:
            continue

        if m.marker_key in ("hemoglobin", "iron", "ferritin") and m.status == "low":
            seen_keys.add(m.marker_key)
            foods = [
                "Palak (spinach) & methi sabzi",
                "Roasted chana, rajma & kala chana",
                "Dates (khajoor) & black raisins",
                "Lemon juice / amla (Vitamin C pairing)",
            ]
            if diet_pref == "non_veg":
                foods.insert(0, "Whole eggs & lean meat/fish (heme iron)")
            suggestions.append(
                FoodSuggestion(
                    marker_key=m.marker_key,
                    title=f"Low {m.display_name} ({m.value} {m.unit})",
                    indian_foods=foods,
                    practical_note=(
                        "Pair plant iron with Vitamin C (lemon/amla) and avoid tea/coffee "
                        "within 60 minutes of iron-rich meals. Ask your doctor if supplementation is warranted."
                    ),
                )
            )

        elif m.marker_key == "vitamin_b12" and m.status == "low":
            seen_keys.add(m.marker_key)
            foods = (
                [
                    "Curd / dahi & buttermilk",
                    "Paneer & toned milk",
                    "B12-fortified nutritional yeast or breakfast oats",
                ]
                if diet_pref == "veg"
                else [
                    "Boiled whole eggs (2/day)",
                    "Grilled fish (rohu/mackerel) & chicken",
                    "Curd / dahi, paneer & toned milk",
                ]
            )
            suggestions.append(
                FoodSuggestion(
                    marker_key="vitamin_b12",
                    title=f"Low Vitamin B12 ({m.value} {m.unit})",
                    indian_foods=foods,
                    practical_note=(
                        "Vegetarian diets have limited active B12 sources. Discuss a targeted "
                        "B12 supplement dose with your physician."
                    ),
                )
            )

        elif m.marker_key == "vitamin_d" and m.status in ("low", "borderline"):
            seen_keys.add(m.marker_key)
            foods = [
                "15-20 min midday sunlight exposure",
                "Fortified toned milk & curd",
                "Sun-exposed mushrooms",
            ]
            if diet_pref == "non_veg":
                foods.append("Whole egg yolks & fatty fish")
            suggestions.append(
                FoodSuggestion(
                    marker_key="vitamin_d",
                    title=f"{m.status.title()} Vitamin D ({m.value} {m.unit})",
                    indian_foods=foods,
                    practical_note=(
                        "Diet alone rarely corrects low Vitamin D; confirm an appropriate "
                        "Vitamin D3 dosage with your doctor."
                    ),
                )
            )

        elif m.marker_key in ("fasting_glucose", "hba1c") and m.status in ("high", "borderline"):
            seen_keys.add(m.marker_key)
            suggestions.append(
                FoodSuggestion(
                    marker_key=m.marker_key,
                    title=f"Elevated {m.display_name} ({m.value} {m.unit})",
                    indian_foods=[
                        "Moong dal / besan chilla instead of refined breakfast items",
                        "Steamed moong sprouts, rajma & chole (high soluble fibre)",
                        "Whole wheat roti / jowar bhakri with kachumber salad first",
                    ],
                    practical_note=(
                        "Aim for 25-35g daily fibre, eat protein/salad before carbs, and take a "
                        "10-15 minute walk after meals."
                    ),
                )
            )

        elif (
            m.marker_key in ("total_cholesterol", "ldl", "triglycerides")
            and m.status in ("high", "borderline")
        ) or (m.marker_key == "hdl" and m.status == "low"):
            seen_keys.add(m.marker_key)
            foods = [
                "Rolled oats & broken wheat dalia (beta-glucan soluble fibre)",
                "Soaked almonds & walnuts (15g handful)",
                "Guava, apple & rajma/chole",
            ]
            if diet_pref == "non_veg":
                foods.append("Grilled fish (omega-3) instead of fried meats")
            suggestions.append(
                FoodSuggestion(
                    marker_key=m.marker_key,
                    title=f"{m.status.title()} {m.display_name} ({m.value} {m.unit})",
                    indian_foods=foods,
                    practical_note=(
                        "Cut deep-fried snacks, bakery trans fats, and excess ghee/butter; "
                        "prioritize soluble fibre and brisk cardio."
                    ),
                )
            )

        elif m.marker_key == "tsh" and m.status in ("high", "low", "borderline"):
            seen_keys.add(m.marker_key)
            suggestions.append(
                FoodSuggestion(
                    marker_key="tsh",
                    title=f"{m.status.title()} TSH ({m.value} {m.unit})",
                    indian_foods=[
                        "Regular iodized salt in home cooking",
                        "Selenium-rich whole grains, nuts & dal",
                        "Consistent protein & whole-food meal timing",
                    ],
                    practical_note=(
                        "Do not self-medicate or megadose iodine; ask your doctor whether "
                        "Free T3 / Free T4 follow-up is needed."
                    ),
                )
            )

    return suggestions


def _marker_trigger_label(m: ClassifiedBloodMarker) -> str:
    return f"{m.display_name} ({m.status.title()})"


def build_nutrition_recommendations(
    markers: list[ClassifiedBloodMarker],
    diet_pref: DietPref = "non_veg",
) -> list[NutritionRecommendation]:
    """Deterministically build Veg/Non-Veg Indian nutrition guidance across all lab panels."""
    recs: list[NutritionRecommendation] = []
    non_normal = [m for m in markers if m.status != "normal"]

    # 1. Hemoglobin / RBC / Hematocrit / Iron / Ferritin (low)
    iron_rbc_triggers = [
        m
        for m in non_normal
        if m.marker_key in ("hemoglobin", "rbc_count", "hematocrit", "iron", "ferritin")
        and m.status == "low"
    ]
    if iron_rbc_triggers:
        foods = (
            [
                "Whole eggs & lean chicken/fish",
                "Palak (spinach) & methi sabzi",
                "Roasted chana, rajma & kala chana",
                "Beetroot & pomegranate",
                "Dates (khajoor) & black raisins",
                "Amla / lemon juice (Vitamin C pairing)",
            ]
            if diet_pref == "non_veg"
            else [
                "Palak (spinach) & methi sabzi",
                "Roasted chana, rajma & kala chana",
                "Beetroot & pomegranate",
                "Dates (khajoor) & black raisins",
                "Sprouted moong & sesame (til)",
                "Amla / lemon juice (Vitamin C pairing)",
            ]
        )
        recs.append(
            NutritionRecommendation(
                category="targeted_nutrient",
                triggered_by=[_marker_trigger_label(m) for m in iron_rbc_triggers],
                title="Iron & Red Blood Cell Support",
                why_it_matters=(
                    "Dietary iron paired with Vitamin C supports normal hemoglobin and red blood cell "
                    "synthesis alongside clinical follow-up. Supportive nutrition only — never replaces medical care."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Avoid tea or coffee within 60 minutes of iron-rich meals (tannins reduce absorption)",
                    "Do not self-dose high-strength iron pills before confirming iron/ferritin with your doctor",
                ],
            )
        )

    # 2. MCHC / MCV / MCH (high, low, or borderline)
    rbc_index_triggers = [
        m for m in non_normal if m.marker_key in ("mchc", "mcv", "mch")
    ]
    if rbc_index_triggers:
        foods = (
            [
                "Whole eggs & grilled fish (B12)",
                "Curd / dahi & paneer",
                "Moong dal & masoor dal (folate)",
                "Palak & green leafy sabzi",
                "2.5-3.5L daily water / chaas",
            ]
            if diet_pref == "non_veg"
            else [
                "Curd / dahi & buttermilk (chaas)",
                "Paneer & toned milk",
                "Moong dal & masoor dal (folate)",
                "Palak & green leafy sabzi",
                "Soaked chana & sprouts",
            ]
        )
        recs.append(
            NutritionRecommendation(
                category="supportive_recovery",
                triggered_by=[_marker_trigger_label(m) for m in rbc_index_triggers],
                title="Supportive only — review RBC indices with a doctor",
                why_it_matters=(
                    "Red blood cell indices (MCHC, MCV, MCH) reflect cell size, hydration, and B12/folate/iron "
                    "balance, and require physician interpretation. Supportive hydration and B12/folate foods only."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Maintain steady daily hydration, especially before repeat blood tests",
                    "Ask your doctor if Vitamin B12, folate, or iron panel follow-up is warranted",
                ],
            )
        )

    # 3. Vitamin B12 (low / borderline)
    b12_triggers = [
        m for m in non_normal if m.marker_key == "vitamin_b12" and m.status in ("low", "borderline")
    ]
    if b12_triggers:
        foods = (
            [
                "Boiled whole eggs (2/day)",
                "Grilled fish (rohu/mackerel) & chicken",
                "Curd / dahi & paneer",
                "Toned milk & buttermilk",
            ]
            if diet_pref == "non_veg"
            else [
                "Curd / dahi (1-2 bowls daily)",
                "Paneer & toned milk",
                "Buttermilk (chaas)",
                "B12-fortified oats or cereal",
                "Fermented idli/dosa batter",
            ]
        )
        recs.append(
            NutritionRecommendation(
                category="targeted_nutrient",
                triggered_by=[_marker_trigger_label(m) for m in b12_triggers],
                title="Vitamin B12 Nutrition Support",
                why_it_matters=(
                    "Vitamin B12 supports nerve health and red blood cell formation. Indian staples help "
                    "maintain daily intake, though low levels often need doctor-guided supplementation."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Ask your doctor about targeted B12 supplementation and a repeat check in 8-12 weeks",
                    "Avoid skipping dairy or fortified foods on vegetarian diets",
                ],
            )
        )

    # 4. Vitamin D (low / borderline)
    vit_d_triggers = [
        m for m in non_normal if m.marker_key == "vitamin_d" and m.status in ("low", "borderline")
    ]
    if vit_d_triggers:
        foods = (
            [
                "15-20 min morning sunlight exposure",
                "Whole egg yolks & fatty fish (mackerel/sardines)",
                "Fortified toned milk & curd",
                "Sun-exposed mushrooms & ragi",
            ]
            if diet_pref == "non_veg"
            else [
                "15-20 min morning sunlight exposure",
                "Fortified toned milk & curd",
                "Sun-exposed mushrooms",
                "Sesame (til) & ragi staples",
            ]
        )
        recs.append(
            NutritionRecommendation(
                category="targeted_nutrient",
                triggered_by=[_marker_trigger_label(m) for m in vit_d_triggers],
                title="Vitamin D Support",
                why_it_matters=(
                    "Vitamin D supports calcium absorption, bone strength, and recovery. Sunlight and "
                    "fortified foods assist baseline intake alongside clinical dosing advice."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Confirm an appropriate Vitamin D3 dosage with your doctor before supplementing",
                    "Avoid megadosing fat-soluble Vitamin D without blood monitoring",
                ],
            )
        )

    # 5. Fasting Glucose / HbA1c (high / borderline)
    glucose_triggers = [
        m
        for m in non_normal
        if m.marker_key in ("fasting_glucose", "hba1c") and m.status in ("high", "borderline")
    ]
    if glucose_triggers:
        foods = [
            "Whole moong & steamed sprouts",
            "Methi leaves & besan chilla",
            "Rolled oats & broken wheat daliya",
            "Kachumber salad before roti/rice",
            "Boiled eggs / grilled chicken" if diet_pref == "non_veg" else "Paneer & soya chunks",
        ]
        recs.append(
            NutritionRecommendation(
                category="targeted_nutrient",
                triggered_by=[_marker_trigger_label(m) for m in glucose_triggers],
                title="Glycemic & High-Fibre Meal Support",
                why_it_matters=(
                    "Combining high-fibre vegetables, protein, and whole pulses slows glucose absorption "
                    "after meals. Supportive nutrition only — review glucose trends with your clinician."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Cut liquid sugar, packaged juices, and refined maida snacks",
                    "Take a 10-15 minute walk after main meals",
                ],
            )
        )

    # 6. Lipid Panel (LDL / Triglycerides / Total Cholesterol high or borderline, or HDL low)
    lipid_triggers = [
        m
        for m in non_normal
        if (
            m.marker_key in ("total_cholesterol", "ldl", "triglycerides")
            and m.status in ("high", "borderline")
        )
        or (m.marker_key == "hdl" and m.status == "low")
    ]
    if lipid_triggers:
        foods = [
            "Rolled oats & broken wheat daliya (soluble fibre)",
            "Ground flaxseeds (alsi) & walnuts",
            "Soaked almonds (10-15g)",
            "Rajma, chole & whole dal",
            "Grilled fatty fish (omega-3)" if diet_pref == "non_veg" else "Guava & apples",
        ]
        recs.append(
            NutritionRecommendation(
                category="targeted_nutrient",
                triggered_by=[_marker_trigger_label(m) for m in lipid_triggers],
                title="Lipid & Soluble-Fibre Support",
                why_it_matters=(
                    "Soluble fibre and unsaturated fats support healthier lipid balance alongside regular "
                    "cardio. Always review cardiovascular risk markers with your doctor."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Cut deep-fried snacks, bakery trans fats, and excess ghee/butter",
                    "Limit refined sugar and large white-rice portions if triglycerides are elevated",
                ],
            )
        )

    # 7. CBC / Immune Supportive Rules (Lymphocytes, Monocytes, WBC, Neutrophils, Platelets)
    immune_triggers = [
        m
        for m in non_normal
        if m.marker_key
        in ("lymphocytes", "monocytes", "wbc_count", "neutrophils", "platelet_count")
    ]
    if immune_triggers:
        foods = (
            [
                "Boiled eggs & grilled chicken (protein + zinc)",
                "Curd / dahi & dal",
                "Pumpkin seeds, peanuts & roasted chana (zinc)",
                "Amla, guava, lemon & bell peppers (Vitamin C)",
                "Palak & moong dal (folate)",
                "2.5-3.5L water / buttermilk",
            ]
            if diet_pref == "non_veg"
            else [
                "Dal, paneer, soya chunks & curd (daily protein)",
                "Pumpkin seeds, peanuts & roasted chana (zinc)",
                "Amla, guava, lemon & bell peppers (Vitamin C)",
                "Palak & moong dal (folate)",
                "2.5-3.5L water / buttermilk",
            ]
        )
        recs.append(
            NutritionRecommendation(
                category="supportive_recovery",
                triggered_by=[_marker_trigger_label(m) for m in immune_triggers],
                title="General Immune & Recovery Nutrition",
                why_it_matters=(
                    "Adequate protein, zinc, Vitamin C, folate, and hydration support normal cellular turnover. "
                    "Heavy training, poor sleep, or recent viral stress can shift WBC counts—always confirm with a doctor."
                ),
                indian_foods=foods,
                avoid_or_watch=[
                    "Avoid skipping meals or extreme crash deficits while immune markers are out of range",
                    "Prioritize 7-9h sleep & consider lighter training volume until reviewed by a doctor",
                ],
            )
        )

    # 8. All-Normal OR Generic Supportive Fallback so the card never appears empty
    if not recs:
        is_all_normal = len(non_normal) == 0
        foods = (
            [
                "Whole eggs, chicken/fish & curd (dahi)",
                "Dal, rajma & palak/seasonal sabzi",
                "Amla, lemon or seasonal fruit",
                "2.5-3L daily hydration",
            ]
            if diet_pref == "non_veg"
            else [
                "Paneer, soya chunks, dal & curd (dahi)",
                "Palak, seasonal sabzi & amla/lemon",
                "Whole wheat roti, oats & millets",
                "2.5-3L daily hydration",
            ]
        )
        if is_all_normal:
            recs.append(
                NutritionRecommendation(
                    category="maintenance",
                    triggered_by=[
                        "All Extracted Markers (Normal)" if markers else "General Wellness"
                    ],
                    title="Maintenance Blood Health Nutrition",
                    why_it_matters=(
                        "All extracted markers fall within reference ranges. Keep consistent protein, "
                        "iron + Vitamin C pairing, micronutrient variety, and steady daily hydration."
                    ),
                    indian_foods=foods,
                    avoid_or_watch=[
                        "Avoid prolonged low-protein crash dieting or chronic under-hydration",
                        "Repeat routine preventive blood panels every 6-12 months",
                    ],
                )
            )
        else:
            recs.append(
                NutritionRecommendation(
                    category="supportive_recovery",
                    triggered_by=[_marker_trigger_label(m) for m in non_normal[:4]],
                    title="Supportive Recovery & Hydration Nutrition",
                    why_it_matters=(
                        "Balanced protein, micronutrient-dense whole foods, and steady hydration support overall "
                        "recovery while you review these specific out-of-range markers with your doctor."
                    ),
                    indian_foods=foods,
                    avoid_or_watch=[
                        "Avoid crash dieting or skipping hydration around workouts",
                        "Share the flagged lab panel directly with your physician for targeted advice",
                    ],
                )
            )

    return recs


def _format_ref_label(m: ClassifiedBloodMarker) -> str:
    if m.ref_min is not None and m.ref_max is not None:
        return f"{m.ref_min}-{m.ref_max} {m.unit}"
    if m.ref_max is not None:
        return f"< {m.ref_max} {m.unit}"
    if m.ref_min is not None:
        return f"> {m.ref_min} {m.unit}"
    return f"printed range in {m.unit}"


def build_doctor_prep_questions(markers: list[ClassifiedBloodMarker]) -> list[str]:
    """Deterministically generate 3-5 concise clinic questions reflecting ALL abnormal markers."""
    abnormal = [m for m in markers if m.status in ("low", "high")]
    borderline = [m for m in markers if m.status == "borderline"]

    questions: list[str] = []
    for m in abnormal[:3]:
        ref_str = _format_ref_label(m)
        questions.append(
            f"My {m.display_name} measured {m.value} {m.unit} ({m.status} vs. {ref_str}) — "
            "what could explain this result and does it require follow-up testing or adjustment?"
        )

    if len(abnormal) > 3:
        extra_labels = ", ".join(
            f"{m.display_name} ({m.value} {m.unit}, {m.status})" for m in abnormal[3:]
        )
        questions.append(
            f"Alongside those results, these markers were also flagged out of range: {extra_labels} — "
            "should these be evaluated together or rechecked?"
        )

    if any(m.marker_key in ("vitamin_d", "vitamin_b12", "iron", "ferritin") and m.status == "low" for m in abnormal):
        questions.append(
            "What specific supplement dosage and re-test timeline (e.g., 8-12 weeks) "
            "would safely bring my deficient levels back into range?"
        )

    if borderline and len(questions) < 5:
        names = ", ".join(m.display_name for m in borderline[:3])
        questions.append(
            f"Are my borderline values ({names}) something to monitor with lifestyle habits before my next check-up?"
        )

    if not questions:
        questions = [
            "All extracted markers sit within reference ranges — when should I schedule my next routine blood panel?",
            "Given my training load and current diet, are there any preventive markers (e.g., Vitamin D, B12, Ferritin) you recommend adding next time?",
            "Are any current values near the edge of optimal for long-term metabolic and cardiovascular health?",
        ]

    return questions[:5]


def _normalize_date(raw_date: str | None) -> str:
    if raw_date:
        cleaned = raw_date.strip()[:10]
        try:
            date.fromisoformat(cleaned)
            return cleaned
        except ValueError:
            pass
    return datetime.now(timezone.utc).date().isoformat()


def _status_sort_rank(status: MarkerStatus) -> int:
    if status in ("low", "high"):
        return 0
    if status == "borderline":
        return 1
    return 2


def analyze_blood_report_file(
    *,
    file_bytes: bytes,
    mime_type: str,
    diet_pref: DietPref = "non_veg",
) -> BloodAnalyzeResponse:
    """Extract ALL printed lab markers with Gemini Vision and classify deterministically in Python."""
    if not file_bytes:
        raise ValueError("Uploaded blood report file is empty.")

    b64 = base64.b64encode(file_bytes).decode("ascii")
    if mime_type == "application/pdf":
        media_part: dict[str, Any] = {
            "type": "document",
            "data": b64,
            "mime_type": "application/pdf",
        }
    elif mime_type in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
        normalized_mime = "image/jpeg" if mime_type == "image/jpg" else mime_type
        media_part = {
            "type": "image",
            "data": b64,
            "mime_type": normalized_mime,
        }
    else:
        raise ValueError("Unsupported file type. Upload a PDF or JPEG/PNG image.")

    inputs: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                "Extract report_date (YYYY-MM-DD if visible), lab_name, and EVERY lab test row "
                "with a printed numeric result (CBC, LFT, KFT, Lipid, Thyroid, Vitamins, Glucose, etc.). "
                "Include printed ref_range_text (e.g., '< 2', '13 - 17') and printed_flag ('L' or 'H') when shown."
            ),
        },
        media_part,
    ]

    extracted, used_model = run_structured_interaction(
        system_instruction=BLOOD_EXTRACTION_INSTRUCTION,
        input_payload=inputs,
        schema_model=ExtractedBloodReportSchema,
        timeout_seconds=45.0,
        preferred_model_env="GEMINI_VISION_MODEL",
        minimal_thinking=True,
    )

    classified: list[ClassifiedBloodMarker] = []
    seen_keys: set[str] = set()
    for raw_marker in extracted.markers:
        normalized_key = normalize_marker_key(raw_marker.marker_key, raw_marker.display_name)
        if normalized_key in seen_keys:
            continue
        seen_keys.add(normalized_key)

        default_name = (
            FALLBACK_RANGES[normalized_key][0]
            if normalized_key in FALLBACK_RANGES
            else normalized_key.replace("_", " ").title()
        )
        default_unit = (
            FALLBACK_RANGES[normalized_key][1]
            if normalized_key in FALLBACK_RANGES
            else ""
        )
        status, r_min, r_max, r_src = classify_marker_status(
            marker_key=normalized_key,
            value=raw_marker.value,
            ref_min=raw_marker.ref_min,
            ref_max=raw_marker.ref_max,
            ref_range_text=raw_marker.ref_range_text,
            printed_flag=raw_marker.printed_flag,
        )
        classified.append(
            ClassifiedBloodMarker(
                marker_key=normalized_key,
                display_name=raw_marker.display_name.strip() or default_name,
                value=round(raw_marker.value, 3),
                unit=raw_marker.unit.strip() or default_unit,
                ref_min=r_min,
                ref_max=r_max,
                reference_source=r_src,
                status=status,
            )
        )

    # Sort abnormal (low/high) markers to the top, then borderline, then normal
    classified.sort(key=lambda m: _status_sort_rank(m.status))

    abnormal_markers = [m for m in classified if m.status in ("low", "high")]
    borderline_markers = [m for m in classified if m.status == "borderline"]
    if not classified:
        summary_notes = (
            "No blood markers could be read clearly from this file. "
            "Upload a sharper photo or original lab PDF."
        )
    elif not abnormal_markers and not borderline_markers:
        summary_notes = (
            f"Extracted {len(classified)} marker(s); all fall within reference ranges."
        )
    else:
        flagged_preview = ", ".join(
            f"{m.display_name} ({m.status})" for m in abnormal_markers[:4]
        )
        if len(abnormal_markers) > 4:
            flagged_preview += f" +{len(abnormal_markers) - 4} more"
        summary_notes = (
            f"Extracted {len(classified)} marker(s): {len(abnormal_markers)} out of range"
            + (f" ({flagged_preview})" if flagged_preview else "")
            + (f" and {len(borderline_markers)} borderline" if borderline_markers else "")
            + ". Review highlighted values with your doctor."
        )

    return BloodAnalyzeResponse(
        disclaimer=BLOOD_DISCLAIMER,
        report_date=_normalize_date(extracted.report_date),
        lab_name=extracted.lab_name.strip() if extracted.lab_name else None,
        markers=classified,
        summary_notes=summary_notes,
        food_suggestions=build_food_suggestions(classified, diet_pref=diet_pref),
        nutrition_recommendations=build_nutrition_recommendations(
            classified, diet_pref=diet_pref
        ),
        doctor_prep_questions=build_doctor_prep_questions(classified),
        model_used=used_model,
    )


def compute_blood_trends(rows: list[dict[str, Any]]) -> BloodTrendsResponse:
    """Group historical blood_markers rows chronologically per marker_key."""
    grouped: dict[str, list[MarkerTrendPoint]] = {}
    meta: dict[str, tuple[str, str]] = {}

    sorted_rows = sorted(rows, key=lambda r: str(r.get("recorded_at", "")))
    for row in sorted_rows:
        raw_key = row.get("marker_key")
        if not isinstance(raw_key, str) or not raw_key.strip():
            continue
        key = normalize_marker_key(raw_key, str(row.get("display_name") or ""))
        fb = FALLBACK_RANGES.get(key)
        meta[key] = (
            str(row.get("display_name") or (fb[0] if fb else key.replace("_", " ").title())),
            str(row.get("unit") or (fb[1] if fb else "")),
        )
        grouped.setdefault(key, []).append(
            MarkerTrendPoint(
                report_id=str(row.get("report_id", "")),
                recorded_at=str(row.get("recorded_at", "")),
                value=float(row["value"]),
                unit=str(row.get("unit") or (fb[1] if fb else "")),
                ref_min=float(row["ref_min"]) if row.get("ref_min") is not None else None,
                ref_max=float(row["ref_max"]) if row.get("ref_max") is not None else None,
                status=row.get("status", "normal"),
            )
        )

    series: list[MarkerTrendSeries] = []
    for key, points in grouped.items():
        display_name, unit = meta[key]
        latest = points[-1]
        delta = (
            round(latest.value - points[-2].value, 3) if len(points) >= 2 else None
        )
        series.append(
            MarkerTrendSeries(
                marker_key=key,
                display_name=display_name,
                unit=unit,
                latest_value=latest.value,
                latest_status=latest.status,
                delta_from_previous=delta,
                points=points,
            )
        )

    series.sort(key=lambda s: (_status_sort_rank(s.latest_status), s.display_name))
    return BloodTrendsResponse(disclaimer=BLOOD_DISCLAIMER, series=series)


def fetch_blood_trends_for_user(access_token: str | None) -> BloodTrendsResponse:
    """Fetch user's blood_markers from Supabase under RLS and return trends."""
    if not access_token:
        raise ValueError("Authorization Bearer token is required.")

    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not supabase_url or not supabase_anon_key:
        raise RuntimeError("SUPABASE_URL or SUPABASE_ANON_KEY not configured.")

    headers = {
        "apikey": supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
    }

    with httpx.Client(timeout=12.0) as client:
        resp = client.get(
            f"{supabase_url}/rest/v1/blood_markers",
            headers=headers,
            params={
                "select": "report_id,marker_key,display_name,value,unit,ref_min,ref_max,status,recorded_at",
                "order": "recorded_at.asc",
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(f"Unable to fetch blood trends ({resp.status_code}).")
        rows = resp.json()

    return compute_blood_trends(rows)
