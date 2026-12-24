import base64
import json
import logging
import os
import time
from typing import Any, Literal
from urllib.parse import urlparse

import httpx
from google import genai
from pydantic import BaseModel, Field, ValidationError

from app.services.reality_engine import DataReliability, FitnessGoal, PhotoPose

logger = logging.getLogger("bodylog.vision")

DEFAULT_VISION_MODEL = "gemini-helium"
DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite"

SYSTEM_INSTRUCTION = (
    "You are BODYLOG AI's reality-based physique analyst and blunt, objective coach. "
    "Never flatter, never lie, and never invent visual progress that the photos and "
    "deterministic scale data do not support. Body fat percentage from photos is always "
    "uncertain: always return a realistic 2 to 4 percentage-point range (bf_max_pct - "
    "bf_min_pct between 2.0 and 4.0), never a single exact percentage. "
    "Compare current week photos against previous week photos (if provided) for lighting "
    "direction/harshness, camera distance, posture/flexing, and obvious post-workout pump; "
    "if conditions differ sharply, set photo_consistency_status to 'warning' and explain "
    "specifically what changed. If no previous week photos are provided, set "
    "photo_consistency_status to 'baseline' unless the current photos are too dark/cropped "
    "to evaluate. Write 3-4 direct, zero-BS sentences for honest_feedback grounded strictly "
    "in the deterministic scale numbers and visible cues, followed by 2-3 concrete, "
    "measurable actions for next week."
)


class PhotoInput(BaseModel):
    pose: PhotoPose
    week_number: int = Field(..., ge=1)
    signed_url: str | None = None
    image_base64: str | None = None


class RealityAnalyzeWeekRequest(BaseModel):
    week_number: int = Field(..., ge=1)
    fitness_goal: FitnessGoal
    gender: Literal["male", "female"]
    age: int = Field(..., gt=0, lt=130)
    height_cm: float = Field(..., gt=0, le=300)
    actual_weight_kg: float = Field(..., gt=0, le=500)
    expected_weight_kg: float = Field(..., gt=0, le=500)
    weight_delta_kg: float
    variance_kg: float
    reality_score: int = Field(..., ge=0, le=100)
    data_reliability: DataReliability
    fluctuation_flag: str
    fluctuation_explanation: str
    current_photos: list[PhotoInput] = Field(..., min_length=1, max_length=3)
    previous_photos: list[PhotoInput] = Field(default_factory=list, max_length=3)


class WeeklyVisionReport(BaseModel):
    bf_min_pct: float
    bf_max_pct: float
    bf_confidence: Literal["low", "medium", "high"]
    bf_visual_cues: list[str]
    photo_consistency_status: Literal["baseline", "consistent", "warning"]
    photo_consistency_notes: str
    honest_feedback: str
    next_week_actions: list[str]


class RealityAnalyzeWeekResponse(WeeklyVisionReport):
    week_number: int
    model_used: str
    saved_to_db: bool


def _normalize_bf_range(report: WeeklyVisionReport) -> WeeklyVisionReport:
    """Guarantee a realistic 2.0-4.0 percentage-point BF% range."""
    low = round(min(report.bf_min_pct, report.bf_max_pct), 1)
    high = round(max(report.bf_min_pct, report.bf_max_pct), 1)
    spread = round(high - low, 1)

    if spread < 2.0:
        high = round(min(65.0, low + 3.0), 1)
        if high - low < 2.0:
            low = round(max(3.0, high - 2.0), 1)
    elif spread > 4.0:
        mid = (low + high) / 2.0
        low = round(max(3.0, mid - 2.0), 1)
        high = round(min(65.0, low + 4.0), 1)

    return report.model_copy(update={"bf_min_pct": low, "bf_max_pct": high})


def _validate_photo_url(signed_url: str) -> None:
    parsed = urlparse(signed_url)
    if parsed.scheme != "https":
        raise ValueError("Photo signed_url must use https.")
    configured_supabase = os.getenv("SUPABASE_URL", "").strip()
    if configured_supabase:
        allowed_host = urlparse(configured_supabase).netloc
        if allowed_host and parsed.netloc != allowed_host:
            raise ValueError("Photo signed_url host does not match configured SUPABASE_URL.")


def _resolve_photo_base64(photo: PhotoInput, http_client: httpx.Client) -> str:
    if photo.image_base64:
        return photo.image_base64.strip()
    if not photo.signed_url:
        raise ValueError(f"Photo ({photo.pose}) must include signed_url or image_base64.")

    _validate_photo_url(photo.signed_url)
    response = http_client.get(photo.signed_url)
    response.raise_for_status()
    if not response.content:
        raise ValueError(f"Downloaded photo ({photo.pose}) is empty.")
    return base64.b64encode(response.content).decode("ascii")


def _extract_interaction_text(interaction: Any) -> str:
    output_text = getattr(interaction, "output_text", None)
    if isinstance(output_text, str) and output_text.strip():
        return output_text.strip()

    steps = getattr(interaction, "steps", None) or []
    for step in reversed(steps):
        if getattr(step, "type", None) == "model_output":
            for part in getattr(step, "content", None) or []:
                text = getattr(part, "text", None)
                if isinstance(text, str) and text.strip():
                    return text.strip()

    raise ValueError("Gemini interaction completed without text output.")


def _build_prompt_text(payload: RealityAnalyzeWeekRequest) -> str:
    prev_summary = (
        f"{len(payload.previous_photos)} photo(s) from Week {payload.previous_photos[0].week_number}"
        if payload.previous_photos
        else "None (this is the baseline check-in week)"
    )
    return (
        f"Evaluate Week {payload.week_number} physique check-in.\n"
        f"Profile: {payload.age}yo {payload.gender}, height {payload.height_cm:.1f} cm, "
        f"goal={payload.fitness_goal}.\n"
        f"Deterministic metrics (do NOT recalculate or alter these numbers):\n"
        f"- Actual weight: {payload.actual_weight_kg:.2f} kg\n"
        f"- Expected weight: {payload.expected_weight_kg:.2f} kg\n"
        f"- Weight change vs baseline: {payload.weight_delta_kg:+.2f} kg\n"
        f"- Variance vs expected: {payload.variance_kg:+.2f} kg\n"
        f"- Consistency Reality Score: {payload.reality_score}/100 ({payload.data_reliability} reliability)\n"
        f"- Fluctuation flag: {payload.fluctuation_flag} — {payload.fluctuation_explanation}\n"
        f"Current week photos attached: {[p.pose for p in payload.current_photos]}.\n"
        f"Previous week comparison photos attached: {prev_summary}.\n"
        "Return strict JSON matching the provided schema."
    )


def _persist_report_to_supabase(
    payload: RealityAnalyzeWeekRequest,
    vision: WeeklyVisionReport,
    access_token: str | None,
) -> bool:
    if not access_token:
        return False

    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not supabase_url or not supabase_anon_key:
        return False

    auth_headers = {
        "apikey": supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
    }

    with httpx.Client(timeout=15.0) as client:
        user_resp = client.get(f"{supabase_url}/auth/v1/user", headers=auth_headers)
        if user_resp.status_code != 200:
            return False
        user_id = user_resp.json().get("id")
        if not user_id:
            return False

        row = {
            "user_id": user_id,
            "week_number": payload.week_number,
            "actual_weight_kg": round(payload.actual_weight_kg, 2),
            "expected_weight_kg": round(payload.expected_weight_kg, 2),
            "weight_delta_kg": round(payload.weight_delta_kg, 2),
            "variance_kg": round(payload.variance_kg, 2),
            "reality_score": payload.reality_score,
            "data_reliability": payload.data_reliability,
            "fluctuation_flag": payload.fluctuation_flag,
            "fluctuation_explanation": payload.fluctuation_explanation,
            "bf_min_pct": vision.bf_min_pct,
            "bf_max_pct": vision.bf_max_pct,
            "bf_confidence": vision.bf_confidence,
            "photo_consistency_status": vision.photo_consistency_status,
            "photo_consistency_notes": vision.photo_consistency_notes,
            "honest_feedback": vision.honest_feedback,
            "action_items": {
                "next_week_actions": vision.next_week_actions,
                "bf_visual_cues": vision.bf_visual_cues,
            },
        }

        upsert_resp = client.post(
            f"{supabase_url}/rest/v1/weekly_reality_reports?on_conflict=user_id,week_number",
            headers={
                **auth_headers,
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
            json=row,
        )
        return upsert_resp.status_code in (200, 201, 204)


def analyze_week_with_gemini(
    payload: RealityAnalyzeWeekRequest,
    access_token: str | None = None,
) -> RealityAnalyzeWeekResponse:
    """Analyze weekly check-in photos using Gemini Interactions API and structured JSON."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env.")

    primary_model = os.getenv("GEMINI_VISION_MODEL", DEFAULT_VISION_MODEL).strip() or DEFAULT_VISION_MODEL
    fallback_model = (
        os.getenv("GEMINI_VISION_FALLBACK_MODEL", DEFAULT_FALLBACK_MODEL).strip()
        or DEFAULT_FALLBACK_MODEL
    )

    inputs: list[dict[str, Any]] = [{"type": "text", "text": _build_prompt_text(payload)}]

    with httpx.Client(timeout=20.0) as http_client:
        for photo in payload.current_photos:
            b64 = _resolve_photo_base64(photo, http_client)
            inputs.append(
                {
                    "type": "text",
                    "text": f"Current Week {photo.week_number} - {photo.pose} pose:",
                }
            )
            inputs.append({"type": "image", "data": b64, "mime_type": "image/jpeg"})

        for photo in payload.previous_photos:
            b64 = _resolve_photo_base64(photo, http_client)
            inputs.append(
                {
                    "type": "text",
                    "text": f"Previous Week {photo.week_number} - {photo.pose} pose (comparison baseline):",
                }
            )
            inputs.append({"type": "image", "data": b64, "mime_type": "image/jpeg"})

    client = genai.Client(api_key=api_key)
    models_to_try = [primary_model]
    if fallback_model and fallback_model != primary_model:
        models_to_try.append(fallback_model)

    last_error: Exception | None = None
    parsed_report: WeeklyVisionReport | None = None
    used_model = primary_model

    for model_name in models_to_try:
        started = time.perf_counter()
        try:
            interaction = client.interactions.create(
                model=model_name,
                system_instruction=SYSTEM_INSTRUCTION,
                input=inputs,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": WeeklyVisionReport.model_json_schema(),
                },
                generation_config={"thinking_level": "minimal"},
                timeout=25.0,
            )
            raw_text = _extract_interaction_text(interaction)
            raw_json = json.loads(raw_text)
            validated = WeeklyVisionReport.model_validate(raw_json)
            parsed_report = _normalize_bf_range(validated)
            used_model = model_name
            logger.info(
                "Vision check succeeded model=%s elapsed=%.2fs",
                model_name,
                time.perf_counter() - started,
            )
            break
        except (ValidationError, json.JSONDecodeError, Exception) as exc:
            logger.warning(
                "Vision check failed model=%s elapsed=%.2fs error=%s",
                model_name,
                time.perf_counter() - started,
                exc,
            )
            last_error = exc
            continue

    if parsed_report is None:
        raise RuntimeError(f"Gemini vision analysis failed: {last_error}")

    if not payload.previous_photos and parsed_report.photo_consistency_status == "consistent":
        parsed_report = parsed_report.model_copy(
            update={"photo_consistency_status": "baseline"}
        )

    saved_to_db = False
    try:
        saved_to_db = _persist_report_to_supabase(payload, parsed_report, access_token)
    except Exception:
        saved_to_db = False

    return RealityAnalyzeWeekResponse(
        **parsed_report.model_dump(),
        week_number=payload.week_number,
        model_used=used_model,
        saved_to_db=saved_to_db,
    )
