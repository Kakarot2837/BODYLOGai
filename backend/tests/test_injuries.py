import asyncio
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.main import filter_workout, generate_workout, get_injury_protocols
from app.services.injury_engine import (
    ActiveInjuryInput,
    FilterWorkoutRequest,
    WorkoutDayInput,
    WorkoutExerciseInput,
)
from app.services.workout_generator import WorkoutGenerateRequest


class InjuryEngineTests(unittest.TestCase):
    def test_protocols_library_contains_shoulder_back_knee_wrist_elbow_ankle(self) -> None:
        res = get_injury_protocols()
        parts = {p.body_part for p in res.protocols}
        for required in ("shoulder", "lower_back", "knee", "wrist", "elbow", "ankle"):
            self.assertIn(required, parts)
        self.assertIn("not a medical diagnosis", res.disclaimer.lower())

    def test_filter_workout_locks_at_pain_5_plus_and_flags_red_flag_at_8(self) -> None:
        res = filter_workout(
            FilterWorkoutRequest(
                active_injuries=[
                    ActiveInjuryInput(
                        body_part="shoulder",
                        injury_label="Shoulder Impingement",
                        pain_level=8,
                        status="active",
                    )
                ],
                days=[
                    WorkoutDayInput(
                        day_number=1,
                        day_name="Push",
                        exercises=[
                            WorkoutExerciseInput(exercise_name="Barbell Overhead Press"),
                            WorkoutExerciseInput(exercise_name="Goblet Squat"),
                        ],
                    )
                ],
            )
        )
        self.assertTrue(res.red_flag_triggered)
        self.assertEqual(res.locked_count, 1)
        self.assertTrue(res.results[0].locked)
        self.assertEqual(res.results[0].risk_level, "locked")
        self.assertIsNotNone(res.results[0].safe_alternative)
        self.assertEqual(res.results[1].risk_level, "safe")

    def test_filter_workout_gives_caution_below_pain_5(self) -> None:
        res = filter_workout(
            FilterWorkoutRequest(
                active_injuries=[
                    ActiveInjuryInput(
                        body_part="lower_back",
                        injury_label="Lower Back Strain",
                        pain_level=3,
                        status="recovering",
                    )
                ],
                days=[
                    WorkoutDayInput(
                        day_number=1,
                        day_name="Pull",
                        exercises=[
                            WorkoutExerciseInput(exercise_name="Conventional Deadlift"),
                        ],
                    )
                ],
            )
        )
        self.assertFalse(res.red_flag_triggered)
        self.assertEqual(res.locked_count, 0)
        self.assertEqual(res.caution_count, 1)
        self.assertEqual(res.results[0].risk_level, "caution")

    def test_workout_generator_auto_swaps_locked_exercises(self) -> None:
        unsafe_plan = {
            "plan_name": "Upper Lower",
            "split_summary": "4 day split",
            "days": [
                {
                    "day_number": 1,
                    "day_name": "Upper A",
                    "focus": "Press & Pull",
                    "exercises": [
                        {
                            "exercise_name": "Barbell Overhead Press",
                            "target_sets": 3,
                            "rep_range_min": 8,
                            "rep_range_max": 10,
                            "rest_seconds": 90,
                            "swap_alternative": "Landmine Press",
                            "notes": "Press overhead",
                        },
                        {
                            "exercise_name": "Chest-Supported Row",
                            "target_sets": 3,
                            "rep_range_min": 8,
                            "rep_range_max": 12,
                            "rest_seconds": 90,
                            "swap_alternative": "Cable Row",
                            "notes": "Pull cleanly",
                        },
                    ],
                }
            ],
        }
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=json.dumps(unsafe_plan)
        )

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key", "GEMINI_FAST_MODEL": "gemini-3.5-flash-lite"}),
            patch("app.services.gemini_client.genai.Client", return_value=mock_client),
        ):
            res = asyncio.run(
                generate_workout(
                    WorkoutGenerateRequest(
                        environment="gym",
                        level="intermediate",
                        days_per_week=1,
                        fitness_goal="lose_fat",
                        active_injuries=[
                            ActiveInjuryInput(
                                body_part="shoulder",
                                injury_label="Shoulder Impingement",
                                pain_level=6,
                                status="active",
                            )
                        ],
                    )
                )
            )

        first_ex = res.days[0].exercises[0]
        self.assertNotIn("Overhead Press", first_ex.exercise_name)
        self.assertIn("Auto-swapped for safety", first_ex.notes)


if __name__ == "__main__":
    unittest.main()
