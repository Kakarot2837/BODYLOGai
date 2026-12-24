import unittest
from datetime import datetime, timedelta, timezone

from app.main import evaluate_reality
from app.services.reality_engine import (
    BodyLogEntry,
    RealityEvaluateRequest,
    WeeklyPhotoEntry,
)


class RealityEngineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.now = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)

    def test_expected_vs_actual_and_high_reliability_score(self) -> None:
        logs = [
            BodyLogEntry(
                logged_at=self.now - timedelta(days=14),
                weight_kg=80.0,
                waist_cm=85.0,
            ),
            BodyLogEntry(
                logged_at=self.now - timedelta(days=4),
                weight_kg=79.4,
            ),
            BodyLogEntry(
                logged_at=self.now - timedelta(days=2),
                weight_kg=79.2,
            ),
            BodyLogEntry(
                logged_at=self.now,
                weight_kg=79.1,
                waist_cm=84.2,
            ),
        ]
        photos = [
            WeeklyPhotoEntry(week_number=3, pose="front"),
            WeeklyPhotoEntry(week_number=3, pose="side"),
            WeeklyPhotoEntry(week_number=3, pose="back"),
        ]
        res = evaluate_reality(
            RealityEvaluateRequest(
                fitness_goal="lose_fat",
                body_logs=logs,
                weekly_photos=photos,
                current_week_number=3,
                reference_time=self.now,
            )
        )
        # 2 weeks elapsed at -0.45 kg/wk => expected 79.10 kg
        self.assertEqual(res.expected_weight_kg, 79.1)
        self.assertEqual(res.actual_weight_kg, 79.1)
        self.assertEqual(res.variance_kg, 0.0)
        self.assertEqual(res.reality_score, 100)
        self.assertEqual(res.data_reliability, "high")
        self.assertEqual(res.fluctuation_flag, "on_track")

    def test_acute_water_shift_over_1kg_in_48h(self) -> None:
        logs = [
            BodyLogEntry(logged_at=self.now - timedelta(days=7), weight_kg=78.0),
            BodyLogEntry(logged_at=self.now - timedelta(hours=24), weight_kg=77.6),
            BodyLogEntry(logged_at=self.now, weight_kg=79.0),
        ]
        res = evaluate_reality(
            RealityEvaluateRequest(
                fitness_goal="lose_fat",
                body_logs=logs,
                reference_time=self.now,
            )
        )
        self.assertEqual(res.fluctuation_flag, "acute_water_shift")
        self.assertIn("water", res.fluctuation_explanation.lower())

    def test_stagnation_watch_over_two_weeks(self) -> None:
        logs = [
            BodyLogEntry(logged_at=self.now - timedelta(days=16), weight_kg=75.0),
            BodyLogEntry(logged_at=self.now - timedelta(days=5), weight_kg=75.1),
            BodyLogEntry(logged_at=self.now - timedelta(days=2), weight_kg=75.0),
            BodyLogEntry(logged_at=self.now, weight_kg=75.05),
        ]
        res = evaluate_reality(
            RealityEvaluateRequest(
                fitness_goal="lose_fat",
                body_logs=logs,
                reference_time=self.now,
            )
        )
        self.assertEqual(res.fluctuation_flag, "stagnation_watch")

    def test_low_reliability_score_without_photos_or_tape(self) -> None:
        logs = [
            BodyLogEntry(logged_at=self.now - timedelta(days=20), weight_kg=70.0),
        ]
        res = evaluate_reality(
            RealityEvaluateRequest(
                fitness_goal="lean_bulk",
                body_logs=logs,
                weekly_photos=[],
                reference_time=self.now,
            )
        )
        self.assertEqual(res.reality_score, 0)
        self.assertEqual(res.data_reliability, "low")
        self.assertEqual(res.expected_weight_kg, 70.0)


if __name__ == "__main__":
    unittest.main()
