import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.blood_engine import (
    ClassifiedBloodMarker,
    analyze_blood_report_file,
    build_nutrition_recommendations,
    classify_marker_status,
    compute_blood_trends,
    normalize_marker_key,
    parse_reference_range_text,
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

    def test_range_text_parser_and_printed_flags(self) -> None:
        self.assertEqual(parse_reference_range_text("< 2"), (None, 2.0))
        self.assertEqual(parse_reference_range_text("13 - 17"), (13.0, 17.0))
        self.assertEqual(parse_reference_range_text("> 40"), (40.0, None))

        status_lt, lt_min, lt_max, _ = classify_marker_status(
            marker_key="monocytes",
            value=11.0,
            ref_min=None,
            ref_max=None,
            ref_range_text="2 - 10",
            printed_flag="H",
        )
        self.assertEqual(status_lt, "high")
        self.assertEqual((lt_min, lt_max), (2.0, 10.0))

        status_flag, _, _, flag_src = classify_marker_status(
            marker_key="mchc",
            value=31.2,
            ref_min=None,
            ref_max=None,
            printed_flag="L",
        )
        self.assertEqual(status_flag, "low")
        self.assertEqual(flag_src, "lab_printed")

    def test_analyze_blood_report_extracts_cbc_and_sorts_abnormal_first(self) -> None:
        self.assertEqual(normalize_marker_key("Hb", "Haemoglobin"), "hemoglobin")
        self.assertEqual(normalize_marker_key("Platelet Count", "Platelet Count"), "platelet_count")

        extracted = {
            "report_date": "2026-12-20",
            "lab_name": "Metropolis Diagnostics",
            "markers": [
                {
                    "marker_key": "hemoglobin",
                    "display_name": "Hemoglobin",
                    "value": 14.2,
                    "unit": "g/dL",
                    "ref_min": 13.0,
                    "ref_max": 17.0,
                },
                {
                    "marker_key": "monocytes",
                    "display_name": "Monocytes",
                    "value": 2.8,
                    "unit": "%",
                    "ref_range_text": "< 2",
                    "printed_flag": "H",
                },
                {
                    "marker_key": "vitamin_b12",
                    "display_name": "Vitamin B12",
                    "value": 165.0,
                    "unit": "pg/mL",
                    "ref_min": 211.0,
                    "ref_max": 911.0,
                    "printed_flag": "L",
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
        self.assertEqual(len(res.markers), 3)
        # Abnormal markers sorted first, normal hemoglobin sorted last
        self.assertEqual(res.markers[0].marker_key, "monocytes")
        self.assertEqual(res.markers[0].status, "high")
        self.assertEqual(res.markers[1].marker_key, "vitamin_b12")
        self.assertEqual(res.markers[1].status, "low")
        self.assertEqual(res.markers[2].marker_key, "hemoglobin")
        self.assertEqual(res.markers[2].status, "normal")
        # Doctor prep questions mention monocytes
        self.assertTrue(any("Monocytes" in q for q in res.doctor_prep_questions))
        self.assertEqual(len(res.food_suggestions), 1)
        self.assertTrue(any("Curd" in f for f in res.food_suggestions[0].indian_foods))
        self.assertIn("not a medical diagnosis", res.disclaimer.lower())

    def test_compute_blood_trends_supports_arbitrary_markers(self) -> None:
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
            {
                "report_id": "r2",
                "marker_key": "platelet_count",
                "display_name": "Platelet Count",
                "value": 240.0,
                "unit": "10^3/uL",
                "ref_min": 150.0,
                "ref_max": 410.0,
                "status": "normal",
                "recorded_at": "2026-12-20T10:00:00Z",
            },
        ]
        trends = compute_blood_trends(rows)
        self.assertEqual(len(trends.series), 2)
        self.assertEqual(trends.series[0].marker_key, "vitamin_d")
        self.assertEqual(trends.series[0].delta_from_previous, 12.5)
        self.assertEqual(trends.series[1].marker_key, "platelet_count")

    def test_cbc_immune_rbc_indices_and_all_normal_recommendations(self) -> None:
        cbc_markers = [
            ClassifiedBloodMarker(
                marker_key="lymphocytes",
                display_name="LYMPHOCYTE",
                value=15.0,
                unit="%",
                ref_min=20.0,
                ref_max=40.0,
                reference_source="lab_printed",
                status="low",
            ),
            ClassifiedBloodMarker(
                marker_key="monocytes",
                display_name="MONOCYTES",
                value=1.2,
                unit="%",
                ref_min=2.0,
                ref_max=10.0,
                reference_source="lab_printed",
                status="low",
            ),
            ClassifiedBloodMarker(
                marker_key="mchc",
                display_name="MCHC",
                value=36.5,
                unit="g/dL",
                ref_min=32.0,
                ref_max=35.5,
                reference_source="lab_printed",
                status="high",
            ),
        ]
        recs_veg = build_nutrition_recommendations(cbc_markers, diet_pref="veg")
        self.assertEqual(len(recs_veg), 2)
        titles = [r.title for r in recs_veg]
        self.assertIn("Supportive only — review RBC indices with a doctor", titles)
        self.assertIn("General Immune & Recovery Nutrition", titles)
        immune_card = next(r for r in recs_veg if r.title == "General Immune & Recovery Nutrition")
        self.assertEqual(immune_card.category, "supportive_recovery")
        self.assertIn("LYMPHOCYTE (Low)", immune_card.triggered_by)
        self.assertIn("MONOCYTES (Low)", immune_card.triggered_by)
        self.assertFalse(any("egg" in f.lower() or "chicken" in f.lower() for f in immune_card.indian_foods))

        # All-normal fallback still returns Maintenance Blood Health Nutrition
        normal_only = [
            ClassifiedBloodMarker(
                marker_key="hemoglobin",
                display_name="Hemoglobin",
                value=14.5,
                unit="g/dL",
                ref_min=13.0,
                ref_max=17.0,
                reference_source="lab_printed",
                status="normal",
            )
        ]
        maint = build_nutrition_recommendations(normal_only, diet_pref="non_veg")
        self.assertEqual(len(maint), 1)
        self.assertEqual(maint[0].category, "maintenance")
        self.assertEqual(maint[0].title, "Maintenance Blood Health Nutrition")


if __name__ == "__main__":
    unittest.main()