import unittest
from datetime import date, timedelta

from app.services.analytics_engine import compute_analytics_trends


class AnalyticsEngineTests(unittest.TestCase):
    def test_empty_inputs_return_honest_empty_series_and_insufficient_verdict(self) -> None:
        res = compute_analytics_trends(
            range_key="30d",
            profile={
                "age": 26,
                "gender": "male",
                "height_cm": 176,
                "activity_level": "moderate",
                "fitness_goal": "lose_fat",
            },
            body_logs=[],
            workout_sessions=[],
            workout_sets=[],
            food_logs=[],
            reality_reports=[],
            anchor_date=date(2026, 12, 24),
        )
        self.assertEqual(res.weight_series, [])
        self.assertEqual(res.weekly_volume_series, [])
        self.assertEqual(res.lift_progressions, [])
        self.assertEqual(res.nutrition_series, [])
        self.assertEqual(res.reality_score_series, [])
        self.assertEqual(res.trend_verdict.status, "insufficient_data")
        self.assertIn("Insufficient Data", res.trend_verdict.headline)

    def test_weight_rolling_avg_epley_1rm_nutrition_adherence_and_verdict(self) -> None:
        anchor = date(2026, 12, 24)
        body_logs = [
            {"logged_at": (anchor - timedelta(days=21)).isoformat() + "T08:00:00Z", "weight_kg": 80.0, "waist_cm": 88.0},
            {"logged_at": (anchor - timedelta(days=14)).isoformat() + "T08:00:00Z", "weight_kg": 79.5, "waist_cm": 87.5},
            {"logged_at": (anchor - timedelta(days=7)).isoformat() + "T08:00:00Z", "weight_kg": 79.0, "waist_cm": None},
            {"logged_at": anchor.isoformat() + "T08:00:00Z", "weight_kg": 78.6, "waist_cm": 86.5},
        ]
        sessions = [
            {"started_at": (anchor - timedelta(days=10)).isoformat() + "T10:00:00Z", "completed_at": (anchor - timedelta(days=10)).isoformat() + "T11:00:00Z", "status": "completed", "total_volume_kg": 4200},
            {"started_at": (anchor - timedelta(days=2)).isoformat() + "T10:00:00Z", "completed_at": (anchor - timedelta(days=2)).isoformat() + "T11:00:00Z", "status": "completed", "total_volume_kg": 4600},
        ]
        sets = [
            {"exercise_name": "Barbell Bench Press", "reps": 8, "weight_kg": 60.0, "is_pr": False, "logged_at": (anchor - timedelta(days=10)).isoformat() + "T10:20:00Z"},
            {"exercise_name": "Barbell Bench Press", "reps": 10, "weight_kg": 60.0, "is_pr": True, "logged_at": (anchor - timedelta(days=2)).isoformat() + "T10:20:00Z"},
            {"exercise_name": "Barbell Squat", "reps": 5, "weight_kg": 100.0, "is_pr": False, "logged_at": (anchor - timedelta(days=2)).isoformat() + "T10:40:00Z"},
        ]
        food_logs = [
            {"logged_date": (anchor - timedelta(days=2)).isoformat(), "calories": 2100, "protein_g": 150},
            {"logged_date": (anchor - timedelta(days=1)).isoformat(), "calories": 2050, "protein_g": 145},
        ]
        reports = [
            {"week_number": 1, "created_at": (anchor - timedelta(days=14)).isoformat() + "T09:00:00Z", "reality_score": 72, "bf_min_pct": 18.0, "bf_max_pct": 21.0},
            {"week_number": 2, "created_at": anchor.isoformat() + "T09:00:00Z", "reality_score": 85, "bf_min_pct": 17.0, "bf_max_pct": 20.0},
        ]

        res = compute_analytics_trends(
            range_key="30d",
            profile={
                "age": 26,
                "gender": "male",
                "height_cm": 176,
                "activity_level": "moderate",
                "fitness_goal": "lose_fat",
            },
            body_logs=body_logs,
            workout_sessions=sessions,
            workout_sets=sets,
            food_logs=food_logs,
            reality_reports=reports,
            active_diet_plan={"target_calories": 2100, "target_protein_g": 150},
            anchor_date=anchor,
        )

        self.assertEqual(len(res.weight_series), 4)
        self.assertEqual(len(res.waist_series), 3)
        self.assertEqual(res.weight_change_kg, -1.4)
        self.assertEqual(res.waist_change_cm, -1.5)
        self.assertEqual(res.trend_verdict.status, "on_pace")
        self.assertIn("On Pace", res.trend_verdict.headline)

        # Bench press Epley: 60*(1+8/30)=76.0 -> 60*(1+10/30)=80.0
        bench = next(lp for lp in res.lift_progressions if lp.exercise_name == "Barbell Bench Press")
        self.assertEqual(bench.best_e1rm_kg, 80.0)
        self.assertEqual(bench.delta_e1rm_kg, 4.0)

        self.assertEqual(res.nutrition_adherence_pct, 100.0)
        self.assertEqual(res.avg_calories, 2075.0)
        self.assertEqual(len(res.body_fat_series), 2)
        self.assertEqual(res.body_fat_series[1].bf_midpoint_pct, 18.5)
        self.assertEqual(len(res.reality_score_series), 2)

    def test_all_range_downsamples_weekly_when_over_30_points(self) -> None:
        anchor = date(2026, 12, 24)
        logs = [
            {
                "logged_at": (anchor - timedelta(days=i)).isoformat() + "T08:00:00Z",
                "weight_kg": 80.0 - i * 0.05,
                "waist_cm": None,
            }
            for i in range(45)
        ]
        res = compute_analytics_trends(
            range_key="all",
            profile=None,
            body_logs=logs,
            workout_sessions=[],
            workout_sets=[],
            food_logs=[],
            reality_reports=[],
            anchor_date=anchor,
        )
        self.assertTrue(res.is_weekly_aggregated)
        self.assertLessEqual(len(res.weight_series), 10)


if __name__ == "__main__":
    unittest.main()
