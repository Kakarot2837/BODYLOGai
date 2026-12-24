import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from app.metrics import MetricsCalculateRequest, calculate_mifflin_st_jeor

RangeKey = Literal["30d", "90d", "all"]
TrendVerdictStatus = Literal["on_pace", "slow_or_flat", "off_pace", "insufficient_data"]


class WeightPoint(BaseModel):
    date: str
    label: str
    weight_kg: float
    rolling_7d_avg_kg: float


class WaistPoint(BaseModel):
    date: str
    label: str
    waist_cm: float


class BodyFatPoint(BaseModel):
    week_number: int
    label: str
    date: str
    bf_min_pct: float
    bf_max_pct: float
    bf_midpoint_pct: float


class WeeklyVolumePoint(BaseModel):
    week_start: str
    label: str
    total_volume_kg: float
    sessions_count: int


class Lift1RMPoint(BaseModel):
    date: str
    label: str
    best_weight_kg: float
    best_reps: int
    estimated_1rm_kg: float
    is_pr: bool


class LiftProgressionSeries(BaseModel):
    exercise_name: str
    total_sets: int
    best_e1rm_kg: float
    delta_e1rm_kg: float | None
    points: list[Lift1RMPoint]


class NutritionPoint(BaseModel):
    date: str
    label: str
    calories: float
    protein_g: float


class RealityScorePoint(BaseModel):
    week_number: int
    label: str
    date: str
    reality_score: int


class TrendVerdict(BaseModel):
    status: TrendVerdictStatus
    headline: str
    detail: str


class AnalyticsTrendsResponse(BaseModel):
    range: RangeKey
    fitness_goal: str
    is_weekly_aggregated: bool
    trend_verdict: TrendVerdict
    latest_weight_kg: float | None
    weight_change_kg: float | None
    weekly_rate_kg: float | None
    latest_waist_cm: float | None
    waist_change_cm: float | None
    weight_series: list[WeightPoint]
    waist_series: list[WaistPoint]
    body_fat_series: list[BodyFatPoint]
    weekly_volume_series: list[WeeklyVolumePoint]
    lift_progressions: list[LiftProgressionSeries]
    nutrition_series: list[NutritionPoint]
    target_calories: int | None
    target_protein_g: float | None
    avg_calories: float | None
    avg_protein_g: float | None
    nutrition_adherence_pct: float | None
    nutrition_days_logged: int
    reality_score_series: list[RealityScorePoint]


def _parse_iso_dt(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if len(raw) == 10:
        try:
            d = date.fromisoformat(raw)
            return datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
        except ValueError:
            return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _short_date_label(d: date) -> str:
    return d.strftime("%b %d").replace(" 0", " ")


def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _cutoff_date(range_key: RangeKey, anchor_date: date) -> date | None:
    if range_key == "30d":
        return anchor_date - timedelta(days=29)
    if range_key == "90d":
        return anchor_date - timedelta(days=89)
    return None


def _build_trend_verdict(
    *,
    fitness_goal: str,
    window_logs: list[tuple[datetime, float, float]],
    weekly_rate_kg: float | None,
    nutrition_adherence_pct: float | None,
) -> TrendVerdict:
    if len(window_logs) < 3:
        return TrendVerdict(
            status="insufficient_data",
            headline="Insufficient Data — Log 3+ Weigh-Ins",
            detail=(
                f"Only {len(window_logs)} weigh-in(s) recorded in this window. "
                "Log at least 3 weigh-ins across 7+ days for an honest pace verdict."
            ),
        )

    first_ts, _, _ = window_logs[0]
    last_ts, last_w, last_avg = window_logs[-1]
    span_days = (last_ts - first_ts).total_seconds() / 86400.0
    if span_days < 7.0:
        return TrendVerdict(
            status="insufficient_data",
            headline="Insufficient Data — Need 7+ Days Span",
            detail=(
                f"{len(window_logs)} weigh-ins logged over {max(1, round(span_days))} day(s). "
                "Continue logging to compute a reliable weekly rate."
            ),
        )

    # Check flat 14+ day plateau using 7d rolling average
    if fitness_goal in ("lose_fat", "lean_bulk") and span_days >= 14.0:
        two_weeks_ago = last_ts - timedelta(days=14)
        earlier_candidates = [item for item in window_logs if item[0] <= two_weeks_ago]
        if earlier_candidates:
            _, _, earlier_avg = earlier_candidates[-1]
            delta_14d = round(last_avg - earlier_avg, 2)
            if abs(delta_14d) <= 0.2:
                if fitness_goal == "lose_fat":
                    return TrendVerdict(
                        status="slow_or_flat",
                        headline="Scale Flat 14+ Days — Check Untracked Calories",
                        detail=(
                            f"7-day trend changed {delta_14d:+.2f} kg over the last 14+ days "
                            f"(latest avg {last_avg:.1f} kg, latest scale {last_w:.1f} kg). "
                            "Audit cooking oils, snacks, and weigh-in timing."
                        ),
                    )
                return TrendVerdict(
                    status="slow_or_flat",
                    headline="Scale Flat 14+ Days — Review Surplus",
                    detail=(
                        f"7-day trend changed {delta_14d:+.2f} kg over 14+ days. "
                        "Ensure daily calorie intake consistently exceeds maintenance."
                    ),
                )

    rate = weekly_rate_kg if weekly_rate_kg is not None else 0.0
    adherence_note = (
        f" · Nutrition adherence {nutrition_adherence_pct:.0f}%."
        if nutrition_adherence_pct is not None
        else "."
    )

    if fitness_goal == "lose_fat":
        if -0.80 <= rate <= -0.25:
            return TrendVerdict(
                status="on_pace",
                headline=f"Losing ~{abs(rate):.2f} kg/wk — On Pace",
                detail=f"Current 7-day avg {last_avg:.1f} kg aligns with steady fat loss (-0.45 kg/wk target){adherence_note}",
            )
        if -0.25 < rate < 0.0:
            return TrendVerdict(
                status="slow_or_flat",
                headline=f"Losing Slowly (~{abs(rate):.2f} kg/wk)",
                detail=f"Loss rate is slower than -0.45 kg/wk{adherence_note}",
            )
        if rate < -0.80:
            return TrendVerdict(
                status="off_pace",
                headline=f"Losing Rapidly (~{abs(rate):.2f} kg/wk)",
                detail=f"Faster than -0.8 kg/wk — watch lean mass and recovery{adherence_note}",
            )
        return TrendVerdict(
            status="off_pace",
            headline=f"Trending Up ({rate:+.2f} kg/wk) During Cut",
            detail=f"Weight increased over this window instead of decreasing{adherence_note}",
        )

    if fitness_goal == "lean_bulk":
        if 0.10 <= rate <= 0.35:
            return TrendVerdict(
                status="on_pace",
                headline=f"Gaining ~{rate:.2f} kg/wk — On Pace",
                detail=f"Steady lean-gain pace (+0.20 kg/wk target, 7-day avg {last_avg:.1f} kg){adherence_note}",
            )
        if rate > 0.35:
            return TrendVerdict(
                status="off_pace",
                headline=f"Gaining Fast ({rate:+.2f} kg/wk)",
                detail=f"Faster than +0.35 kg/wk risks excess fat gain{adherence_note}",
            )
        return TrendVerdict(
            status="slow_or_flat",
            headline=f"Under Lean Bulk Pace ({rate:+.2f} kg/wk)",
            detail=f"Scale is flat or dropping; confirm surplus intake{adherence_note}",
        )

    # maintain
    if abs(rate) <= 0.15:
        return TrendVerdict(
            status="on_pace",
            headline=f"Maintaining Weight ({rate:+.2f} kg/wk) — On Pace",
            detail=f"7-day average {last_avg:.1f} kg is stable within maintenance variance{adherence_note}",
        )
    return TrendVerdict(
        status="off_pace",
        headline=f"Drifting ({rate:+.2f} kg/wk) From Maintenance",
        detail=f"Weight shifted noticeably from baseline over this window{adherence_note}",
    )


def compute_analytics_trends(
    *,
    range_key: RangeKey,
    profile: dict[str, Any] | None,
    body_logs: list[dict[str, Any]],
    workout_sessions: list[dict[str, Any]],
    workout_sets: list[dict[str, Any]],
    food_logs: list[dict[str, Any]],
    reality_reports: list[dict[str, Any]],
    active_diet_plan: dict[str, Any] | None = None,
    anchor_date: date | None = None,
) -> AnalyticsTrendsResponse:
    """Compute 100% deterministic analytics series from raw user tables."""
    today = anchor_date or datetime.now(timezone.utc).date()
    cutoff = _cutoff_date(range_key, today)
    fitness_goal = str((profile or {}).get("fitness_goal") or "maintain")

    # 1. Body logs -> chronological weigh-ins + 7-day rolling average
    parsed_logs: list[tuple[datetime, float, float | None]] = []
    for row in body_logs:
        ts = _parse_iso_dt(row.get("logged_at"))
        w = row.get("weight_kg")
        if ts is None or w is None:
            continue
        waist_raw = row.get("waist_cm")
        waist_val = float(waist_raw) if waist_raw is not None else None
        parsed_logs.append((ts, float(w), waist_val))
    parsed_logs.sort(key=lambda item: item[0])

    # Compute 7-day rolling average on full history before window slicing
    logs_with_avg: list[tuple[datetime, float, float, float | None]] = []
    for ts, w, waist_val in parsed_logs:
        win_start = ts - timedelta(days=7)
        win_weights = [
            item_w
            for item_ts, item_w, _ in parsed_logs
            if win_start <= item_ts <= ts
        ]
        rolling_avg = sum(win_weights) / len(win_weights)
        logs_with_avg.append((ts, w, round(rolling_avg, 2), waist_val))

    window_logs_full = [
        item
        for item in logs_with_avg
        if cutoff is None or item[0].date() >= cutoff
    ]

    latest_weight_kg = (
        round(window_logs_full[-1][1], 2) if window_logs_full else None
    )
    weight_change_kg = (
        round(window_logs_full[-1][1] - window_logs_full[0][1], 2)
        if len(window_logs_full) >= 2
        else None
    )

    weekly_rate_kg: float | None = None
    if len(window_logs_full) >= 2:
        span_days = (
            window_logs_full[-1][0] - window_logs_full[0][0]
        ).total_seconds() / 86400.0
        if span_days >= 7.0:
            # Prefer 7-day rolling avg change over span for noise reduction
            avg_delta = window_logs_full[-1][2] - window_logs_full[0][2]
            weekly_rate_kg = round(avg_delta / (span_days / 7.0), 2)

    waist_raw_points = [
        (ts.date(), waist_val)
        for ts, _, _, waist_val in window_logs_full
        if waist_val is not None
    ]
    latest_waist_cm = round(waist_raw_points[-1][1], 1) if waist_raw_points else None
    waist_change_cm = (
        round(waist_raw_points[-1][1] - waist_raw_points[0][1], 1)
        if len(waist_raw_points) >= 2
        else None
    )

    is_weekly_aggregated = False

    # Weight chart series (aggregate weekly on 'all' when > 30 points)
    if range_key == "all" and len(window_logs_full) > 30:
        is_weekly_aggregated = True
        weight_buckets: dict[date, list[tuple[float, float]]] = {}
        for ts, w, avg_w, _ in window_logs_full:
            wk = _week_start(ts.date())
            weight_buckets.setdefault(wk, []).append((w, avg_w))
        weight_series = [
            WeightPoint(
                date=wk.isoformat(),
                label=_short_date_label(wk),
                weight_kg=round(sum(p[0] for p in pts) / len(pts), 2),
                rolling_7d_avg_kg=round(sum(p[1] for p in pts) / len(pts), 2),
            )
            for wk, pts in sorted(weight_buckets.items())
        ]
    else:
        weight_series = [
            WeightPoint(
                date=ts.date().isoformat(),
                label=_short_date_label(ts.date()),
                weight_kg=round(w, 2),
                rolling_7d_avg_kg=round(avg_w, 2),
            )
            for ts, w, avg_w, _ in window_logs_full
        ]

    # Waist chart series
    if range_key == "all" and len(waist_raw_points) > 30:
        is_weekly_aggregated = True
        waist_buckets: dict[date, list[float]] = {}
        for d, val in waist_raw_points:
            waist_buckets.setdefault(_week_start(d), []).append(val)
        waist_series = [
            WaistPoint(
                date=wk.isoformat(),
                label=_short_date_label(wk),
                waist_cm=round(sum(vals) / len(vals), 1),
            )
            for wk, vals in sorted(waist_buckets.items())
        ]
    else:
        waist_series = [
            WaistPoint(
                date=d.isoformat(),
                label=_short_date_label(d),
                waist_cm=round(val, 1),
            )
            for d, val in waist_raw_points
        ]

    # 2. Body Fat % Range & Reality Score History
    filtered_reports: list[tuple[int, date, dict[str, Any]]] = []
    for rep in reality_reports:
        wk_num = rep.get("week_number")
        ts = _parse_iso_dt(rep.get("created_at"))
        if wk_num is None:
            continue
        rep_date = ts.date() if ts else today
        if cutoff is not None and rep_date < cutoff:
            continue
        filtered_reports.append((int(wk_num), rep_date, rep))
    filtered_reports.sort(key=lambda r: (r[0], r[1]))

    body_fat_series: list[BodyFatPoint] = []
    reality_score_series: list[RealityScorePoint] = []
    for wk_num, rep_date, rep in filtered_reports:
        score = rep.get("reality_score")
        if score is not None:
            reality_score_series.append(
                RealityScorePoint(
                    week_number=wk_num,
                    label=f"W{wk_num}",
                    date=rep_date.isoformat(),
                    reality_score=int(score),
                )
            )
        bf_min = rep.get("bf_min_pct")
        bf_max = rep.get("bf_max_pct")
        if bf_min is not None and bf_max is not None:
            b_min = round(float(bf_min), 1)
            b_max = round(float(bf_max), 1)
            body_fat_series.append(
                BodyFatPoint(
                    week_number=wk_num,
                    label=f"W{wk_num}",
                    date=rep_date.isoformat(),
                    bf_min_pct=b_min,
                    bf_max_pct=b_max,
                    bf_midpoint_pct=round((b_min + b_max) / 2.0, 1),
                )
            )

    # 3. Weekly Training Volume & Top 3 Compound Lift Estimated 1RM Progression
    volume_buckets: dict[date, tuple[float, int]] = {}
    for sess in workout_sessions:
        if sess.get("status") != "completed":
            continue
        ts = _parse_iso_dt(sess.get("completed_at") or sess.get("started_at"))
        if ts is None:
            continue
        d = ts.date()
        if cutoff is not None and d < cutoff:
            continue
        wk = _week_start(d)
        vol = float(sess.get("total_volume_kg") or 0.0)
        prev_vol, prev_cnt = volume_buckets.get(wk, (0.0, 0))
        volume_buckets[wk] = (prev_vol + vol, prev_cnt + 1)

    weekly_volume_series = [
        WeeklyVolumePoint(
            week_start=wk.isoformat(),
            label=_short_date_label(wk),
            total_volume_kg=round(total_vol, 1),
            sessions_count=cnt,
        )
        for wk, (total_vol, cnt) in sorted(volume_buckets.items())
    ]

    # Top 3 most-logged weighted exercises with Epley 1RM: weight * (1 + reps/30)
    exercise_sets_map: dict[str, list[tuple[date, float, int, bool]]] = {}
    exercise_volume_map: dict[str, float] = {}
    for s in workout_sets:
        name = str(s.get("exercise_name") or "").strip()
        ts = _parse_iso_dt(s.get("logged_at"))
        if not name or ts is None:
            continue
        d = ts.date()
        if cutoff is not None and d < cutoff:
            continue
        weight = float(s.get("weight_kg") or 0.0)
        reps = int(s.get("reps") or 0)
        if weight <= 0 or reps <= 0:
            continue
        is_pr = bool(s.get("is_pr"))
        exercise_sets_map.setdefault(name, []).append((d, weight, reps, is_pr))
        exercise_volume_map[name] = exercise_volume_map.get(name, 0.0) + (weight * reps)

    top_exercises = sorted(
        exercise_sets_map.keys(),
        key=lambda n: (-len(exercise_sets_map[n]), -exercise_volume_map.get(n, 0.0), n.lower()),
    )[:3]

    lift_progressions: list[LiftProgressionSeries] = []
    for name in top_exercises:
        rows = exercise_sets_map[name]
        by_day: dict[date, tuple[float, int, float, bool]] = {}
        for d, weight, reps, is_pr in rows:
            epley = round(weight * (1.0 + reps / 30.0), 2)
            existing = by_day.get(d)
            if existing is None or epley > existing[2]:
                by_day[d] = (weight, reps, epley, is_pr or (existing[3] if existing else False))
            elif is_pr and existing is not None:
                by_day[d] = (existing[0], existing[1], existing[2], True)

        sorted_days = sorted(by_day.items(), key=lambda kv: kv[0])
        if range_key == "all" and len(sorted_days) > 30:
            is_weekly_aggregated = True
            wk_best: dict[date, tuple[float, int, float, bool]] = {}
            for d, val in sorted_days:
                wk = _week_start(d)
                prev = wk_best.get(wk)
                if prev is None or val[2] > prev[2]:
                    wk_best[wk] = (val[0], val[1], val[2], val[3] or (prev[3] if prev else False))
            points = [
                Lift1RMPoint(
                    date=wk.isoformat(),
                    label=_short_date_label(wk),
                    best_weight_kg=round(v[0], 2),
                    best_reps=v[1],
                    estimated_1rm_kg=round(v[2], 2),
                    is_pr=v[3],
                )
                for wk, v in sorted(wk_best.items())
            ]
        else:
            points = [
                Lift1RMPoint(
                    date=d.isoformat(),
                    label=_short_date_label(d),
                    best_weight_kg=round(v[0], 2),
                    best_reps=v[1],
                    estimated_1rm_kg=round(v[2], 2),
                    is_pr=v[3],
                )
                for d, v in sorted_days
            ]

        best_e1rm = max((p.estimated_1rm_kg for p in points), default=0.0)
        delta_e1rm = (
            round(points[-1].estimated_1rm_kg - points[0].estimated_1rm_kg, 2)
            if len(points) >= 2
            else None
        )
        lift_progressions.append(
            LiftProgressionSeries(
                exercise_name=name,
                total_sets=len(rows),
                best_e1rm_kg=round(best_e1rm, 2),
                delta_e1rm_kg=delta_e1rm,
                points=points,
            )
        )

    # 4. Nutrition Adherence Trend
    daily_nutrition: dict[date, list[float]] = {}
    for f in food_logs:
        raw_d = f.get("logged_date")
        if not isinstance(raw_d, str) or len(raw_d) < 10:
            continue
        try:
            d = date.fromisoformat(raw_d[:10])
        except ValueError:
            continue
        if cutoff is not None and d < cutoff:
            continue
        cal = float(f.get("calories") or 0.0)
        prot = float(f.get("protein_g") or 0.0)
        prev = daily_nutrition.get(d, [0.0, 0.0])
        daily_nutrition[d] = [prev[0] + cal, prev[1] + prot]

    sorted_nutrition_days = sorted(daily_nutrition.items(), key=lambda kv: kv[0])
    nutrition_days_logged = len(sorted_nutrition_days)
    avg_calories = (
        round(sum(v[0] for _, v in sorted_nutrition_days) / nutrition_days_logged, 0)
        if nutrition_days_logged > 0
        else None
    )
    avg_protein_g = (
        round(sum(v[1] for _, v in sorted_nutrition_days) / nutrition_days_logged, 1)
        if nutrition_days_logged > 0
        else None
    )

    # Determine target calories & protein deterministically
    target_calories: int | None = None
    target_protein_g: float | None = None
    if active_diet_plan and active_diet_plan.get("target_calories"):
        target_calories = int(active_diet_plan["target_calories"])
        if active_diet_plan.get("target_protein_g"):
            target_protein_g = float(active_diet_plan["target_protein_g"])
    elif profile and parsed_logs:
        ref_weight = parsed_logs[-1][1]
        try:
            metrics = calculate_mifflin_st_jeor(
                MetricsCalculateRequest(
                    weight_kg=ref_weight,
                    height_cm=float(profile["height_cm"]),
                    age=int(profile["age"]),
                    gender=profile["gender"],
                    activity_level=profile["activity_level"],
                )
            )
            if fitness_goal == "lose_fat":
                target_calories = metrics.cut_calories
            elif fitness_goal == "lean_bulk":
                target_calories = metrics.lean_bulk_calories
            else:
                target_calories = metrics.tdee
            target_protein_g = round(ref_weight * 1.8, 1)
        except (KeyError, TypeError, ValueError):
            pass

    nutrition_adherence_pct: float | None = None
    if target_calories and target_calories > 0 and nutrition_days_logged > 0:
        low_band = target_calories * 0.85
        high_band = target_calories * 1.15
        on_target_days = sum(
            1
            for _, vals in sorted_nutrition_days
            if low_band <= vals[0] <= high_band
        )
        nutrition_adherence_pct = round(
            (on_target_days / nutrition_days_logged) * 100.0, 1
        )

    if range_key == "all" and len(sorted_nutrition_days) > 30:
        is_weekly_aggregated = True
        nut_buckets: dict[date, list[list[float]]] = {}
        for d, vals in sorted_nutrition_days:
            nut_buckets.setdefault(_week_start(d), []).append(vals)
        nutrition_series = [
            NutritionPoint(
                date=wk.isoformat(),
                label=_short_date_label(wk),
                calories=round(sum(x[0] for x in rows) / len(rows), 0),
                protein_g=round(sum(x[1] for x in rows) / len(rows), 1),
            )
            for wk, rows in sorted(nut_buckets.items())
        ]
    else:
        nutrition_series = [
            NutritionPoint(
                date=d.isoformat(),
                label=_short_date_label(d),
                calories=round(vals[0], 0),
                protein_g=round(vals[1], 1),
            )
            for d, vals in sorted_nutrition_days
        ]

    trend_verdict = _build_trend_verdict(
        fitness_goal=fitness_goal,
        window_logs=[
            (ts, w, avg_w) for ts, w, avg_w, _ in window_logs_full
        ],
        weekly_rate_kg=weekly_rate_kg,
        nutrition_adherence_pct=nutrition_adherence_pct,
    )

    return AnalyticsTrendsResponse(
        range=range_key,
        fitness_goal=fitness_goal,
        is_weekly_aggregated=is_weekly_aggregated,
        trend_verdict=trend_verdict,
        latest_weight_kg=latest_weight_kg,
        weight_change_kg=weight_change_kg,
        weekly_rate_kg=weekly_rate_kg,
        latest_waist_cm=latest_waist_cm,
        waist_change_cm=waist_change_cm,
        weight_series=weight_series,
        waist_series=waist_series,
        body_fat_series=body_fat_series,
        weekly_volume_series=weekly_volume_series,
        lift_progressions=lift_progressions,
        nutrition_series=nutrition_series,
        target_calories=target_calories,
        target_protein_g=target_protein_g,
        avg_calories=avg_calories,
        avg_protein_g=avg_protein_g,
        nutrition_adherence_pct=nutrition_adherence_pct,
        nutrition_days_logged=nutrition_days_logged,
        reality_score_series=reality_score_series,
    )


def fetch_analytics_trends_for_user(
    access_token: str | None,
    range_key: RangeKey = "30d",
) -> AnalyticsTrendsResponse:
    """Fetch user's historical body, workout, nutrition, and reality tables under Supabase RLS."""
    if not access_token:
        raise ValueError("Authorization Bearer token is required for analytics.")

    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not supabase_url or not supabase_anon_key:
        raise RuntimeError("SUPABASE_URL or SUPABASE_ANON_KEY not configured in backend/.env.")

    headers = {
        "apikey": supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
    }

    with httpx.Client(timeout=15.0) as client:
        profile_resp = client.get(
            f"{supabase_url}/rest/v1/profiles",
            headers=headers,
            params={"select": "age,gender,height_cm,activity_level,fitness_goal", "limit": "1"},
        )
        body_resp = client.get(
            f"{supabase_url}/rest/v1/body_logs",
            headers=headers,
            params={"select": "logged_at,weight_kg,waist_cm", "order": "logged_at.asc"},
        )
        sessions_resp = client.get(
            f"{supabase_url}/rest/v1/workout_sessions",
            headers=headers,
            params={
                "select": "started_at,completed_at,status,total_volume_kg",
                "status": "eq.completed",
                "order": "started_at.asc",
            },
        )
        sets_resp = client.get(
            f"{supabase_url}/rest/v1/workout_sets",
            headers=headers,
            params={
                "select": "exercise_name,reps,weight_kg,is_pr,logged_at",
                "order": "logged_at.asc",
            },
        )
        food_resp = client.get(
            f"{supabase_url}/rest/v1/food_logs",
            headers=headers,
            params={
                "select": "logged_date,calories,protein_g",
                "order": "logged_date.asc",
            },
        )
        reports_resp = client.get(
            f"{supabase_url}/rest/v1/weekly_reality_reports",
            headers=headers,
            params={
                "select": "week_number,created_at,reality_score,bf_min_pct,bf_max_pct",
                "order": "week_number.asc",
            },
        )
        diet_resp = client.get(
            f"{supabase_url}/rest/v1/diet_plans",
            headers=headers,
            params={
                "select": "target_calories,target_protein_g",
                "is_active": "eq.true",
                "limit": "1",
            },
        )

    for resp, label in (
        (profile_resp, "profiles"),
        (body_resp, "body_logs"),
        (sessions_resp, "workout_sessions"),
        (sets_resp, "workout_sets"),
        (food_resp, "food_logs"),
        (reports_resp, "weekly_reality_reports"),
    ):
        if resp.status_code != 200:
            raise RuntimeError(f"Unable to fetch {label} ({resp.status_code}).")

    profiles = profile_resp.json()
    diet_plans = diet_resp.json() if diet_resp.status_code == 200 else []

    return compute_analytics_trends(
        range_key=range_key,
        profile=profiles[0] if profiles else None,
        body_logs=body_resp.json(),
        workout_sessions=sessions_resp.json(),
        workout_sets=sets_resp.json(),
        food_logs=food_resp.json(),
        reality_reports=reports_resp.json(),
        active_diet_plan=diet_plans[0] if diet_plans else None,
    )
