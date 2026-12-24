import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.vision_coach import (
    PhotoInput,
    RealityAnalyzeWeekRequest,
    WeeklyVisionReport,
    _normalize_bf_range,
    analyze_week_with_gemini,
)


class VisionCoachTests(unittest.TestCase):
    def test_normalize_bf_range_enforces_2_to_4_pct_spread(self) -> None:
        tight = WeeklyVisionReport(
            bf_min_pct=17.2,
            bf_max_pct=17.2,
            bf_confidence="medium",
            bf_visual_cues=["Upper abs faintly visible", "Moderate waist taper"],
            photo_consistency_status="baseline",
            photo_consistency_notes="First week baseline photos.",
            honest_feedback="Baseline recorded cleanly.",
            next_week_actions=["Log weight 3+ times", "Keep lighting identical"],
        )
        normalized = _normalize_bf_range(tight)
        self.assertGreaterEqual(normalized.bf_max_pct - normalized.bf_min_pct, 2.0)
        self.assertLessEqual(normalized.bf_max_pct - normalized.bf_min_pct, 4.0)

        wide = tight.model_copy(update={"bf_min_pct": 12.0, "bf_max_pct": 22.0})
        normalized_wide = _normalize_bf_range(wide)
        self.assertLessEqual(normalized_wide.bf_max_pct - normalized_wide.bf_min_pct, 4.0)

    def test_analyze_week_uses_interactions_api_and_fallback(self) -> None:
        sample_json = json.dumps(
            {
                "bf_min_pct": 16.0,
                "bf_max_pct": 19.0,
                "bf_confidence": "medium",
                "bf_visual_cues": [
                    "Soft midsection with visible upper rib framing",
                    "Minimal shoulder-to-arm separation",
                ],
                "photo_consistency_status": "consistent",
                "photo_consistency_notes": "Baseline week.",
                "honest_feedback": (
                    "Your weight is right on the -0.45 kg/wk line, but visual change in week 1 is minimal. "
                    "Keep logging consistently and avoid jumping calories too early."
                ),
                "next_week_actions": [
                    "Log morning weight at least 4 times",
                    "Record waist measurement on check-in day",
                ],
            }
        )

        mock_client = MagicMock()
        mock_client.interactions.create.side_effect = [
            RuntimeError("primary model unavailable"),
            SimpleNamespace(output_text=sample_json),
        ]

        payload = RealityAnalyzeWeekRequest(
            week_number=1,
            fitness_goal="lose_fat",
            gender="male",
            age=26,
            height_cm=178.0,
            actual_weight_kg=78.0,
            expected_weight_kg=78.0,
            weight_delta_kg=0.0,
            variance_kg=0.0,
            reality_score=75,
            data_reliability="high",
            fluctuation_flag="on_track",
            fluctuation_explanation="On track.",
            current_photos=[
                PhotoInput(pose="front", week_number=1, image_base64="ZmFrZQ=="),
            ],
            previous_photos=[],
        )

        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "test-key",
                    "GEMINI_VISION_MODEL": "gemini-helium",
                    "GEMINI_VISION_FALLBACK_MODEL": "gemini-3.5-flash-lite",
                },
            ),
            patch("app.services.vision_coach.genai.Client", return_value=mock_client),
        ):
            res = analyze_week_with_gemini(payload, access_token=None)

        self.assertEqual(res.model_used, "gemini-3.5-flash-lite")
        self.assertEqual(res.bf_min_pct, 16.0)
        self.assertEqual(res.bf_max_pct, 19.0)
        # No previous photos => normalized to baseline
        self.assertEqual(res.photo_consistency_status, "baseline")
        self.assertEqual(mock_client.interactions.create.call_count, 2)


if __name__ == "__main__":
    unittest.main()
