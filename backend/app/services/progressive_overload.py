from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

OverloadStatus = Literal[
    "baseline",
    "increase_weight",
    "increase_reps",
    "hold_weight",
]


class WorkoutSetRecord(BaseModel):
    session_id: str = Field(..., min_length=1)
    set_number: int = Field(..., ge=1)
    reps: int = Field(..., ge=1, le=200)
    weight_kg: float = Field(..., ge=0, le=1000)
    logged_at: datetime


class ProgressiveOverloadRequest(BaseModel):
    exercise_name: str = Field(..., min_length=1)
    target_sets: int = Field(..., ge=1, le=10)
    rep_range_min: int = Field(..., ge=1, le=60)
    rep_range_max: int = Field(..., ge=1, le=60)
    past_sets: list[WorkoutSetRecord] = Field(default_factory=list)
    current_session_sets: list[WorkoutSetRecord] = Field(default_factory=list)


class ProgressiveOverloadResponse(BaseModel):
    exercise_name: str
    status: OverloadStatus
    recommended_weight_kg: float | None
    recommended_reps: int
    recommendation: str
    previous_best_weight_kg: float | None
    previous_best_e1rm_kg: float | None
    previous_best_reps: int | None
    current_set_pr_flags: list[bool]
    any_new_pr: bool


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _epley_e1rm(weight_kg: float, reps: int) -> float:
    if weight_kg <= 0:
        return 0.0
    if reps == 1:
        return round(weight_kg, 2)
    return round(weight_kg * (1.0 + reps / 30.0), 2)


def evaluate_progressive_overload(
    payload: ProgressiveOverloadRequest,
) -> ProgressiveOverloadResponse:
    """Deterministically compute progressive overload targets and PR detection."""
    sorted_past = sorted(
        payload.past_sets,
        key=lambda s: (_to_utc(s.logged_at), s.set_number),
    )

    prev_best_weight: float | None = None
    prev_best_e1rm: float | None = None
    prev_best_reps: int | None = None

    if sorted_past:
        prev_best_weight = max(s.weight_kg for s in sorted_past)
        prev_best_reps = max(s.reps for s in sorted_past)
        weighted_e1rms = [_epley_e1rm(s.weight_kg, s.reps) for s in sorted_past if s.weight_kg > 0]
        prev_best_e1rm = max(weighted_e1rms) if weighted_e1rms else None

    # Track running bests across past_sets -> current_session_sets for PR flags
    running_best_weight = prev_best_weight
    running_best_e1rm = prev_best_e1rm
    running_best_reps = prev_best_reps
    has_prior_data = len(sorted_past) > 0

    pr_flags: list[bool] = []
    for curr in payload.current_session_sets:
        is_pr = False
        if has_prior_data:
            if curr.weight_kg > 0:
                curr_e1rm = _epley_e1rm(curr.weight_kg, curr.reps)
                beat_weight = (
                    running_best_weight is not None and curr.weight_kg > running_best_weight
                )
                beat_e1rm = (
                    running_best_e1rm is not None and curr_e1rm > running_best_e1rm
                )
                is_pr = beat_weight or beat_e1rm
            else:
                is_pr = running_best_reps is not None and curr.reps > running_best_reps

        pr_flags.append(is_pr)

        if curr.weight_kg > 0:
            curr_e1rm = _epley_e1rm(curr.weight_kg, curr.reps)
            running_best_weight = (
                curr.weight_kg
                if running_best_weight is None
                else max(running_best_weight, curr.weight_kg)
            )
            running_best_e1rm = (
                curr_e1rm
                if running_best_e1rm is None
                else max(running_best_e1rm, curr_e1rm)
            )
        running_best_reps = (
            curr.reps if running_best_reps is None else max(running_best_reps, curr.reps)
        )
        has_prior_data = True

    any_new_pr = any(pr_flags)

    # Evaluate most recent prior session for progressive overload recommendation
    if not sorted_past:
        return ProgressiveOverloadResponse(
            exercise_name=payload.exercise_name,
            status="baseline",
            recommended_weight_kg=None,
            recommended_reps=payload.rep_range_min,
            recommendation=(
                f"Baseline session: complete {payload.target_sets}×"
                f"{payload.rep_range_min}-{payload.rep_range_max} with clean form."
            ),
            previous_best_weight_kg=prev_best_weight,
            previous_best_e1rm_kg=prev_best_e1rm,
            previous_best_reps=prev_best_reps,
            current_set_pr_flags=pr_flags,
            any_new_pr=any_new_pr,
        )

    last_session_id = sorted_past[-1].session_id
    last_session_sets = [s for s in sorted_past if s.session_id == last_session_id]
    working_weight = round(max(s.weight_kg for s in last_session_sets), 2)
    min_reps_last = min(s.reps for s in last_session_sets)

    hit_top_all_sets = (
        len(last_session_sets) >= payload.target_sets
        and all(s.reps >= payload.rep_range_max for s in last_session_sets)
    )
    met_min_all_sets = (
        len(last_session_sets) >= payload.target_sets
        and all(s.reps >= payload.rep_range_min for s in last_session_sets)
    )

    if hit_top_all_sets:
        if working_weight <= 0:
            next_reps = payload.rep_range_max + 1
            return ProgressiveOverloadResponse(
                exercise_name=payload.exercise_name,
                status="increase_reps",
                recommended_weight_kg=0.0,
                recommended_reps=next_reps,
                recommendation=(
                    f"Hit {payload.rep_range_max} reps across all {payload.target_sets} sets last session. "
                    f"Aim for {next_reps}+ reps or a harder bodyweight progression."
                ),
                previous_best_weight_kg=prev_best_weight,
                previous_best_e1rm_kg=prev_best_e1rm,
                previous_best_reps=prev_best_reps,
                current_set_pr_flags=pr_flags,
                any_new_pr=any_new_pr,
            )

        bumped_weight = round(working_weight + 2.5, 2)
        return ProgressiveOverloadResponse(
            exercise_name=payload.exercise_name,
            status="increase_weight",
            recommended_weight_kg=bumped_weight,
            recommended_reps=payload.rep_range_min,
            recommendation=(
                f"Hit {payload.rep_range_max} reps on all {payload.target_sets} sets at "
                f"{working_weight:.1f} kg — bump to {bumped_weight:.1f} kg for {payload.rep_range_min}+ reps."
            ),
            previous_best_weight_kg=prev_best_weight,
            previous_best_e1rm_kg=prev_best_e1rm,
            previous_best_reps=prev_best_reps,
            current_set_pr_flags=pr_flags,
            any_new_pr=any_new_pr,
        )

    if met_min_all_sets:
        next_reps = min(payload.rep_range_max, min_reps_last + 1)
        return ProgressiveOverloadResponse(
            exercise_name=payload.exercise_name,
            status="increase_reps",
            recommended_weight_kg=working_weight,
            recommended_reps=next_reps,
            recommendation=(
                f"Stay at {working_weight:.1f} kg and push each set toward "
                f"{next_reps}-{payload.rep_range_max} reps."
            ),
            previous_best_weight_kg=prev_best_weight,
            previous_best_e1rm_kg=prev_best_e1rm,
            previous_best_reps=prev_best_reps,
            current_set_pr_flags=pr_flags,
            any_new_pr=any_new_pr,
        )

    return ProgressiveOverloadResponse(
        exercise_name=payload.exercise_name,
        status="hold_weight",
        recommended_weight_kg=working_weight,
        recommended_reps=payload.rep_range_min,
        recommendation=(
            f"Hold at {working_weight:.1f} kg until all {payload.target_sets} sets "
            f"reach at least {payload.rep_range_min} clean reps."
        ),
        previous_best_weight_kg=prev_best_weight,
        previous_best_e1rm_kg=prev_best_e1rm,
        previous_best_reps=prev_best_reps,
        current_set_pr_flags=pr_flags,
        any_new_pr=any_new_pr,
    )
