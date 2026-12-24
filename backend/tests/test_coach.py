import os
import unittest
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.coach_context import build_coach_snapshot
from app.services.coach_service import _run_coach_interaction


class CoachTests(unittest.TestCase):
    def test_build_coach_snapshot_empty_sections_never_fabricate_data(self) -> None:
        snapshot, badges = build_coach_snapshot(
            profile=None,
            body_logs=[],
            latest_reality_report=None,
            workout_plan=None,
            workout_sessions_7d=[],
            workout_sets_7d=[],
            food_logs_7d=[],
            water_logs_7d=[],
            active_diet_plan=None,
            active_injuries=[],
            latest_blood_report=None,
            latest_blood_markers=[],
            anchor_date=date(2026, 12, 24),
        )
        self.assertEqual(badges, [])
        self.assertEqual(snapshot["weight_and_body_14d"]["status"], "No data logged yet.")
        self.assertEqual(snapshot["workouts_7d"]["status"], "No data logged yet.")
        self.assertEqual(snapshot["nutrition_7d"]["status"], "No data logged yet.")
        self.assertEqual(snapshot["latest_blood_panel"]["status"], "No data logged yet.")

    def test_build_coach_snapshot_collects_exact_metrics_and_badges(self) -> None:
        anchor = date(2026, 12, 24)
        snapshot, badges = build_coach_snapshot(
            profile={
                "age": 27,
                "gender": "male",
                "height_cm": 175,
                "activity_level": "moderate",
                "fitness_goal": "lose_fat",
                "unit_system": "metric",
                "training_env": "gym",
                "diet_pref": "non_veg",
            },
            body_logs=[
                {"logged_at": (anchor - timedelta(days=10)).isoformat() + "T08:00:00Z", "weight_kg": 79.0, "waist_cm": 87.0},
                {"logged_at": anchor.isoformat() + "T08:00:00Z", "weight_kg": 78.2, "waist_cm": 86.0},
            ],
            latest_reality_report={
                "week_number": 3,
                "reality_score": 68,
                "data_reliability": "medium",
                "fluctuation_flag": "on_track",
                "bf_min_pct": 16.0,
                "bf_max_pct": 19.0,
                "photo_consistency_status": "consistent",
            },
            workout_plan={"name": "Upper Lower", "days_per_week": 4},
            workout_sessions_7d=[
                {
                    "started_at": (anchor - timedelta(days=1)).isoformat() + "T10:00:00Z",
                    "completed_at": (anchor - timedelta(days=1)).isoformat() + "T11:00:00Z",
                    "status": "completed",
                    "total_volume_kg": 4500,
                }
            ],
            workout_sets_7d=[
                {"exercise_name": "Barbell Bench Press", "reps": 8, "weight_kg": 70, "is_pr": True}
            ],
            food_logs_7d=[
                {"logged_date": (anchor - timedelta(days=1)).isoformat(), "calories": 1950, "protein_g": 135},
                {"logged_date": anchor.isoformat(), "calories": 2050, "protein_g": 145},
            ],
            water_logs_7d=[
                {"logged_date": anchor.isoformat(), "amount_ml": 2500}
            ],
            active_diet_plan={"target_calories": 2000, "target_protein_g": 150},
            active_injuries=[
                {
                    "body_part": "shoulder",
                    "injury_label": "Shoulder Impingement",
                    "pain_level": 7,
                    "status": "active",
                    "movement_limitations": "Avoid overhead pressing",
                }
            ],
            latest_blood_report={"report_date": "2026-12-20", "lab_name": "Metropolis"},
            latest_blood_markers=[
                {"display_name": "Hemoglobin", "value": 14.5, "unit": "g/dL", "ref_min": 13.0, "ref_max": 17.0, "status": "normal"},
                {"display_name": "Vitamin B12", "value": 165.0, "unit": "pg/mL", "ref_min": 211.0, "ref_max": 911.0, "status": "low"},
            ],
            anchor_date=anchor,
        )

        self.assertEqual(
            badges,
            [
                "Weight Trend",
                "Profile & Targets",
                "Reality Score",
                "Workouts",
                "7d Diet",
                "Active Injury",
                "Lab Panel",
            ],
        )
        self.assertEqual(snapshot["weight_and_body_14d"]["weight_change_14d_kg"], -0.8)
        self.assertEqual(snapshot["nutrition_7d"]["days_logged_of_7"], 2)
        self.assertEqual(snapshot["nutrition_7d"]["avg_daily_calories_on_logged_days"], 2000)
        self.assertEqual(snapshot["workouts_7d"]["missed_sessions_vs_plan_7d"], 3)
        self.assertEqual(len(snapshot["latest_blood_panel"]["out_of_range_markers"]), 1)
        self.assertEqual(
            snapshot["latest_blood_panel"]["out_of_range_markers"][0]["display_name"],
            "Vitamin B12",
        )

    def test_run_coach_interaction_falls_back_cleanly_when_prev_id_expires(self) -> None:
        mock_client = MagicMock()
        mock_client.interactions.create.side_effect = [
            RuntimeError("interaction id expired"),
            SimpleNamespace(id="int_new_2", output_text="You logged food 2 of 7 days."),
        ]

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch("app.services.coach_service.genai.Client", return_value=mock_client),
        ):
            reply, new_id, used_model = _run_coach_interaction(
                prompt="LIVE_USER_SNAPSHOT={} USER_MESSAGE: Audit",
                stateless_fallback_prompt="LIVE_USER_SNAPSHOT={}\nRECENT_THREAD_HISTORY:\nUser: Hi\nUSER_MESSAGE: Audit",
                previous_interaction_id="int_expired_1",
            )

        self.assertEqual(reply, "You logged food 2 of 7 days.")
        self.assertEqual(new_id, "int_new_2")
        self.assertEqual(used_model, "gemini-helium")
        self.assertEqual(mock_client.interactions.create.call_count, 2)
        first_call_kwargs = mock_client.interactions.create.call_args_list[0].kwargs
        second_call_kwargs = mock_client.interactions.create.call_args_list[1].kwargs
        self.assertEqual(first_call_kwargs.get("previous_interaction_id"), "int_expired_1")
        self.assertIsNone(second_call_kwargs.get("previous_interaction_id"))


if __name__ == "__main__":
    unittest.main()
