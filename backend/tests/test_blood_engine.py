import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.blood_engine import (
    analyze_blood_report_file,
    build_doctor_prep_questions,
    build_food_suggestions,
    classify_marker_status,
    compute_blood_trends,
)


class BloodEngineTests(unittest.TestCase):
    def test_classify_marker_uses_lab_range_and_fallback_when_missing(self) -> None:
        status, r_min, r_max, src = classify_marker_status(
            marker_key="vitamin_d",
            value=18.5,
            ref_min=30.0,
            ref_max=100.0,
        )
        self.assertEqual(status, "low")
        self.assertEqual(src, "lab_printed")
        self.assertEqual((r_min, r_max), (30.0, 100.0))

        status_fb, fb_min, fb_max, src_fb = classify_marker_status(
            marker_key="hba1c",
            value=6.1,
            ref_min=None,
            ref_max=None,
        )
        self.assertEqual(status_fb, "high")
        self.assertEqual(src_fb, "general_reference")
        self.assertEqual((fb_min, fb_max), (4.0, 5.6))

    def test_analyze_blood_report_pdf_extracts_and_suggests_veg_foods(self) -> None:
        extracted = {
            "report_date": "2026-12-20",
            "lab_name": "Metropolis Diagnostics",
            "markers": [
                {
                    "marker_key": "vitamin_b12",
                    "display_name": "Vitamin B12",
                    "value": 165.0,
                    "unit": "pg/mL",
                    "ref_min": 211.0,
                    "ref_max": 911.0,
                },
                {
                    "marker_key": "hemoglobin",
                    "display_name": "Hemoglobin",
                    "value": 14.2,
                    "unit": "g/dL",
                    "ref_min": 13.0,
                    "ref_max": 17.0,
                },
            ],
        }
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=json.dumps(extracted)
        )

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch("app.services.gemini_client.genai.Client", return_value=mock_client),
        ):
            res = analyze_blood_report_file(
                file_bytes=b"%PDF-1.4 fake pdf content",
                mime_type="application/pdf",
                diet_pref="veg",
            )

        self.assertEqual(res.lab_name, "Metropolis Diagnostics")
        self.assertEqual(len(res.markers), 2)
        self.assertEqual(res.markers[0].status, "low")
        self.assertEqual(res.markers[1].status, "normal")
        self.assertEqual(len(res.food_suggestions), 1)
        self.assertTrue(any("Curd" in f for f in res.food_suggestions[0].indian_foods))
        self.assertGreaterEqual(len(res.doctor_prep_questions), 2)
        self.assertIn("not a medical diagnosis", res.disclaimer.lower())

    def test_compute_blood_trends_calculates_delta_across_reports(self) -> None:
        rows = [
            {
                "report_id": "r1",
                "marker_key": "vitamin_d",
                "display_name": "Vitamin D",
                "value": 16.0,
                "unit": "ng/mL",
                "ref_min": 30.0,
                "ref_max": 100.0,
                "status": "low",
                "recorded_at": "2026-10-01T10:00:00Z",
            },
            {
                "report_id": "r2",
                "marker_key": "vitamin_d",
                "display_name": "Vitamin D",
                "value": 28.5,
                "unit": "ng/mL",
                "ref_min": 30.0,
                "ref_max": 100.0,
                "status": "low",
                "recorded_at": "2026-12-20T10:00:00Z",
            },
        ]
        trends = compute_blood_trends(rows)
        self.assertEqual(len(trends.series), 1)
        self.assertEqual(trends.series[0].latest_value, 28.5)
        self.assertEqual(trends.series[0].delta_from_previous, 12.5)
        self.assertEqual(len(trends.series[0].points), 2)


if __name__ == "__main__":
    unittest.main()
