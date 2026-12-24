from typing import Literal

from pydantic import BaseModel, Field

Gender = Literal["male", "female"]
ActivityLevel = Literal["sedentary", "light", "moderate", "active", "very_active"]

ACTIVITY_MULTIPLIERS: dict[ActivityLevel, float] = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
    "very_active": 1.9,
}


class MetricsCalculateRequest(BaseModel):
    weight_kg: float = Field(..., gt=0, le=500, description="Body weight in kilograms")
    height_cm: float = Field(..., gt=0, le=300, description="Height in centimeters")
    age: int = Field(..., gt=0, lt=130, description="Age in years")
    gender: Gender
    activity_level: ActivityLevel


class MetricsCalculateResponse(BaseModel):
    bmr: int
    tdee: int
    cut_calories: int
    lean_bulk_calories: int


def calculate_mifflin_st_jeor(payload: MetricsCalculateRequest) -> MetricsCalculateResponse:
    """Compute deterministic BMR (Mifflin-St Jeor) and daily calorie targets."""
    sex_offset = 5.0 if payload.gender == "male" else -161.0
    bmr_exact = (
        10.0 * payload.weight_kg
        + 6.25 * payload.height_cm
        - 5.0 * payload.age
        + sex_offset
    )
    multiplier = ACTIVITY_MULTIPLIERS[payload.activity_level]

    bmr = round(bmr_exact)
    tdee = round(bmr_exact * multiplier)
    cut_calories = tdee - 500
    lean_bulk_calories = tdee + 250

    return MetricsCalculateResponse(
        bmr=bmr,
        tdee=tdee,
        cut_calories=cut_calories,
        lean_bulk_calories=lean_bulk_calories,
    )
