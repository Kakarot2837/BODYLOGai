import unittest

from app.services.simulator_engine import (
    SimulatorProjectRequest,
    project_cut_bulk_reality,
)


class SimulatorEngineTests(unittest.TestCase):
    def test_cut_to_target_weight_70pct_adherence_triggers_reality_gap(self) -> None:
        res = project_cut_bulk_reality(
            SimulatorProjectRequest(
                current_weight_kg=80.0,
                tdee_kcal=2500,
                gender="male",
                target_weight_kg=74.5,
                daily_calorie_delta=-500,
                adherence_pct=70,
                start_date="2026-12-24",
            )
        )
        self.assertEqual(res.target_daily_calories, 2000)
        self.assertAlmostEqual(res.locked_weekly_rate_kg, -0.45, places=2)
        self.assertIsNotNone(res.locked_weeks_to_goal)
        self.assertIsNotNone(res.reality_weeks_to_goal)
        assert res.locked_weeks_to_goal is not None
        assert res.reality_weeks_to_goal is not None
        self.assertGreater(res.reality_weeks_to_goal, res.locked_weeks_to_goal)
        self.assertIsNone(res.crash_diet_warning)
        self.assertIsNotNone(res.reality_gap_callout)
        self.assertIn("70% adherence", res.reality_gap_callout or "")
        self.assertEqual(res.points[0].locked_weight_kg, 80.0)
        self.assertEqual(res.points[-1].locked_weight_kg, 74.5)

    def test_target_bf_pct_calculates_implied_weight_and_crash_diet_warning(self) -> None:
        res = project_cut_bulk_reality(
            SimulatorProjectRequest(
                current_weight_kg=75.0,
                tdee_kcal=2300,
                gender="male",
                current_bf_pct=20.0,
                target_bf_pct=14.0,
                daily_calorie_delta=-1000,
                adherence_pct=90,
                start_date="2026-12-24",
            )
        )
        # Lean mass = 75 * 0.8 = 60 -> 60 / 0.86 = 69.8 kg
        self.assertAlmostEqual(res.implied_target_weight_kg, 69.8, places=1)
        self.assertFalse(res.bf_baseline_assumed)
        self.assertIsNotNone(res.crash_diet_warning)
        self.assertIn("Muscle Loss / Crash Diet Risk", res.crash_diet_warning or "")
        self.assertIsNone(res.reality_gap_callout)

    def test_lean_bulk_and_direction_mismatch(self) -> None:
        bulk = project_cut_bulk_reality(
            SimulatorProjectRequest(
                current_weight_kg=70.0,
                tdee_kcal=2400,
                gender="female",
                target_weight_kg=73.0,
                daily_calorie_delta=250,
                adherence_pct=100,
                start_date="2026-12-24",
            )
        )
        self.assertAlmostEqual(bulk.locked_weekly_rate_kg, 0.23, places=2)
        self.assertEqual(bulk.locked_weeks_to_goal, bulk.reality_weeks_to_goal)
        self.assertIsNone(bulk.direction_warning)

        mismatch = project_cut_bulk_reality(
            SimulatorProjectRequest(
                current_weight_kg=80.0,
                tdee_kcal=2500,
                gender="male",
                target_weight_kg=75.0,
                daily_calorie_delta=250,
                adherence_pct=90,
            )
        )
        self.assertIsNotNone(mismatch.direction_warning)
        self.assertIsNone(mismatch.locked_weeks_to_goal)


if __name__ == "__main__":
    unittest.main()
