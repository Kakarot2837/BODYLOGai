import os
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from app.metrics import MetricsCalculateRequest, calculate_mifflin_st_jeor
from app.services.nutrition_service import compute_macro_targets


def _parse_dt(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    s = raw.strip()
    if len(s) == 10:
        try:
            d = date.fromisoformat(s)
            return datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
        except ValueError:
            return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def build_coach_snapshot(
    *,
    profile: dict[str, Any] | None,
    body_logs: list[dict[str, Any]],
    latest_reality_report: dict[str, Any] | None,
    workout_plan: dict[str, Any] | None,
    workout_sessions_7d: list[dict[str, Any]],
    workout_sets_7d: list[dict[str, Any]],
    food_logs_7d: list[dict[str, Any]],
    water_logs_7d: list[dict[str, Any]],
    active_diet_plan: dict[str, Any] | None,
    active_injuries: list[dict[str, Any]],
    latest_blood_report: dict[str, Any] | None,
    latest_blood_markers: list[dict[str, Any]],
    anchor_date: date | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Build a strictly factual Live User Reality Snapshot and active context_badges."""
    today = anchor_date or datetime.now(timezone.utc).date()
    cutoff_14d = today - timedelta(days=13)
    cutoff_7d = today - timedelta(days=6)
    badges: list[str] = []

    # 1. Body logs (14d trend + latest)
    parsed_logs: list[tuple[datetime, float, float | None]] = []
    for row in body_logs:
        ts = _parse_dt(row.get("logged_at"))
        w = row.get("weight_kg")
        if ts is None or w is None:
            continue
        waist = float(row["waist_cm"]) if row.get("waist_cm") is not None else None
        parsed_logs.append((ts, float(w), waist))
    parsed_logs.sort(key=lambda x: x[0])

    logs_14d = [item for item in parsed_logs if item[0].date() >= cutoff_14d]
    latest_weight_kg = round(parsed_logs[-1][1], 2) if parsed_logs else None
    latest_waist_cm = next(
        (round(item[2], 1) for item in reversed(parsed_logs) if item[2] is not None),
        None,
    )
    weight_delta_14d = (
        round(logs_14d[-1][1] - logs_14d[0][1], 2) if len(logs_14d) >= 2 else None
    )

    if parsed_logs:
        badges.append("Weight Trend")
        body_section: dict[str, Any] = {
            "status": "logged",
            "latest_weight_kg": latest_weight_kg,
            "latest_waist_cm": latest_waist_cm,
            "weigh_ins_last_14d": len(logs_14d),
            "weight_change_14d_kg": weight_delta_14d,
            "latest_logged_date": parsed_logs[-1][0].date().isoformat(),
        }
    else:
        body_section = {"status": "No data logged yet."}

    # 2. Profile & Calorie/Macro Targets
    targets_section: dict[str, Any] = {"status": "No data logged yet."}
    profile_section: dict[str, Any] = {"status": "No data logged yet."}
    if profile:
        badges.append("Profile & Targets")
        goal = str(profile.get("fitness_goal") or "maintain")
        profile_section = {
            "age": profile.get("age"),
            "gender": profile.get("gender"),
            "height_cm": profile.get("height_cm"),
            "activity_level": profile.get("activity_level"),
            "fitness_goal": goal,
            "unit_system": profile.get("unit_system", "metric"),
            "training_env": profile.get("training_env"),
            "diet_pref": profile.get("diet_pref"),
        }
        if latest_weight_kg and profile.get("height_cm") and profile.get("age"):
            try:
                energy = calculate_mifflin_st_jeor(
                    MetricsCalculateRequest(
                        weight_kg=latest_weight_kg,
                        height_cm=float(profile["height_cm"]),
                        age=int(profile["age"]),
                        gender=profile["gender"],
                        activity_level=profile["activity_level"],
                    )
                )
                goal_kcal = (
                    energy.cut_calories
                    if goal == "lose_fat"
                    else energy.lean_bulk_calories
                    if goal == "lean_bulk"
                    else energy.tdee
                )
                plan_kcal = (
                    int(active_diet_plan["target_calories"])
                    if active_diet_plan and active_diet_plan.get("target_calories")
                    else goal_kcal
                )
                macros = compute_macro_targets(plan_kcal, latest_weight_kg, goal)  # type: ignore[arg-type]
                targets_section = {
                    "bmr_kcal": energy.bmr,
                    "tdee_kcal": energy.tdee,
                    "goal_target_calories": plan_kcal,
                    "target_protein_g": (
                        int(active_diet_plan["target_protein_g"])
                        if active_diet_plan and active_diet_plan.get("target_protein_g")
                        else macros.target_protein_g
                    ),
                    "target_carbs_g": macros.target_carbs_g,
                    "target_fat_g": macros.target_fat_g,
                }
            except (KeyError, TypeError, ValueError):
                pass

    # 3. Latest Reality Report
    if latest_reality_report:
        badges.append("Reality Score")
        reality_section: dict[str, Any] = {
            "status": "logged",
            "week_number": latest_reality_report.get("week_number"),
            "reality_score": latest_reality_report.get("reality_score"),
            "data_reliability": latest_reality_report.get("data_reliability"),
            "fluctuation_flag": latest_reality_report.get("fluctuation_flag"),
            "bf_min_pct": latest_reality_report.get("bf_min_pct"),
            "bf_max_pct": latest_reality_report.get("bf_max_pct"),
            "photo_consistency_status": latest_reality_report.get(
                "photo_consistency_status"
            ),
        }
    else:
        reality_section = {"status": "No data logged yet."}

    # 4. Last 7 Days Workouts
    completed_sessions = [
        s
        for s in workout_sessions_7d
        if s.get("status") == "completed"
        and (
            (_parse_dt(s.get("completed_at") or s.get("started_at")) or datetime.min.replace(tzinfo=timezone.utc)).date()
            >= cutoff_7d
        )
    ]
    planned_days = (
        int(workout_plan["days_per_week"])
        if workout_plan and workout_plan.get("days_per_week")
        else None
    )
    if completed_sessions or workout_sets_7d or workout_plan:
        badges.append("Workouts")
        total_volume_7d = round(
            sum(float(s.get("total_volume_kg") or 0.0) for s in completed_sessions), 1
        )
        pr_exercises_7d = sorted(
            {
                str(st.get("exercise_name"))
                for st in workout_sets_7d
                if st.get("is_pr") and st.get("exercise_name")
            }
        )
        missed_vs_plan = (
            max(0, planned_days - len(completed_sessions))
            if planned_days is not None
            else None
        )
        workouts_section: dict[str, Any] = {
            "status": "logged" if completed_sessions else "plan_only_no_completed_sessions_7d",
            "completed_sessions_7d": len(completed_sessions),
            "planned_days_per_week": planned_days,
            "missed_sessions_vs_plan_7d": missed_vs_plan,
            "total_volume_7d_kg": total_volume_7d,
            "sets_logged_7d": len(workout_sets_7d),
            "prs_hit_7d": pr_exercises_7d[:5],
        }
    else:
        workouts_section = {"status": "No data logged yet."}

    # 5. Last 7 Days Diet & Water
    daily_food: dict[str, list[float]] = {}
    for f in food_logs_7d:
        raw_d = str(f.get("logged_date") or "")[:10]
        if not raw_d:
            continue
        prev = daily_food.get(raw_d, [0.0, 0.0])
        daily_food[raw_d] = [
            prev[0] + float(f.get("calories") or 0.0),
            prev[1] + float(f.get("protein_g") or 0.0),
        ]

    daily_water: dict[str, int] = {}
    for w in water_logs_7d:
        raw_d = str(w.get("logged_date") or "")[:10]
        if raw_d:
            daily_water[raw_d] = daily_water.get(raw_d, 0) + int(w.get("amount_ml") or 0)

    if daily_food or daily_water:
        badges.append("7d Diet")
        days_food_logged = len(daily_food)
        avg_cal = (
            round(sum(v[0] for v in daily_food.values()) / days_food_logged)
            if days_food_logged > 0
            else None
        )
        avg_prot = (
            round(sum(v[1] for v in daily_food.values()) / days_food_logged, 1)
            if days_food_logged > 0
            else None
        )
        avg_water = (
            round(sum(daily_water.values()) / len(daily_water))
            if daily_water
            else None
        )
        diet_section: dict[str, Any] = {
            "status": "logged",
            "days_logged_of_7": days_food_logged,
            "avg_daily_calories_on_logged_days": avg_cal,
            "avg_daily_protein_g_on_logged_days": avg_prot,
            "water_days_logged_of_7": len(daily_water),
            "avg_daily_water_ml": avg_water,
        }
    else:
        diet_section = {"status": "No data logged yet."}

    # 6. Active Injuries
    non_resolved_injuries = [
        inj for inj in active_injuries if inj.get("status") != "resolved"
    ]
    if non_resolved_injuries:
        badges.append("Active Injury")
        injuries_section: list[dict[str, Any]] | dict[str, str] = [
            {
                "body_part": inj.get("body_part"),
                "injury_label": inj.get("injury_label"),
                "pain_level": inj.get("pain_level"),
                "status": inj.get("status"),
                "movement_limitations": inj.get("movement_limitations"),
            }
            for inj in non_resolved_injuries
        ]
    else:
        injuries_section = {"status": "None reported."}

    # 7. Latest Blood Report (highlight out-of-range low/high markers)
    if latest_blood_report or latest_blood_markers:
        badges.append("Lab Panel")
        abnormal = [
            {
                "display_name": m.get("display_name"),
                "value": m.get("value"),
                "unit": m.get("unit"),
                "ref_min": m.get("ref_min"),
                "ref_max": m.get("ref_max"),
                "status": m.get("status"),
            }
            for m in latest_blood_markers
            if m.get("status") in ("low", "high")
        ]
        blood_section: dict[str, Any] = {
            "status": "logged",
            "report_date": (latest_blood_report or {}).get("report_date"),
            "lab_name": (latest_blood_report or {}).get("lab_name"),
            "total_markers": len(latest_blood_markers),
            "out_of_range_markers": abnormal,
        }
    else:
        blood_section = {"status": "No data logged yet."}

    snapshot = {
        "snapshot_date": today.isoformat(),
        "profile": profile_section,
        "calorie_and_macro_targets": targets_section,
        "weight_and_body_14d": body_section,
        "latest_reality_report": reality_section,
        "workouts_7d": workouts_section,
        "nutrition_7d": diet_section,
        "active_injuries": injuries_section,
        "latest_blood_panel": blood_section,
    }
    return snapshot, badges


def fetch_coach_snapshot_for_user(access_token: str) -> tuple[dict[str, Any], list[str]]:
    """Fetch a live user reality snapshot across Supabase tables under RLS."""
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
    today = datetime.now(timezone.utc).date()
    seven_days_ago_iso = (today - timedelta(days=6)).isoformat()
    thirty_days_ago_ts = f"{(today - timedelta(days=29)).isoformat()}T00:00:00Z"
    seven_days_ago_ts = f"{seven_days_ago_iso}T00:00:00Z"

    with httpx.Client(timeout=15.0) as client:
        prof_r = client.get(
            f"{supabase_url}/rest/v1/profiles",
            headers=headers,
            params={"select": "*", "limit": "1"},
        )
        body_r = client.get(
            f"{supabase_url}/rest/v1/body_logs",
            headers=headers,
            params={
                "select": "logged_at,weight_kg,waist_cm",
                "order": "logged_at.desc",
                "limit": "40",
            },
        )
        reality_r = client.get(
            f"{supabase_url}/rest/v1/weekly_reality_reports",
            headers=headers,
            params={"select": "*", "order": "week_number.desc", "limit": "1"},
        )
        plan_r = client.get(
            f"{supabase_url}/rest/v1/workout_plans",
            headers=headers,
            params={"select": "name,days_per_week,environment", "is_active": "eq.true", "limit": "1"},
        )
        sess_r = client.get(
            f"{supabase_url}/rest/v1/workout_sessions",
            headers=headers,
            params={
                "select": "started_at,completed_at,status,total_volume_kg",
                "started_at": f"gte.{thirty_days_ago_ts}",
                "order": "started_at.desc",
            },
        )
        sets_r = client.get(
            f"{supabase_url}/rest/v1/workout_sets",
            headers=headers,
            params={
                "select": "exercise_name,reps,weight_kg,is_pr,logged_at",
                "logged_at": f"gte.{seven_days_ago_ts}",
                "order": "logged_at.desc",
            },
        )
        food_r = client.get(
            f"{supabase_url}/rest/v1/food_logs",
            headers=headers,
            params={
                "select": "logged_date,calories,protein_g",
                "logged_date": f"gte.{seven_days_ago_iso}",
            },
        )
        water_r = client.get(
            f"{supabase_url}/rest/v1/water_logs",
            headers=headers,
            params={
                "select": "logged_date,amount_ml",
                "logged_date": f"gte.{seven_days_ago_iso}",
            },
        )
        diet_plan_r = client.get(
            f"{supabase_url}/rest/v1/diet_plans",
            headers=headers,
            params={"select": "target_calories,target_protein_g", "is_active": "eq.true", "limit": "1"},
        )
        inj_r = client.get(
            f"{supabase_url}/rest/v1/user_injuries",
            headers=headers,
            params={"select": "body_part,injury_label,pain_level,status,movement_limitations"},
        )
        blood_rep_r = client.get(
            f"{supabase_url}/rest/v1/blood_reports",
            headers=headers,
            params={
                "select": "id,report_date,lab_name",
                "order": "report_date.desc,created_at.desc",
                "limit": "1",
            },
        )

        blood_reports = blood_rep_r.json() if blood_rep_r.status_code == 200 else []
        latest_blood_report = blood_reports[0] if blood_reports else None
        latest_blood_markers: list[dict[str, Any]] = []
        if latest_blood_report and latest_blood_report.get("id"):
            markers_r = client.get(
                f"{supabase_url}/rest/v1/blood_markers",
                headers=headers,
                params={
                    "select": "display_name,value,unit,ref_min,ref_max,status",
                    "report_id": f"eq.{latest_blood_report['id']}",
                },
            )
            if markers_r.status_code == 200:
                latest_blood_markers = markers_r.json()

    profiles = prof_r.json() if prof_r.status_code == 200 else []
    realities = reality_r.json() if reality_r.status_code == 200 else []
    plans = plan_r.json() if plan_r.status_code == 200 else []
    diet_plans = diet_plan_r.json() if diet_plan_r.status_code == 200 else []

    return build_coach_snapshot(
        profile=profiles[0] if profiles else None,
        body_logs=body_r.json() if body_r.status_code == 200 else [],
        latest_reality_report=realities[0] if realities else None,
        workout_plan=plans[0] if plans else None,
        workout_sessions_7d=sess_r.json() if sess_r.status_code == 200 else [],
        workout_sets_7d=sets_r.json() if sets_r.status_code == 200 else [],
        food_logs_7d=food_r.json() if food_r.status_code == 200 else [],
        water_logs_7d=water_r.json() if water_r.status_code == 200 else [],
        active_diet_plan=diet_plans[0] if diet_plans else None,
        active_injuries=inj_r.json() if inj_r.status_code == 200 else [],
        latest_blood_report=latest_blood_report,
        latest_blood_markers=latest_blood_markers,
        anchor_date=today,
    )
