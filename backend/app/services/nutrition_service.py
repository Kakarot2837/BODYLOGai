import json
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, Field

from app.services.gemini_client import run_structured_interaction
from app.services.reality_engine import FitnessGoal

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "indian_foods.json"

MealType = Literal["breakfast", "lunch", "snack", "dinner"]
DietPref = Literal["veg", "non_veg"]

ROUGH_ESTIMATE_NOTE = "Rough visual estimate — edit grams if needed"

DIET_SYSTEM_INSTRUCTION = (
    "You are an Indian clinical sports nutritionist. Build practical, realistic daily "
    "Indian meal plans tailored to the exact target calories and macros. "
    "Respect diet_pref strictly ('veg' must contain ZERO meat, poultry, fish, or eggs; "
    "'non_veg' may include eggs, chicken, fish alongside Indian staples). "
    "When budget_mode is true, prioritize affordable Indian high-protein staples "
    "(soya chunks, whole eggs, roasted chana, moong/toor dal, curd, oats, peanuts, "
    "milk, roti, rice) and avoid expensive imported foods. "
    "For each of the 4 meals (breakfast, lunch, snack, dinner), provide a realistic "
    "swap_option with closely matched calories and protein."
)

FOOD_PHOTO_SYSTEM_INSTRUCTION = (
    "You are a nutrition analyst estimating rough macros from a meal photo. "
    "Identify the visible Indian or general food items, estimate conservative portion "
    "descriptions and macros, and never claim lab-grade precision."
)


class IndianFoodItem(BaseModel):
    id: str
    name: str
    category: str
    serving_desc: str
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fibre_g: float
    is_veg: bool


class MacroTargets(BaseModel):
    target_calories: int
    target_protein_g: int
    target_carbs_g: int
    target_fat_g: int
    target_fibre_g: int


class DietGenerateRequest(BaseModel):
    diet_pref: DietPref
    budget_mode: bool = False
    target_calories: int = Field(..., ge=1000, le=6000)
    weight_kg: float = Field(..., gt=20, le=400)
    fitness_goal: FitnessGoal = "lose_fat"
    lab_priorities: list[str] = Field(default_factory=list)


class MealOption(BaseModel):
    food_name: str
    quantity_desc: str
    calories: int
    protein_g: float
    carbs_g: float
    fat_g: float
    fibre_g: float


class PlannedMeal(BaseModel):
    meal_type: MealType
    primary: MealOption
    swap_option: MealOption
    prep_note: str = ""


class GeneratedDietPlanSchema(BaseModel):
    plan_title: str
    meals: list[PlannedMeal]


class DietGenerateResponse(MacroTargets):
    plan_title: str
    diet_pref: DietPref
    budget_mode: bool
    meals: list[PlannedMeal]
    planned_totals: dict[str, float]
    model_used: str


class FoodPhotoAnalyzeRequest(BaseModel):
    image_base64: str = Field(..., min_length=16)
    meal_type: MealType = "lunch"


class EstimatedFoodItem(BaseModel):
    food_name: str
    quantity_desc: str
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fibre_g: float


class FoodPhotoSchema(BaseModel):
    meal_summary: str
    items: list[EstimatedFoodItem]


class FoodPhotoAnalyzeResponse(BaseModel):
    meal_summary: str
    quantity_desc: str
    items: list[EstimatedFoodItem]
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fibre_g: float
    disclaimer: str
    model_used: str


class BarcodeLookupResponse(BaseModel):
    found: bool
    code: str
    product_name: str | None = None
    serving_desc: str | None = None
    calories: float | None = None
    protein_g: float | None = None
    carbs_g: float | None = None
    fat_g: float | None = None
    fibre_g: float | None = None
    message: str


_FOODS_CACHE: list[IndianFoodItem] | None = None


def _load_indian_foods() -> list[IndianFoodItem]:
    global _FOODS_CACHE
    if _FOODS_CACHE is None:
        raw = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        _FOODS_CACHE = [IndianFoodItem.model_validate(item) for item in raw]
    return _FOODS_CACHE


def search_indian_foods(query: str = "", limit: int = 30) -> list[IndianFoodItem]:
    """Search the curated Indian staple database case-insensitively."""
    foods = _load_indian_foods()
    q = query.strip().lower()
    if not q:
        return foods[:limit]

    tokens = [tok for tok in q.split() if tok]
    matches: list[tuple[int, IndianFoodItem]] = []
    for item in foods:
        haystack = f"{item.name} {item.category} {item.serving_desc}".lower()
        if all(tok in haystack for tok in tokens):
            score = 0 if item.name.lower().startswith(q) else 1
            matches.append((score, item))

    matches.sort(key=lambda pair: (pair[0], pair[1].name))
    return [item for _, item in matches[:limit]]


def compute_macro_targets(
    target_calories: int,
    weight_kg: float,
    fitness_goal: FitnessGoal,
) -> MacroTargets:
    """Deterministically compute daily protein, fat, carb, and fibre targets."""
    protein_per_kg = 2.0 if fitness_goal == "lose_fat" else 1.8
    raw_protein_g = round(weight_kg * protein_per_kg)
    max_protein_g = round((target_calories * 0.45) / 4.0)
    target_protein_g = max(50, min(raw_protein_g, max_protein_g))

    target_fat_g = max(35, round((target_calories * 0.25) / 9.0))
    remaining_kcal = target_calories - (target_protein_g * 4 + target_fat_g * 9)
    if remaining_kcal < 200:
        target_fat_g = max(30, round((target_calories * 0.20) / 9.0))
        remaining_kcal = target_calories - (target_protein_g * 4 + target_fat_g * 9)

    target_carbs_g = max(40, round(remaining_kcal / 4.0))
    target_fibre_g = max(22, round((target_calories / 1000.0) * 14.0))

    return MacroTargets(
        target_calories=target_calories,
        target_protein_g=target_protein_g,
        target_carbs_g=target_carbs_g,
        target_fat_g=target_fat_g,
        target_fibre_g=target_fibre_g,
    )


def generate_indian_diet_plan(payload: DietGenerateRequest) -> DietGenerateResponse:
    """Compute deterministic macros and generate a practical Indian meal plan via Gemini."""
    targets = compute_macro_targets(
        target_calories=payload.target_calories,
        weight_kg=payload.weight_kg,
        fitness_goal=payload.fitness_goal,
    )

    budget_line = (
        "BUDGET MODE ON: prioritize low-cost Indian staples (soya chunks, boiled eggs, "
        "dal, roasted chana, curd, peanuts, oats, toned milk, roti, rice)."
        if payload.budget_mode
        else "Standard Indian home-cooked & accessible fitness staples."
    )
    lab_line = ""
    cleaned_priorities = [p.strip() for p in payload.lab_priorities if p and p.strip()]
    if cleaned_priorities:
        lab_line = (
            "\nSupportive Lab Nutrition Focus (weave these whole foods naturally into meals "
            "while strictly honoring diet_pref and macro targets; make no medical claims): "
            f"{'; '.join(cleaned_priorities[:4])}\n"
        )

    prompt = (
        f"Generate a 1-day Indian meal plan ({payload.diet_pref}).\n"
        f"{budget_line}\n"
        f"{lab_line}"
        f"Exact daily macro targets (meals must sum closely to these):\n"
        f"- Calories: {targets.target_calories} kcal\n"
        f"- Protein: {targets.target_protein_g} g\n"
        f"- Carbs: {targets.target_carbs_g} g\n"
        f"- Fat: {targets.target_fat_g} g\n"
        f"- Fibre target: ~{targets.target_fibre_g} g\n"
        "Provide 4 meals in order: breakfast, lunch, snack, dinner. "
        "Include a realistic swap_option per meal with similar calories and protein."
    )

    plan, used_model = run_structured_interaction(
        system_instruction=DIET_SYSTEM_INSTRUCTION,
        input_payload=prompt,
        schema_model=GeneratedDietPlanSchema,
        timeout_seconds=25.0,
        preferred_model_env="GEMINI_FAST_MODEL",
        minimal_thinking=True,
    )

    total_cal = round(sum(m.primary.calories for m in plan.meals), 1)
    total_p = round(sum(m.primary.protein_g for m in plan.meals), 1)
    total_c = round(sum(m.primary.carbs_g for m in plan.meals), 1)
    total_f = round(sum(m.primary.fat_g for m in plan.meals), 1)
    total_fib = round(sum(m.primary.fibre_g for m in plan.meals), 1)

    return DietGenerateResponse(
        **targets.model_dump(),
        plan_title=plan.plan_title,
        diet_pref=payload.diet_pref,
        budget_mode=payload.budget_mode,
        meals=plan.meals,
        planned_totals={
            "calories": total_cal,
            "protein_g": total_p,
            "carbs_g": total_c,
            "fat_g": total_f,
            "fibre_g": total_fib,
        },
        model_used=used_model,
    )


def analyze_food_photo(payload: FoodPhotoAnalyzeRequest) -> FoodPhotoAnalyzeResponse:
    """Estimate rough meal macros from a photo using Gemini Vision."""
    inputs = [
        {
            "type": "text",
            "text": (
                f"Estimate rough calories, protein_g, carbs_g, fat_g, and fibre_g for this "
                f"{payload.meal_type} meal photo. Break into visible food items with conservative "
                "portion descriptions."
            ),
        },
        {
            "type": "image",
            "data": payload.image_base64.strip(),
            "mime_type": "image/jpeg",
        },
    ]

    parsed, used_model = run_structured_interaction(
        system_instruction=FOOD_PHOTO_SYSTEM_INSTRUCTION,
        input_payload=inputs,
        schema_model=FoodPhotoSchema,
        timeout_seconds=25.0,
        preferred_model_env="GEMINI_FAST_MODEL",
        minimal_thinking=True,
    )

    # Pure Python aggregation of itemized macros
    total_cal = round(sum(item.calories for item in parsed.items), 1)
    total_p = round(sum(item.protein_g for item in parsed.items), 1)
    total_c = round(sum(item.carbs_g for item in parsed.items), 1)
    total_f = round(sum(item.fat_g for item in parsed.items), 1)
    total_fib = round(sum(item.fibre_g for item in parsed.items), 1)

    return FoodPhotoAnalyzeResponse(
        meal_summary=parsed.meal_summary,
        quantity_desc=", ".join(f"{i.food_name} ({i.quantity_desc})" for i in parsed.items[:3]),
        items=parsed.items,
        calories=total_cal,
        protein_g=total_p,
        carbs_g=total_c,
        fat_g=total_f,
        fibre_g=total_fib,
        disclaimer=ROUGH_ESTIMATE_NOTE,
        model_used=used_model,
    )


def _pick_nutrient(nutriments: dict, base_key: str, prefer_serving: bool) -> float | None:
    suffix = "_serving" if prefer_serving else "_100g"
    alt_suffix = "_100g" if prefer_serving else "_serving"
    for key in (f"{base_key}{suffix}", f"{base_key}{alt_suffix}", base_key):
        val = nutriments.get(key)
        if isinstance(val, (int, float)):
            return round(float(val), 1)
    return None


def lookup_barcode_open_food_facts(code: str) -> BarcodeLookupResponse:
    """Query Open Food Facts API for packaged food macros."""
    cleaned = "".join(ch for ch in code.strip() if ch.isalnum())
    if not cleaned:
        return BarcodeLookupResponse(
            found=False,
            code=code,
            message="Invalid barcode — enter manually.",
        )

    url = f"https://world.openfoodfacts.org/api/v2/product/{cleaned}.json"
    headers = {"User-Agent": "BODYLOG-AI/1.0 (https://github.com/bodylog-ai)"}

    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.get(url, headers=headers)
            if resp.status_code != 200:
                return BarcodeLookupResponse(
                    found=False,
                    code=cleaned,
                    message="Not found — enter manually.",
                )
            data = resp.json()
    except httpx.HTTPError:
        return BarcodeLookupResponse(
            found=False,
            code=cleaned,
            message="Barcode lookup unavailable — enter manually.",
        )

    if data.get("status") != 1 or not isinstance(data.get("product"), dict):
        return BarcodeLookupResponse(
            found=False,
            code=cleaned,
            message="Not found — enter manually.",
        )

    product = data["product"]
    name = (
        product.get("product_name")
        or product.get("generic_name")
        or f"Product {cleaned}"
    )
    nutriments = product.get("nutriments") or {}
    serving_size = product.get("serving_size")
    has_serving = isinstance(nutriments.get("energy-kcal_serving"), (int, float))

    calories = _pick_nutrient(nutriments, "energy-kcal", has_serving)
    protein = _pick_nutrient(nutriments, "proteins", has_serving)
    carbs = _pick_nutrient(nutriments, "carbohydrates", has_serving)
    fat = _pick_nutrient(nutriments, "fat", has_serving)
    fibre = _pick_nutrient(nutriments, "fiber", has_serving)

    if calories is None:
        return BarcodeLookupResponse(
            found=False,
            code=cleaned,
            product_name=str(name),
            message="Not found (missing calorie data) — enter manually.",
        )

    return BarcodeLookupResponse(
        found=True,
        code=cleaned,
        product_name=str(name).strip(),
        serving_desc=str(serving_size).strip() if (has_serving and serving_size) else "100g",
        calories=calories,
        protein_g=protein or 0.0,
        carbs_g=carbs or 0.0,
        fat_g=fat or 0.0,
        fibre_g=fibre or 0.0,
        message="Found on Open Food Facts — verify serving size before saving.",
    )
