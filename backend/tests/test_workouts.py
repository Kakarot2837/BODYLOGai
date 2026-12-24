import asyncio
import json
import os
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.main import generate_workout, progressive_overload
from app.services.progressive_overload import (
    ProgressiveOverloadRequest,
    WorkoutSetRecord,
)
from app.services.workout_generator import WorkoutGenerateRequest


class WorkoutTests(unittest.TestCase):
    def setUp(self) -> None:
        self.now = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)

    def test_progressive_overload_bumps_weight_when_all_sets_hit_top_rep(self) -> None:
        past_sets = [
            WorkoutSetRecord(
                session_id="s1",
                set_number=1,
                reps=12,
                weight_kg=60.0,
                logged_at=self.now - timedelta(days=4),
            ),
            WorkoutSetRecord(
                session_id="s1",
                set_number=2,
                reps=12,
                weight_kg=60.0,
                logged_at=self.now - timedelta(days=4, minutes=-2),
            ),
            WorkoutSetRecord(
                session_id="s1",
                set_number=3,
                reps=12,
                weight_kg=60.0,
                logged_at=self.now - timedelta(days=4, minutes=-4),
            ),
        ]
        current_sets = [
            WorkoutSetRecord(
                session_id="s2",
                set_number=1,
                reps=9,
                weight_kg=62.5,
                logged_at=self.now,
            )
        ]

        res = progressive_overload(
            ProgressiveOverloadRequest(
                exercise_name="Bench Press",
                target_sets=3,
                rep_range_min=8,
                rep_range_max=12,
                past_sets=past_sets,
                current_session_sets=current_sets,
            )
        )
        self.assertEqual(res.status, "increase_weight")
        self.assertEqual(res.recommended_weight_kg, 62.5)
        self.assertEqual(res.current_set_pr_flags, [True])
        self.assertTrue(res.any_new_pr)

    def test_progressive_overload_holds_weight_when_below_rep_min(self) -> None:
        past_sets = [
            WorkoutSetRecord(
                session_id="s1",
                set_number=1,
                reps=8,
                weight_kg=80.0,
                logged_at=self.now - timedelta(days=3),
            ),
            WorkoutSetRecord(
                session_id="s1",
                set_number=2,
                reps=7,
                weight_kg=80.0,
                logged_at=self.now - timedelta(days=3, minutes=-2),
            ),
            WorkoutSetRecord(
                session_id="s1",
                set_number=3,
                reps=6,
                weight_kg=80.0,
                logged_at=self.now - timedelta(days=3, minutes=-4),
            ),
        ]
        res = progressive_overload(
            ProgressiveOverloadRequest(
                exercise_name="Squat",
                target_sets=3,
                rep_range_min=8,
                rep_range_max=10,
                past_sets=past_sets,
            )
        )
        self.assertEqual(res.status, "hold_weight")
        self.assertEqual(res.recommended_weight_kg, 80.0)
        self.assertFalse(res.any_new_pr)

    def test_generate_workout_plan_uses_gemini_interactions(self) -> None:
        sample_plan = {
            "plan_name": "3-Day Dumbbell Recomp",
            "split_summary": "Balanced 3-day full-body dumbbell split.",
            "days": [
                {
                    "day_number": 1,
                    "day_name": "Full Body A",
                    "focus": "Pressing & Quads",
                    "exercises": [
                        {
                            "exercise_name": "Dumbbell Bench Press",
                            "target_sets": 3,
                            "rep_range_min": 8,
                            "rep_range_max": 12,
                            "rest_seconds": 90,
                            "swap_alternative": "Incline Dumbbell Press",
                            "notes": "Control the 2s eccentric.",
                        },
                        {
                            "exercise_name": "Goblet Squat",
                            "target_sets": 3,
                            "rep_range_min": 10,
                            "rep_range_max": 15,
                            "rest_seconds": 90,
                            "swap_alternative": "Dumbbell Split Squat",
                            "notes": "Full depth.",
                        },
                    ],
                },
                {
                    "day_number": 2,
                    "day_name": "Full Body B",
                    "focus": "Pulling & Posterior Chain",
                    "exercises": [
                        {
                            "exercise_name": "One-Arm Dumbbell Row",
                            "target_sets": 3,
                            "rep_range_min": 8,
                            "rep_range_max": 12,
                            "rest_seconds": 90,
                            "swap_alternative": "Chest-Supported Dumbbell Row",
                            "notes": "Full stretch.",
                        },
                        {
                            "exercise_name": "Dumbbell RDL",
                            "target_sets": 3,
                            "rep_range_min": 8,
                            "rep_range_max": 12,
                            "rest_seconds": 120,
                            "swap_alternative": "Single-Leg Dumbbell RDL",
                            "notes": "Hinge at hips.",
                        },
                    ],
                },
            ],
        }
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=json.dumps(sample_plan)
        )

        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "test-key",
                    "GEMINI_FAST_MODEL": "gemini-3.5-flash-lite",
                },
            ),
            patch("app.services.gemini_client.genai.Client", return_value=mock_client),
        ):
            res = asyncio.run(
                generate_workout(
                    WorkoutGenerateRequest(
                        environment="dumbbell",
                        level="intermediate",
                        days_per_week=2,
                        fitness_goal="lose_fat",
                    )
                )
            )

        self.assertEqual(res.days_per_week, 2)
        self.assertEqual(res.days[0].exercises[0].swap_alternative, "Incline Dumbbell Press")
        self.assertEqual(res.model_used, "gemini-3.5-flash-lite")


if __name__ == "__main__":
    unittest.main()
