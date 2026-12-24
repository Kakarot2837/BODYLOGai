import os
from datetime import date, datetime, timedelta, timezone
from typing import Literal

import httpx
from pydantic import BaseModel, Field

FitnessGoal = Literal["lose_fat", "maintain", "lean_bulk"]
DataReliability = Literal["low", "medium", "high"]
FluctuationFlag = Literal[
    "acute_water_shift",
    "stagnation_watch",
    "on_track",
    "off_pace",
]
PhotoPose = Literal["front", "side", "back"]

WEEKLY_RATE_KG: dict[FitnessGoal, float] = {
    "lose_fat": -0.45,
    "maintain": 0.0,
    "lean_bulk": 0.20,
}

DEFAULT_WATER_TARGET_ML = 2500


class BodyLogEntry(BaseModel):
    logged_at: datetime
    weight_kg: float = Field(..., gt=0, le=500)
    waist_cm: float | None = Field(default=None, gt=0, le=300)
    chest_cm: float | None = Field(default=None, gt=0, le=300)
    arms_cm: float | None = Field(default=None, gt=0, le=300)
    shoulders_cm: float | None = Field(default=None, gt=0, le=300)
    thighs_cm: float | None = Field(default=None, gt=0, le=300)
    hips_cm: float | None = Field(default=None, gt=0, le=300)


class WeeklyPhotoEntry(BaseModel):
    week_number: int = Field(..., ge=1)
    pose: PhotoPose
    taken_at: datetime | None = None


class RealityEvaluateRequest(BaseModel):
    fitness_goal: FitnessGoal
    body_logs: list[BodyLogEntry] = Field(..., min_length=1)
    weekly_photos: list[WeeklyPhotoEntry] = Field(default_factory=list)
    current_week_number: int | None = Field(default=None, ge=1)
    reference_time: datetime | None = None
    # Optional Phase 3 adherence inputs
    workout_sessions_7d: int | None = Field(default=None, ge=0)
    planned_workouts_per_week: int | None = Field(default=None, ge=1, le=7)
    diet_days_logged_7d: int | None = Field(default=None, ge=0, le=7)
    avg_daily_calories_7d: float | None = Field(default=None, ge=0)
    target_calories: float | None = Field(default=None, gt=0)


class ScoreBreakdown(BaseModel):
    weigh_in_points: int
    weigh_in_max: int
    weigh_ins_7d: int
    photo_points: int
    photo_max: int
    photos_current_week: int
    target_week: int
    measurement_points: int
    measurement_max: int
    has_recent_measurement: bool
    workout_points: int = 0
    workout_max: int = 0
    diet_points: int = 0
    diet_max: int = 0
    summary: str


class RealityEvaluateResponse(BaseModel):
    week_number: int
    baseline_weight_kg: float
    actual_weight_kg: float
    expected_weight_kg: float
    weight_delta_kg: float
    variance_kg: float
    elapsed_weeks: float
    rolling_7d_avg_kg: float
    reality_score: int = Field(..., ge=0, le=100)
    data_reliability: DataReliability
    score_breakdown: ScoreBreakdown
    fluctuation_flag: FluctuationFlag
    fluctuation_explanation: str


class HeatmapDay(BaseModel):
    date: str
    trained: bool
    logged_food: bool
    water_ml: int
    water_met: bool
    level: int = Field(..., ge=0, le=3)


class HeatmapResponse(BaseModel):
    days: list[HeatmapDay]
    total_days: int
    active_days: int
    trained_days: int
    food_logged_days: int
    water_target_ml: int


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _has_tape_measurement(entry: BodyLogEntry) -> bool:
    return any(
        val is not None
        for val in (
            entry.waist_cm,
            entry.chest_cm,
            entry.arms_cm,
            entry.shoulders_cm,
            entry.thighs_cm,
            entry.hips_cm,
        )
    )


def _compute_score_breakdown(
    sorted_logs: list[tuple[datetime, BodyLogEntry]],
    weekly_photos: list[WeeklyPhotoEntry],
    target_week: int,
    ref_time: datetime,
    payload: RealityEvaluateRequest,
) -> tuple[int, DataReliability, ScoreBreakdown]:
    seven_days_ago = ref_time - timedelta(days=7)
    fourteen_days_ago = ref_time - timedelta(days=14)

    weigh_ins_7d = sum(
        1 for ts, _ in sorted_logs if seven_days_ago <= ts <= ref_time
    )
    poses_in_week = {
        photo.pose
        for photo in weekly_photos
        if photo.week_number == target_week
    }
    pose_count = len(poses_in_week)
    has_recent_measurement = any(
        fourteen_days_ago <= ts <= ref_time and _has_tape_measurement(entry)
        for ts, entry in sorted_logs
    )

    has_phase3_adherence = (
        payload.workout_sessions_7d is not None
        or payload.diet_days_logged_7d is not None
    )

    if has_phase3_adherence:
        # 4-pillar Phase 3 Reality Score (25 + 20 + 30 + 25 = 100)
        if weigh_ins_7d >= 3:
            weigh_in_points = 25
        elif weigh_ins_7d >= 1:
            weigh_in_points = 13
        else:
            weigh_in_points = 0

        photo_map = {0: 0, 1: 7, 2: 13, 3: 20}
        photo_points = photo_map.get(pose_count, 20)

        planned_workouts = payload.planned_workouts_per_week or 3
        sessions_7d = payload.workout_sessions_7d or 0
        workout_ratio = min(1.0, sessions_7d / max(1, planned_workouts))
        workout_points = round(workout_ratio * 30)

        diet_days = min(7, payload.diet_days_logged_7d or 0)
        diet_log_pts = round((diet_days / 7.0) * 15)
        calorie_pts = 0
        if (
            diet_days > 0
            and payload.avg_daily_calories_7d is not None
            and payload.target_calories is not None
            and payload.target_calories > 0
        ):
            error_pct = (
                abs(payload.avg_daily_calories_7d - payload.target_calories)
                / payload.target_calories
            )
            if error_pct <= 0.10:
                calorie_pts = 10
            elif error_pct <= 0.20:
                calorie_pts = 5
        diet_points = min(25, diet_log_pts + calorie_pts)

        reality_score = weigh_in_points + photo_points + workout_points + diet_points
        summary = (
            f"Weigh-ins {weigh_in_points}/25 · Photos {photo_points}/20 · "
            f"Training {workout_points}/30 · Diet {diet_points}/25."
        )
        breakdown = ScoreBreakdown(
            weigh_in_points=weigh_in_points,
            weigh_in_max=25,
            weigh_ins_7d=weigh_ins_7d,
            photo_points=photo_points,
            photo_max=20,
            photos_current_week=pose_count,
            target_week=target_week,
            measurement_points=25 if has_recent_measurement else 0,
            measurement_max=0,
            has_recent_measurement=has_recent_measurement,
            workout_points=workout_points,
            workout_max=30,
            diet_points=diet_points,
            diet_max=25,
            summary=summary,
        )
    else:
        # Phase 2 baseline 3-pillar score (40 + 35 + 25 = 100)
        if weigh_ins_7d >= 3:
            weigh_in_points = 40
        elif weigh_ins_7d >= 1:
            weigh_in_points = 20
        else:
            weigh_in_points = 0

        photo_points_map = {0: 0, 1: 12, 2: 23, 3: 35}
        photo_points = photo_points_map.get(pose_count, 35)
        measurement_points = 25 if has_recent_measurement else 0

        reality_score = weigh_in_points + photo_points + measurement_points
        summary = (
            f"{weigh_ins_7d} weigh-in(s) in 7d ({weigh_in_points}/40), "
            f"{pose_count}/3 Week {target_week} photos ({photo_points}/35), "
            f"tape in 14d: {'yes' if has_recent_measurement else 'no'} ({measurement_points}/25)."
        )
        breakdown = ScoreBreakdown(
            weigh_in_points=weigh_in_points,
            weigh_in_max=40,
            weigh_ins_7d=weigh_ins_7d,
            photo_points=photo_points,
            photo_max=35,
            photos_current_week=pose_count,
            target_week=target_week,
            measurement_points=measurement_points,
            measurement_max=25,
            has_recent_measurement=has_recent_measurement,
            summary=summary,
        )

    if reality_score >= 75:
        reliability: DataReliability = "high"
    elif reality_score >= 40:
        reliability = "medium"
    else:
        reliability = "low"

    return reality_score, reliability, breakdown


def _explain_fluctuation(
    sorted_logs: list[tuple[datetime, BodyLogEntry]],
    fitness_goal: FitnessGoal,
    expected_weight_kg: float,
    variance_kg: float,
    rolling_7d_avg_kg: float,
) -> tuple[FluctuationFlag, str]:
    latest_ts, latest_entry = sorted_logs[-1]

    recent_48h_cutoff = latest_ts - timedelta(hours=48)
    prior_within_48h = [
        (ts, entry)
        for ts, entry in sorted_logs[:-1]
        if recent_48h_cutoff <= ts < latest_ts
    ]
    if prior_within_48h:
        max_shift_ts, max_shift_entry = max(
            prior_within_48h,
            key=lambda pair: abs(latest_entry.weight_kg - pair[1].weight_kg),
        )
        shift_kg = round(latest_entry.weight_kg - max_shift_entry.weight_kg, 2)
        if abs(shift_kg) > 1.0:
            hours = max(1, round((latest_ts - max_shift_ts).total_seconds() / 3600.0))
            direction = "jump" if shift_kg > 0 else "drop"
            return (
                "acute_water_shift",
                (
                    f"Acute {direction} of {shift_kg:+.2f} kg within {hours}h vs. "
                    f"your {rolling_7d_avg_kg:.1f} kg 7-day average. Rapid swings over ±1.0 kg "
                    "reflect water, glycogen, sodium, or meal-timing noise—not instant tissue change."
                ),
            )

    earliest_ts, earliest_entry = sorted_logs[0]
    total_span_days = (latest_ts - earliest_ts).total_seconds() / 86400.0
    if fitness_goal in ("lose_fat", "lean_bulk") and total_span_days >= 14.0:
        recent_7d_weights = [
            entry.weight_kg
            for ts, entry in sorted_logs
            if latest_ts - timedelta(days=7) <= ts <= latest_ts
        ]
        recent_avg = sum(recent_7d_weights) / len(recent_7d_weights)

        prior_window_weights = [
            entry.weight_kg
            for ts, entry in sorted_logs
            if latest_ts - timedelta(days=21) <= ts <= latest_ts - timedelta(days=14)
        ]
        earlier_avg = (
            sum(prior_window_weights) / len(prior_window_weights)
            if prior_window_weights
            else earliest_entry.weight_kg
        )

        two_week_delta = round(recent_avg - earlier_avg, 2)
        if abs(two_week_delta) <= 0.2:
            goal_label = "cut" if fitness_goal == "lose_fat" else "lean bulk"
            return (
                "stagnation_watch",
                (
                    f"2+ week trend is flat ({two_week_delta:+.2f} kg between recent 7-day avg "
                    f"{recent_avg:.1f} kg and prior baseline {earlier_avg:.1f} kg) during a {goal_label}. "
                    "Verify food scale accuracy and daily step consistency before adjusting calories."
                ),
            )

    if len(sorted_logs) == 1:
        return (
            "on_track",
            "Baseline weight logged. Record at least 3 weigh-ins this week to establish a 7-day rolling trend.",
        )

    if fitness_goal == "lose_fat":
        if variance_kg <= 0.45:
            return (
                "on_track",
                (
                    f"7-day avg {rolling_7d_avg_kg:.1f} kg; actual {latest_entry.weight_kg:.1f} kg is "
                    f"{variance_kg:+.2f} kg vs. expected {expected_weight_kg:.1f} kg (-0.45 kg/wk target)."
                ),
            )
        return (
            "off_pace",
            (
                f"Actual {latest_entry.weight_kg:.1f} kg is {variance_kg:+.2f} kg above expected "
                f"{expected_weight_kg:.1f} kg (7-day avg {rolling_7d_avg_kg:.1f} kg). Review calorie intake and logging precision."
            ),
        )

    if fitness_goal == "lean_bulk":
        if -0.30 <= variance_kg <= 0.45:
            return (
                "on_track",
                (
                    f"7-day avg {rolling_7d_avg_kg:.1f} kg; actual {latest_entry.weight_kg:.1f} kg is "
                    f"{variance_kg:+.2f} kg vs. expected {expected_weight_kg:.1f} kg (+0.20 kg/wk target)."
                ),
            )
        direction_note = "below" if variance_kg < 0 else "above"
        return (
            "off_pace",
            (
                f"Actual {latest_entry.weight_kg:.1f} kg is {abs(variance_kg):.2f} kg {direction_note} "
                f"expected {expected_weight_kg:.1f} kg (7-day avg {rolling_7d_avg_kg:.1f} kg) for a controlled +0.20 kg/wk lean bulk."
            ),
        )

    if abs(variance_kg) <= 0.50:
        return (
            "on_track",
            (
                f"7-day avg {rolling_7d_avg_kg:.1f} kg; actual {latest_entry.weight_kg:.1f} kg sits "
                f"within ±0.50 kg of maintenance baseline ({expected_weight_kg:.1f} kg)."
            ),
        )
    return (
        "off_pace",
        (
            f"Actual {latest_entry.weight_kg:.1f} kg drifted {variance_kg:+.2f} kg from maintenance "
            f"baseline ({expected_weight_kg:.1f} kg; 7-day avg {rolling_7d_avg_kg:.1f} kg)."
        ),
    )


def evaluate_reality_metrics(payload: RealityEvaluateRequest) -> RealityEvaluateResponse:
    """Compute deterministic weight projections, consistency score, and fluctuation flags."""
    sorted_logs = sorted(
        [(_to_utc(log.logged_at), log) for log in payload.body_logs],
        key=lambda item: item[0],
    )

    baseline_ts, baseline_entry = sorted_logs[0]
    latest_ts, latest_entry = sorted_logs[-1]
    ref_time = _to_utc(payload.reference_time) if payload.reference_time else datetime.now(timezone.utc)

    elapsed_days = max(0.0, (latest_ts - baseline_ts).total_seconds() / 86400.0)
    elapsed_weeks = round(elapsed_days / 7.0, 2)

    weekly_rate = WEEKLY_RATE_KG[payload.fitness_goal]
    expected_weight_kg = round(baseline_entry.weight_kg + weekly_rate * (elapsed_days / 7.0), 2)
    actual_weight_kg = round(latest_entry.weight_kg, 2)
    weight_delta_kg = round(actual_weight_kg - baseline_entry.weight_kg, 2)
    variance_kg = round(actual_weight_kg - expected_weight_kg, 2)

    rolling_weights = [
        entry.weight_kg
        for ts, entry in sorted_logs
        if latest_ts - timedelta(days=7) <= ts <= latest_ts
    ]
    rolling_7d_avg_kg = round(sum(rolling_weights) / len(rolling_weights), 2)

    if payload.current_week_number is not None:
        target_week = payload.current_week_number
    elif payload.weekly_photos:
        target_week = max(photo.week_number for photo in payload.weekly_photos)
    else:
        target_week = max(1, int(elapsed_days // 7) + 1)

    reality_score, reliability, score_breakdown = _compute_score_breakdown(
        sorted_logs=sorted_logs,
        weekly_photos=payload.weekly_photos,
        target_week=target_week,
        ref_time=ref_time,
        payload=payload,
    )

    fluctuation_flag, fluctuation_explanation = _explain_fluctuation(
        sorted_logs=sorted_logs,
        fitness_goal=payload.fitness_goal,
        expected_weight_kg=expected_weight_kg,
        variance_kg=variance_kg,
        rolling_7d_avg_kg=rolling_7d_avg_kg,
    )

    return RealityEvaluateResponse(
        week_number=target_week,
        baseline_weight_kg=round(baseline_entry.weight_kg, 2),
        actual_weight_kg=actual_weight_kg,
        expected_weight_kg=expected_weight_kg,
        weight_delta_kg=weight_delta_kg,
        variance_kg=variance_kg,
        elapsed_weeks=elapsed_weeks,
        rolling_7d_avg_kg=rolling_7d_avg_kg,
        reality_score=reality_score,
        data_reliability=reliability,
        score_breakdown=score_breakdown,
        fluctuation_flag=fluctuation_flag,
        fluctuation_explanation=fluctuation_explanation,
    )


def compute_consistency_heatmap(
    *,
    trained_dates: set[str],
    food_dates: set[str],
    water_by_date: dict[str, int],
    water_target_ml: int = DEFAULT_WATER_TARGET_ML,
    end_date: date | None = None,
    total_days: int = 35,
) -> HeatmapResponse:
    """Build deterministic 35-day consistency grid (trained + food + water target)."""
    anchor = end_date or datetime.now(timezone.utc).date()
    start = anchor - timedelta(days=total_days - 1)

    days: list[HeatmapDay] = []
    active_days = 0
    trained_days = 0
    food_logged_days = 0

    for offset in range(total_days):
        day_iso = (start + timedelta(days=offset)).isoformat()
        trained = day_iso in trained_dates
        logged_food = day_iso in food_dates
        water_ml = water_by_date.get(day_iso, 0)
        water_met = water_ml >= water_target_ml

        if trained and logged_food and water_met:
            level = 3
        elif (trained and logged_food) or (logged_food and water_met):
            level = 2
        elif trained or logged_food:
            level = 1
        else:
            level = 0

        if level > 0:
            active_days += 1
        if trained:
            trained_days += 1
        if logged_food:
            food_logged_days += 1

        days.append(
            HeatmapDay(
                date=day_iso,
                trained=trained,
                logged_food=logged_food,
                water_ml=water_ml,
                water_met=water_met,
                level=level,
            )
        )

    return HeatmapResponse(
        days=days,
        total_days=total_days,
        active_days=active_days,
        trained_days=trained_days,
        food_logged_days=food_logged_days,
        water_target_ml=water_target_ml,
    )


def fetch_consistency_heatmap_for_user(
    access_token: str | None,
    end_date: date | None = None,
) -> HeatmapResponse:
    """Fetch last 35 days of workouts, food logs, and water logs under Supabase RLS."""
    anchor = end_date or datetime.now(timezone.utc).date()
    start_date_iso = (anchor - timedelta(days=34)).isoformat()

    if not access_token:
        raise ValueError("Authorization Bearer token is required for heatmap.")

    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not supabase_url or not supabase_anon_key:
        raise RuntimeError("SUPABASE_URL or SUPABASE_ANON_KEY not configured in backend/.env.")

    headers = {
        "apikey": supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
    }

    with httpx.Client(timeout=12.0) as client:
        sessions_resp = client.get(
            f"{supabase_url}/rest/v1/workout_sessions",
            headers=headers,
            params={
                "select": "started_at,completed_at,status",
                "status": "eq.completed",
                "started_at": f"gte.{start_date_iso}T00:00:00Z",
            },
        )
        food_resp = client.get(
            f"{supabase_url}/rest/v1/food_logs",
            headers=headers,
            params={
                "select": "logged_date",
                "logged_date": f"gte.{start_date_iso}",
            },
        )
        water_resp = client.get(
            f"{supabase_url}/rest/v1/water_logs",
            headers=headers,
            params={
                "select": "logged_date,amount_ml",
                "logged_date": f"gte.{start_date_iso}",
            },
        )

    trained_dates: set[str] = set()
    if sessions_resp.status_code == 200:
        for row in sessions_resp.json():
            ts = row.get("completed_at") or row.get("started_at")
            if isinstance(ts, str) and len(ts) >= 10:
                trained_dates.add(ts[:10])

    food_dates: set[str] = set()
    if food_resp.status_code == 200:
        for row in food_resp.json():
            d = row.get("logged_date")
            if isinstance(d, str) and len(d) >= 10:
                food_dates.add(d[:10])

    water_by_date: dict[str, int] = {}
    if water_resp.status_code == 200:
        for row in water_resp.json():
            d = row.get("logged_date")
            amt = row.get("amount_ml")
            if isinstance(d, str) and isinstance(amt, int):
                water_by_date[d[:10]] = water_by_date.get(d[:10], 0) + amt

    return compute_consistency_heatmap(
        trained_dates=trained_dates,
        food_dates=food_dates,
        water_by_date=water_by_date,
        end_date=anchor,
    )
