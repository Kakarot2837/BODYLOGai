import math
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, Field

Gender = Literal["male", "female"]

KCAL_PER_KG = 7700.0
MAX_PROJECTION_WEEKS = 52


class SimulatorProjectRequest(BaseModel):
    current_weight_kg: float = Field(..., gt=20, le=400)
    tdee_kcal: int = Field(..., ge=800, le=8000)
    gender: Gender = "male"
    current_bf_pct: float | None = Field(default=None, ge=3.0, le=65.0)
    target_weight_kg: float | None = Field(default=None, gt=20, le=400)
    target_bf_pct: float | None = Field(default=None, ge=4.0, le=55.0)
    daily_calorie_delta: int = Field(..., ge=-2000, le=1500)
    adherence_pct: int = Field(default=80, ge=50, le=100)
    start_date: str | None = None


class SimulatorWeekPoint(BaseModel):
    week: int
    label: str
    date: str
    locked_weight_kg: float
    reality_weight_kg: float


class SimulatorProjectResponse(BaseModel):
    current_weight_kg: float
    implied_target_weight_kg: float
    current_bf_pct_used: float | None
    target_bf_pct: float | None
    bf_baseline_assumed: bool
    tdee_kcal: int
    target_daily_calories: int
    daily_calorie_delta: int
    adherence_pct: int
    locked_weekly_rate_kg: float
    locked_weeks_to_goal: int | None
    locked_target_date: str | None
    reality_weekly_rate_kg: float
    reality_weeks_to_goal: int | None
    reality_target_date: str | None
    weeks_delayed: int | None
    crash_diet_warning: str | None
    reality_gap_callout: str | None
    direction_warning: str | None
    points: list[SimulatorWeekPoint]


def _resolve_start_date(raw: str | None) -> date:
    if raw:
        try:
            return date.fromisoformat(raw.strip()[:10])
        except ValueError:
            pass
    return datetime.now(timezone.utc).date()


def project_cut_bulk_reality(payload: SimulatorProjectRequest) -> SimulatorProjectResponse:
    """Deterministically project 100% Locked-In vs. Realistic Adherence weight trajectories."""
    start = _resolve_start_date(payload.start_date)
    current_w = float(payload.current_weight_kg)
    tdee = int(payload.tdee_kcal)
    delta = int(payload.daily_calorie_delta)
    adherence = int(payload.adherence_pct)

    bf_assumed = False
    used_bf_pct = payload.current_bf_pct

    if payload.target_bf_pct is not None and payload.target_weight_kg is None:
        if used_bf_pct is None:
            used_bf_pct = 20.0 if payload.gender == "male" else 28.0
            bf_assumed = True
        lean_mass_kg = current_w * (1.0 - used_bf_pct / 100.0)
        implied_target = round(lean_mass_kg / (1.0 - payload.target_bf_pct / 100.0), 1)
    elif payload.target_weight_kg is not None:
        implied_target = round(float(payload.target_weight_kg), 1)
    else:
        raise ValueError("Provide either target_weight_kg or target_bf_pct.")

    target_daily_calories = tdee + delta
    locked_weekly_rate = (delta * 7.0) / KCAL_PER_KG

    adherence_frac = adherence / 100.0
    slip_frac = 1.0 - adherence_frac
    if delta < 0:
        # Non-adherent days average slight calorie overshoot above maintenance
        slip_offset = min(100.0, abs(delta) * 0.15)
        reality_daily_delta = delta * adherence_frac + slip_frac * slip_offset
    elif delta > 0:
        # Non-adherent days average slight under-eating relative to bulk surplus
        slip_offset = min(100.0, delta * 0.15)
        reality_daily_delta = delta * adherence_frac - slip_frac * slip_offset
    else:
        reality_daily_delta = 0.0

    reality_weekly_rate = (reality_daily_delta * 7.0) / KCAL_PER_KG

    weight_gap = implied_target - current_w
    direction_warning: str | None = None
    locked_weeks: int | None = None
    reality_weeks: int | None = None
    locked_target_date: str | None = None
    reality_target_date: str | None = None

    if abs(weight_gap) < 0.05:
        locked_weeks = 0
        reality_weeks = 0
        locked_target_date = start.isoformat()
        reality_target_date = start.isoformat()
    elif (weight_gap < 0 and locked_weekly_rate >= 0) or (
        weight_gap > 0 and locked_weekly_rate <= 0
    ):
        needed = "a calorie deficit (negative kcal)" if weight_gap < 0 else "a calorie surplus (positive kcal)"
        direction_warning = (
            f"Target ({implied_target:.1f} kg) is {'below' if weight_gap < 0 else 'above'} "
            f"current weight ({current_w:.1f} kg), which requires {needed}."
        )
    else:
        raw_locked_weeks = abs(weight_gap) / abs(locked_weekly_rate)
        locked_weeks = max(1, math.ceil(raw_locked_weeks))
        if abs(reality_weekly_rate) > 1e-6 and (
            (weight_gap < 0 and reality_weekly_rate < 0)
            or (weight_gap > 0 and reality_weekly_rate > 0)
        ):
            raw_reality_weeks = abs(weight_gap) / abs(reality_weekly_rate)
            reality_weeks = max(1, math.ceil(raw_reality_weeks))

        if locked_weeks <= MAX_PROJECTION_WEEKS:
            locked_target_date = (start + timedelta(weeks=locked_weeks)).isoformat()
        if reality_weeks is not None and reality_weeks <= MAX_PROJECTION_WEEKS:
            reality_target_date = (start + timedelta(weeks=reality_weeks)).isoformat()

    weeks_delayed = (
        max(0, reality_weeks - locked_weeks)
        if locked_weeks is not None and reality_weeks is not None
        else None
    )

    # Brutal honesty guardrail 1: Crash Diet / Muscle Loss Risk
    crash_diet_warning: str | None = None
    if delta < 0:
        weekly_loss_pct = (abs(locked_weekly_rate) / current_w) * 100.0
        min_floor = 1500 if payload.gender == "male" else 1200
        if weekly_loss_pct > 1.0 or target_daily_calories < min_floor:
            crash_diet_warning = (
                f"Muscle Loss / Crash Diet Risk: {target_daily_calories} kcal/day projects "
                f"{abs(locked_weekly_rate):.2f} kg/wk ({weekly_loss_pct:.2f}% body weight/wk). "
                f"Exceeding 1.0%/wk or dropping below {min_floor} kcal/day accelerates lean mass loss."
            )

    # Brutal honesty guardrail 2: Reality Gap Callout when adherence < 75%
    reality_gap_callout: str | None = None
    if adherence < 75:
        untracked_days = max(1, round(((100 - adherence) / 100.0) * 7.0))
        if locked_weeks is not None and reality_weeks is not None:
            if reality_weeks > MAX_PROJECTION_WEEKS:
                reality_gap_callout = (
                    f"At {adherence}% adherence, your {locked_weeks}-week goal stretches beyond "
                    f"{MAX_PROJECTION_WEEKS} weeks — tightening ~{untracked_days} untracked day(s)/week "
                    "cuts months off your timeline."
                )
            else:
                reality_gap_callout = (
                    f"At {adherence}% adherence, your {locked_weeks}-week timeline stretches to "
                    f"{reality_weeks} weeks — fixing ~{untracked_days} untracked day(s)/week "
                    f"saves {weeks_delayed} week(s)."
                )
        else:
            reality_gap_callout = (
                f"At {adherence}% adherence (~{untracked_days} off-plan days/week), weekly results "
                "erode rapidly. Log consistently for 7 days to close the gap."
            )

    # Week-by-week trajectory (capped at 52 weeks)
    horizon_weeks = (
        min(
            MAX_PROJECTION_WEEKS,
            max(4, locked_weeks or 12, reality_weeks or 12),
        )
        if direction_warning is None
        else 12
    )

    points: list[SimulatorWeekPoint] = []
    for wk in range(0, horizon_weeks + 1):
        wk_date = start + timedelta(weeks=wk)
        raw_locked = current_w + locked_weekly_rate * wk
        raw_reality = current_w + reality_weekly_rate * wk

        if direction_warning is None:
            if weight_gap < 0:
                locked_w = max(implied_target, raw_locked)
                reality_w = max(implied_target, raw_reality)
            elif weight_gap > 0:
                locked_w = min(implied_target, raw_locked)
                reality_w = min(implied_target, raw_reality)
            else:
                locked_w = current_w
                reality_w = current_w
        else:
            locked_w = max(20.0, raw_locked)
            reality_w = max(20.0, raw_reality)

        points.append(
            SimulatorWeekPoint(
                week=wk,
                label=f"W{wk}",
                date=wk_date.isoformat(),
                locked_weight_kg=round(locked_w, 2),
                reality_weight_kg=round(reality_w, 2),
            )
        )

    return SimulatorProjectResponse(
        current_weight_kg=round(current_w, 2),
        implied_target_weight_kg=implied_target,
        current_bf_pct_used=round(used_bf_pct, 1) if used_bf_pct is not None else None,
        target_bf_pct=round(payload.target_bf_pct, 1)
        if payload.target_bf_pct is not None
        else None,
        bf_baseline_assumed=bf_assumed,
        tdee_kcal=tdee,
        target_daily_calories=target_daily_calories,
        daily_calorie_delta=delta,
        adherence_pct=adherence,
        locked_weekly_rate_kg=round(locked_weekly_rate, 2),
        locked_weeks_to_goal=locked_weeks,
        locked_target_date=locked_target_date,
        reality_weekly_rate_kg=round(reality_weekly_rate, 2),
        reality_weeks_to_goal=reality_weeks,
        reality_target_date=reality_target_date,
        weeks_delayed=weeks_delayed,
        crash_diet_warning=crash_diet_warning,
        reality_gap_callout=reality_gap_callout,
        direction_warning=direction_warning,
        points=points,
    )
