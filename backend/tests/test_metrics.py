import unittest

from app.main import calculate_metrics, health_check
from app.metrics import MetricsCalculateRequest


class MetricsTests(unittest.TestCase):
    def test_health_check(self) -> None:
        self.assertEqual(health_check(), {"status": "ok"})

    def test_male_moderate_mifflin_st_jeor(self) -> None:
        # BMR = 10*80 + 6.25*180 - 5*25 + 5 = 800 + 1125 - 125 + 5 = 1805
        # TDEE = round(1805 * 1.55) = round(2797.75) = 2798
        res = calculate_metrics(
            MetricsCalculateRequest(
                weight_kg=80.0,
                height_cm=180.0,
                age=25,
                gender="male",
                activity_level="moderate",
            )
        )
        self.assertEqual(res.bmr, 1805)
        self.assertEqual(res.tdee, 2798)
        self.assertEqual(res.cut_calories, 2298)
        self.assertEqual(res.lean_bulk_calories, 3048)

    def test_female_sedentary_mifflin_st_jeor(self) -> None:
        # BMR = 10*60 + 6.25*165 - 5*30 - 161 = 600 + 1031.25 - 150 - 161 = 1320.25 -> 1320
        # TDEE = round(1320.25 * 1.2) = round(1584.3) = 1584
        res = calculate_metrics(
            MetricsCalculateRequest(
                weight_kg=60.0,
                height_cm=165.0,
                age=30,
                gender="female",
                activity_level="sedentary",
            )
        )
        self.assertEqual(res.bmr, 1320)
        self.assertEqual(res.tdee, 1584)
        self.assertEqual(res.cut_calories, 1084)
        self.assertEqual(res.lean_bulk_calories, 1834)


if __name__ == "__main__":
    unittest.main()
