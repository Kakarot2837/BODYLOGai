from typing import Literal

from pydantic import BaseModel, Field

from app.services.gemini_client import run_structured_interaction
from app.services.injury_engine import (
    ActiveInjuryInput,
    WorkoutDayInput,
    WorkoutExerciseInput,
    build_injury_prompt_constraints,
    filter_workout_for_injuries,
)
from app.services.reality_engine import FitnessGoal

WorkoutEnvironment = Literal[
    "gym",
    "home",
    "calisthenics",
    "dumbbell",
    "no_equipment",
]
ExperienceLevel = Literal["beginner", "intermediate", "advanced"]

WORKOUT_SYSTEM_INSTRUCTION = (
    "You are an evidence-based strength coach. Design practical weekly splits matching "
    "the requested environment, level, days_per_week, and goal. Never include impossible "
    "equipment for the environment. Keep exercise names and notes concise (under 12 words). "
    "Include 4 exercises per day, realistic rep ranges, rest_seconds (60-150), and 1 safe "
    "swap_alternative per exercise."
)


class WorkoutGenerateRequest(BaseModel):
    environment: WorkoutEnvironment
    level: ExperienceLevel
    days_per_week: int = Field(..., ge=1, le=7)
    fitness_goal: FitnessGoal = "lose_fat"
    active_injuries: list[ActiveInjuryInput] = Field(default_factory=list)


# Keep Gemini response schema free of numeric/array min/max bounds to avoid
# schema state-explosion 400 errors; enforce bounds in Python after parsing.
class WorkoutExercisePlan(BaseModel):
    exercise_name: str
    target_sets: int
    rep_range_min: int
    rep_range_max: int
    rest_seconds: int
    swap_alternative: str
    notes: str = ""


class WorkoutDayPlan(BaseModel):
    day_number: int
    day_name: str
    focus: str
    exercises: list[WorkoutExercisePlan]


class GeneratedWorkoutPlan(BaseModel):
    plan_name: str
    split_summary: str
    days: list[WorkoutDayPlan]


class WorkoutGenerateResponse(GeneratedWorkoutPlan):
    environment: WorkoutEnvironment
    level: ExperienceLevel
    days_per_week: int
    model_used: str


def _normalize_plan(
    plan: GeneratedWorkoutPlan,
    days_per_week: int,
) -> GeneratedWorkoutPlan:
    days = plan.days[:days_per_week]
    if not days:
        raise RuntimeError("Generated workout plan contained 0 days.")

    normalized_days: list[WorkoutDayPlan] = []
    for idx, day in enumerate(days, start=1):
        normalized_exercises: list[WorkoutExercisePlan] = []
        for ex in day.exercises[:8]:
            sets = max(1, min(8, ex.target_sets))
            low = max(1, min(50, min(ex.rep_range_min, ex.rep_range_max)))
            high = max(low, min(60, max(ex.rep_range_min, ex.rep_range_max)))
            rest = max(30, min(300, ex.rest_seconds))
            normalized_exercises.append(
                ex.model_copy(
                    update={
                        "target_sets": sets,
                        "rep_range_min": low,
                        "rep_range_max": high,
                        "rest_seconds": rest,
                    }
                )
            )
        normalized_days.append(
            day.model_copy(update={"day_number": idx, "exercises": normalized_exercises})
        )
    return plan.model_copy(update={"days": normalized_days})


def _apply_injury_safety_net(
    plan: GeneratedWorkoutPlan,
    active_injuries: list[ActiveInjuryInput],
) -> GeneratedWorkoutPlan:
    if not active_injuries:
        return plan

    from app.services.injury_engine import FilterWorkoutRequest

    filter_res = filter_workout_for_injuries(
        FilterWorkoutRequest(
            active_injuries=active_injuries,
            days=[
                WorkoutDayInput(
                    day_number=d.day_number,
                    day_name=d.day_name,
                    exercises=[
                        WorkoutExerciseInput(
                            exercise_name=e.exercise_name,
                            swap_alternative=e.swap_alternative,
                        )
                        for e in d.exercises
                    ],
                )
                for d in plan.days
            ],
        )
    )

    locked_lookup: dict[tuple[int, str], tuple[str, str]] = {}
    for item in filter_res.results:
        if item.locked and item.safe_alternative:
            locked_lookup[(item.day_number, item.exercise_name)] = (
                item.safe_alternative,
                item.reason or "Replaced due to active injury safeguard.",
            )

    if not locked_lookup:
        return plan

    safe_days: list[WorkoutDayPlan] = []
    for day in plan.days:
        safe_exercises: list[WorkoutExercisePlan] = []
        for ex in day.exercises:
            replacement = locked_lookup.get((day.day_number, ex.exercise_name))
            if replacement:
                safe_name, reason = replacement
                safe_exercises.append(
                    ex.model_copy(
                        update={
                            "exercise_name": safe_name,
                            "notes": f"Auto-swapped for safety: {reason}",
                        }
                    )
                )
            else:
                safe_exercises.append(ex)
        safe_days.append(day.model_copy(update={"exercises": safe_exercises}))

    return plan.model_copy(update={"days": safe_days})


def generate_workout_plan(payload: WorkoutGenerateRequest) -> WorkoutGenerateResponse:
    """Generate a structured weekly workout split via Gemini Interactions API."""
    injury_block = build_injury_prompt_constraints(payload.active_injuries)
    prompt = (
        f"Build a {payload.days_per_week}-day {payload.environment} split "
        f"for {payload.level} level (goal: {payload.fitness_goal}). "
        f"Exactly {payload.days_per_week} days, 4 exercises per day, concise strings."
    )
    if injury_block:
        prompt = f"{prompt}\n\n{injury_block}"

    plan, used_model = run_structured_interaction(
        system_instruction=WORKOUT_SYSTEM_INSTRUCTION,
        input_payload=prompt,
        schema_model=GeneratedWorkoutPlan,
        timeout_seconds=25.0,
        preferred_model_env="GEMINI_FAST_MODEL",
        minimal_thinking=True,
    )
    normalized = _normalize_plan(plan, payload.days_per_week)
    safe_plan = _apply_injury_safety_net(normalized, payload.active_injuries)

    return WorkoutGenerateResponse(
        **safe_plan.model_dump(),
        environment=payload.environment,
        level=payload.level,
        days_per_week=len(safe_plan.days),
        model_used=used_model,
    )
