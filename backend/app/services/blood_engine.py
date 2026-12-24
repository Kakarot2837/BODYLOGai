import base64
import logging
import os
from datetime import date, datetime, timezone
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from app.services.gemini_client import run_structured_interaction

logger = logging.getLogger("bodylog.blood")

MarkerKey = Literal[
    "hemoglobin",
    "vitamin_d",
    "vitamin_b12",
    "iron",
    "ferritin",
    "fasting_glucose",
    "hba1c",
    "total_cholesterol",
    "ldl",
    "hdl",
    "triglycerides",
    "tsh",
]

MarkerStatus = Literal["low", "normal", "high", "borderline"]
DietPref = Literal["veg", "non_veg"]

BLOOD_DISCLAIMER = (
    "Informational lab summary & nutrition reference only—not a medical diagnosis "
    "or treatment plan. Always review lab results with a qualified doctor."
)

BLOOD_EXTRACTION_INSTRUCTION = (
    "You are a precise medical lab data extractor. Extract ONLY the laboratory test "
    "results visibly printed in the uploaded blood report (PDF or image) for these 12 "
    "marker_key values: hemoglobin, vitamin_d, vitamin_b12, iron, ferritin, "
    "fasting_glucose, hba1c, total_cholesterol, ldl, hdl, triglycerides, tsh. "
    "NEVER invent, estimate, or guess missing markers. Omit any marker not explicitly "
    "printed in the document. Extract exact printed numeric value, unit, and printed "
    "ref_min / ref_max if shown (or null if not printed). Never output a diagnosis."
)

# Standard adult fallback ranges used ONLY when the uploaded lab sheet omits ref_min/ref_max
FALLBACK_RANGES: dict[MarkerKey, tuple[str, str, float | None, float | None]] = {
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
    marker_key: MarkerKey
    display_name: str
    value: float
    unit: str
    ref_min: float | None = None
    ref_max: float | None = None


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


class BloodAnalyzeResponse(BaseModel):
    disclaimer: str
    report_date: str
    lab_name: str | None
    markers: list[ClassifiedBloodMarker]
    summary_notes: str
    food_suggestions: list[FoodSuggestion]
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


def classify_marker_status(
    *,
    marker_key: MarkerKey,
    value: float,
    ref_min: float | None,
    ref_max: float | None,
) -> tuple[MarkerStatus, float | None, float | None, Literal["lab_printed", "general_reference"]]:
    """Deterministically classify a blood marker value against lab or general adult ranges."""
    _, _, fb_min, fb_max = FALLBACK_RANGES[marker_key]
    used_min = ref_min if ref_min is not None else fb_min
    used_max = ref_max if ref_max is not None else fb_max
    ref_source: Literal["lab_printed", "general_reference"] = (
        "lab_printed" if (ref_min is not None or ref_max is not None) else "general_reference"
    )

    if used_min is not None and value < used_min:
        return "low", used_min, used_max, ref_source
    if used_max is not None and value > used_max:
        return "high", used_min, used_max, ref_source

    if used_min is not None and used_max is not None and used_max > used_min:
        band = (used_max - used_min) * 0.05
        # Only flag lower borderline when lower bound > 0
        near_low = used_min > 0 and value <= used_min + band
        near_high = value >= used_max - band
        if near_low or near_high:
            return "borderline", used_min, used_max, ref_source

    return "normal", used_min, used_max, ref_source


def build_food_suggestions(
    markers: list[ClassifiedBloodMarker],
    diet_pref: DietPref = "non_veg",
) -> list[FoodSuggestion]:
    """Deterministically map out-of-range markers to Indian nutrient-rich foods."""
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


def build_doctor_prep_questions(markers: list[ClassifiedBloodMarker]) -> list[str]:
    """Deterministically generate 3-5 concise questions for a clinic visit."""
    abnormal = [m for m in markers if m.status in ("low", "high")]
    borderline = [m for m in markers if m.status == "borderline"]

    questions: list[str] = []
    for m in abnormal[:3]:
        ref_str = (
            f"{m.ref_min}-{m.ref_max} {m.unit}"
            if m.ref_min is not None and m.ref_max is not None
            else f"reference range in {m.unit}"
        )
        questions.append(
            f"My {m.display_name} measured {m.value} {m.unit} ({m.status} vs. {ref_str}) — "
            "what follow-up test, diet adjustment, or supplementation do you recommend?"
        )

    if any(m.marker_key in ("vitamin_d", "vitamin_b12", "iron", "ferritin") and m.status == "low" for m in abnormal):
        questions.append(
            "What specific supplement dosage and re-test timeline (e.g., 8-12 weeks) "
            "would safely bring these levels back into range?"
        )

    if borderline and len(questions) < 4:
        names = ", ".join(m.display_name for m in borderline[:2])
        questions.append(
            f"Are my borderline values ({names}) something to monitor with lifestyle changes before my next check-up?"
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


def analyze_blood_report_file(
    *,
    file_bytes: bytes,
    mime_type: str,
    diet_pref: DietPref = "non_veg",
) -> BloodAnalyzeResponse:
    """Extract printed markers with Gemini Vision and classify deterministically in Python."""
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
                "Extract the printed report_date (YYYY-MM-DD if visible), lab_name, and all "
                "printed blood markers matching the schema. Omit any marker not visibly printed."
            ),
        },
        media_part,
    ]

    extracted, used_model = run_structured_interaction(
        system_instruction=BLOOD_EXTRACTION_INSTRUCTION,
        input_payload=inputs,
        schema_model=ExtractedBloodReportSchema,
        timeout_seconds=35.0,
        preferred_model_env="GEMINI_VISION_MODEL",
        minimal_thinking=True,
    )

    classified: list[ClassifiedBloodMarker] = []
    seen_keys: set[MarkerKey] = set()
    for raw_marker in extracted.markers:
        if raw_marker.marker_key in seen_keys:
            continue
        seen_keys.add(raw_marker.marker_key)
        default_name, default_unit, _, _ = FALLBACK_RANGES[raw_marker.marker_key]
        status, r_min, r_max, r_src = classify_marker_status(
            marker_key=raw_marker.marker_key,
            value=raw_marker.value,
            ref_min=raw_marker.ref_min,
            ref_max=raw_marker.ref_max,
        )
        classified.append(
            ClassifiedBloodMarker(
                marker_key=raw_marker.marker_key,
                display_name=raw_marker.display_name.strip() or default_name,
                value=round(raw_marker.value, 3),
                unit=raw_marker.unit.strip() or default_unit,
                ref_min=r_min,
                ref_max=r_max,
                reference_source=r_src,
                status=status,
            )
        )

    out_of_range_count = sum(1 for m in classified if m.status in ("low", "high"))
    borderline_count = sum(1 for m in classified if m.status == "borderline")
    if not classified:
        summary_notes = (
            "No supported blood markers could be read clearly from this file. "
            "Upload a sharper photo or original lab PDF."
        )
    elif out_of_range_count == 0 and borderline_count == 0:
        summary_notes = (
            f"Extracted {len(classified)} marker(s); all fall within reference ranges."
        )
    else:
        summary_notes = (
            f"Extracted {len(classified)} marker(s): {out_of_range_count} out of range "
            f"and {borderline_count} borderline. Review highlighted ranges with your doctor."
        )

    return BloodAnalyzeResponse(
        disclaimer=BLOOD_DISCLAIMER,
        report_date=_normalize_date(extracted.report_date),
        lab_name=extracted.lab_name.strip() if extracted.lab_name else None,
        markers=classified,
        summary_notes=summary_notes,
        food_suggestions=build_food_suggestions(classified, diet_pref=diet_pref),
        doctor_prep_questions=build_doctor_prep_questions(classified),
        model_used=used_model,
    )


def compute_blood_trends(rows: list[dict[str, Any]]) -> BloodTrendsResponse:
    """Group historical blood_markers rows chronologically per marker_key."""
    grouped: dict[MarkerKey, list[MarkerTrendPoint]] = {}
    meta: dict[MarkerKey, tuple[str, str]] = {}

    sorted_rows = sorted(rows, key=lambda r: str(r.get("recorded_at", "")))
    for row in sorted_rows:
        key = row.get("marker_key")
        if key not in FALLBACK_RANGES:
            continue
        typed_key: MarkerKey = key
        meta[typed_key] = (
            str(row.get("display_name") or FALLBACK_RANGES[typed_key][0]),
            str(row.get("unit") or FALLBACK_RANGES[typed_key][1]),
        )
        grouped.setdefault(typed_key, []).append(
            MarkerTrendPoint(
                report_id=str(row.get("report_id", "")),
                recorded_at=str(row.get("recorded_at", "")),
                value=float(row["value"]),
                unit=str(row.get("unit") or FALLBACK_RANGES[typed_key][1]),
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

    series.sort(key=lambda s: s.display_name)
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
