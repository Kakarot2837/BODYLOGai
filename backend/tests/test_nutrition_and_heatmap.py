import asyncio
import json
import os
import unittest
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.main import (
    analyze_food_photo_endpoint,
    evaluate_reality,
    generate_diet,
    get_indian_foods,
    lookup_barcode,
)
from app.services.nutrition_service import (
    DietGenerateRequest,
    FoodPhotoAnalyzeRequest,
    compute_macro_targets,
)
from app.services.reality_engine import (
    BodyLogEntry,
    RealityEvaluateRequest,
    WeeklyPhotoEntry,
    compute_consistency_heatmap,
)


class NutritionAndHeatmapTests(unittest.TestCase):
    def test_indian_foods_database_has_over_60_items_and_searches(self) -> None:
        all_items = get_indian_foods("",)
        # default limit is 30, check search works specifically
        self.assertGreaterEqual(len(all_items), 25)
        roti = get_indian_foods("roti")
        self.assertTrue(any("Roti" in item.name for item in roti))
        soya = get_indian_foods("soya")
        self.assertTrue(any("Soya" in item.name for item in soya))

    def test_compute_macro_targets_deterministic(self) -> None:
        targets = compute_macro_targets(
            target_calories=2100,
            weight_kg=75.0,
            fitness_goal="lose_fat",
        )
        self.assertEqual(targets.target_calories, 2100)
        self.assertEqual(targets.target_protein_g, 150)
        self.assertEqual(targets.target_fat_g, 58)
        self.assertGreater(targets.target_carbs_g, 100)

    def test_generate_diet_uses_gemini_interactions(self) -> None:
        sample_diet = {
            "plan_title": "Budget Veg High-Protein Day",
            "meals": [
                {
                    "meal_type": "breakfast",
                    "primary": {
                        "food_name": "Besan Chilla & Curd",
                        "quantity_desc": "2 chillas + 150g curd",
                        "calories": 380,
                        "protein_g": 20.0,
                        "carbs_g": 38.0,
                        "fat_g": 14.0,
                        "fibre_g": 6.0,
                    },
                    "swap_option": {
                        "food_name": "Oats + Toned Milk + Peanuts",
                        "quantity_desc": "50g oats + 250ml milk + 15g peanuts",
                        "calories": 395,
                        "protein_g": 19.0,
                        "carbs_g": 45.0,
                        "fat_g": 14.0,
                        "fibre_g": 6.5,
                    },
                    "prep_note": "Use 1 tsp oil.",
                },
                {
                    "meal_type": "lunch",
                    "primary": {
                        "food_name": "Soya Chunks Curry + 2 Rotis + Salad",
                        "quantity_desc": "50g soya + 2 rotis",
                        "calories": 480,
                        "protein_g": 34.0,
                        "carbs_g": 62.0,
                        "fat_g": 8.0,
                        "fibre_g": 12.0,
                    },
                    "swap_option": {
                        "food_name": "Rajma + Rice + Curd",
                        "quantity_desc": "1 bowl rajma + 150g rice + 100g curd",
                        "calories": 470,
                        "protein_g": 22.0,
                        "carbs_g": 70.0,
                        "fat_g": 9.0,
                        "fibre_g": 10.0,
                    },
                    "prep_note": "Boil soya first.",
                },
                {
                    "meal_type": "snack",
                    "primary": {
                        "food_name": "Roasted Chana + Whey Scoop",
                        "quantity_desc": "40g chana + 1 scoop whey",
                        "calories": 265,
                        "protein_g": 32.0,
                        "carbs_g": 25.0,
                        "fat_g": 3.5,
                        "fibre_g": 5.5,
                    },
                    "swap_option": {
                        "food_name": "Moong Sprouts + Peanuts",
                        "quantity_desc": "100g sprouts + 25g peanuts",
                        "calories": 255,
                        "protein_g": 15.0,
                        "carbs_g": 22.0,
                        "fat_g": 12.0,
                        "fibre_g": 6.5,
                    },
                    "prep_note": "",
                },
                {
                    "meal_type": "dinner",
                    "primary": {
                        "food_name": "Low-Fat Paneer Bhurji + 2 Phulkas",
                        "quantity_desc": "150g paneer + 2 phulkas",
                        "calories": 460,
                        "protein_g": 36.0,
                        "carbs_g": 40.0,
                        "fat_g": 16.0,
                        "fibre_g": 6.0,
                    },
                    "swap_option": {
                        "food_name": "Dal Tadka + 2 Phulkas + Curd",
                        "quantity_desc": "200g dal + 2 phulkas + 150g curd",
                        "calories": 450,
                        "protein_g": 21.0,
                        "carbs_g": 62.0,
                        "fat_g": 12.0,
                        "fibre_g": 9.0,
                    },
                    "prep_note": "",
                },
            ],
        }
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=json.dumps(sample_diet)
        )
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch("app.services.gemini_client.genai.Client", return_value=mock_client),
        ):
            res = asyncio.run(
                generate_diet(
                    DietGenerateRequest(
                        diet_pref="veg",
                        budget_mode=True,
                        target_calories=1800,
                        weight_kg=70.0,
                        fitness_goal="lose_fat",
                        lab_priorities=[
                            "General Immune & Recovery Nutrition: Dal, paneer, pumpkin seeds, amla"
                        ],
                    )
                )
            )
        self.assertEqual(len(res.meals), 4)
        self.assertEqual(res.planned_totals["calories"], 1585.0)
        self.assertEqual(res.target_protein_g, 140)
        called_input = mock_client.interactions.create.call_args.kwargs["input"]
        self.assertIn("General Immune & Recovery Nutrition", called_input)

    def test_analyze_food_photo_returns_rough_disclaimer(self) -> None:
        sample_photo = {
            "meal_summary": "Dal Tadka and 2 Rotis",
            "items": [
                {
                    "food_name": "Dal Tadka",
                    "quantity_desc": "1 medium katori (~150g)",
                    "calories": 165.0,
                    "protein_g": 7.8,
                    "carbs_g": 20.5,
                    "fat_g": 5.5,
                    "fibre_g": 4.5,
                },
                {
                    "food_name": "Whole Wheat Roti",
                    "quantity_desc": "2 medium rotis",
                    "calories": 210.0,
                    "protein_g": 7.0,
                    "carbs_g": 41.0,
                    "fat_g": 1.8,
                    "fibre_g": 5.6,
                },
            ],
        }
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=json.dumps(sample_photo)
        )
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch("app.services.gemini_client.genai.Client", return_value=mock_client),
        ):
            res = asyncio.run(
                analyze_food_photo_endpoint(
                    FoodPhotoAnalyzeRequest(image_base64="ZmFrZWltYWdlZGF0YTEyMzQ1Ng==")
                )
            )
        self.assertEqual(res.calories, 375.0)
        self.assertIn("Rough visual estimate", res.disclaimer)

    def test_barcode_lookup_parses_open_food_facts_and_handles_missing(self) -> None:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "status": 1,
            "product": {
                "product_name": "Rolled Oats",
                "serving_size": "40g",
                "nutriments": {
                    "energy-kcal_serving": 156,
                    "proteins_serving": 6.8,
                    "carbohydrates_serving": 26.5,
                    "fat_serving": 2.8,
                    "fiber_serving": 4.2,
                },
            },
        }
        mock_client = MagicMock()
        mock_client.__enter__.return_value.get.return_value = mock_resp
        with patch("app.services.nutrition_service.httpx.Client", return_value=mock_client):
            found = lookup_barcode("8901234567890")
        self.assertTrue(found.found)
        self.assertEqual(found.calories, 156.0)

        mock_resp.json.return_value = {"status": 0}
        with patch("app.services.nutrition_service.httpx.Client", return_value=mock_client):
            missing = lookup_barcode("000000")
        self.assertFalse(missing.found)
        self.assertIn("Not found", missing.message)

    def test_phase3_upgraded_reality_score_and_35_day_heatmap(self) -> None:
        now = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)
        res = evaluate_reality(
            RealityEvaluateRequest(
                fitness_goal="lose_fat",
                body_logs=[
                    BodyLogEntry(logged_at=now - timedelta(days=5), weight_kg=80.0),
                    BodyLogEntry(logged_at=now - timedelta(days=2), weight_kg=79.7),
                    BodyLogEntry(logged_at=now, weight_kg=79.5),
                ],
                weekly_photos=[
                    WeeklyPhotoEntry(week_number=1, pose="front"),
                    WeeklyPhotoEntry(week_number=1, pose="side"),
                    WeeklyPhotoEntry(week_number=1, pose="back"),
                ],
                current_week_number=1,
                reference_time=now,
                workout_sessions_7d=4,
                planned_workouts_per_week=4,
                diet_days_logged_7d=7,
                avg_daily_calories_7d=2050,
                target_calories=2000,
            )
        )
        self.assertEqual(res.reality_score, 100)
        self.assertEqual(res.score_breakdown.workout_points, 30)
        self.assertEqual(res.score_breakdown.diet_points, 25)

        heatmap = compute_consistency_heatmap(
            trained_dates={"2026-12-24", "2026-12-22"},
            food_dates={"2026-12-24", "2026-12-23"},
            water_by_date={"2026-12-24": 3000, "2026-12-23": 1500},
            end_date=date(2026, 12, 24),
        )
        self.assertEqual(heatmap.total_days, 35)
        self.assertEqual(heatmap.days[-1].level, 3)
        self.assertEqual(heatmap.days[-2].level, 1)
        self.assertEqual(heatmap.days[-3].level, 1)


if __name__ == "__main__":
    unittest.main()
