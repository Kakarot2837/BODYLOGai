import logging
import json
import os
import time
from typing import Any, TypeVar

from google import genai
from pydantic import BaseModel, ValidationError

logger = logging.getLogger("bodylog.gemini")
if not logger.handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

DEFAULT_VISION_MODEL = "gemini-helium"
DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite"

TModel = TypeVar("TModel", bound=BaseModel)


def extract_interaction_text(interaction: Any) -> str:
    """Extract text output from a Gemini Interactions API response."""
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


def run_structured_interaction(
    *,
    system_instruction: str,
    input_payload: Any,
    schema_model: type[TModel],
    timeout_seconds: float = 20.0,
    preferred_model_env: str = "GEMINI_VISION_MODEL",
    minimal_thinking: bool = True,
) -> tuple[TModel, str]:
    """Run Gemini Interactions API with JSON schema enforcement and fallback model."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env.")

    primary_model = (
        os.getenv(preferred_model_env, "").strip()
        or os.getenv("GEMINI_VISION_MODEL", DEFAULT_VISION_MODEL).strip()
        or DEFAULT_VISION_MODEL
    )
    fallback_model = (
        os.getenv("GEMINI_VISION_FALLBACK_MODEL", DEFAULT_FALLBACK_MODEL).strip()
        or DEFAULT_FALLBACK_MODEL
    )

    client = genai.Client(api_key=api_key)
    models_to_try = [primary_model]
    if fallback_model and fallback_model not in models_to_try:
        models_to_try.append(fallback_model)
    if "gemini-3.5-flash" not in models_to_try:
        models_to_try.append("gemini-3.5-flash")

    last_error: Exception | None = None
    for model_name in models_to_try:
        started = time.perf_counter()
        try:
            kwargs: dict[str, Any] = {
                "model": model_name,
                "system_instruction": system_instruction,
                "input": input_payload,
                "response_format": {
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": schema_model.model_json_schema(),
                },
                "timeout": timeout_seconds,
            }
            if minimal_thinking:
                kwargs["generation_config"] = {"thinking_level": "minimal"}

            interaction = client.interactions.create(**kwargs)
            raw_text = extract_interaction_text(interaction)
            raw_json = json.loads(raw_text)
            validated = schema_model.model_validate(raw_json)
            elapsed = time.perf_counter() - started
            logger.info(
                "Gemini structured interaction succeeded model=%s elapsed=%.2fs",
                model_name,
                elapsed,
            )
            return validated, model_name
        except (ValidationError, json.JSONDecodeError, Exception) as exc:
            elapsed = time.perf_counter() - started
            logger.warning(
                "Gemini interaction failed model=%s elapsed=%.2fs error=%s",
                model_name,
                elapsed,
                exc,
            )
            last_error = exc
            continue

    raise RuntimeError(f"Gemini interaction failed ({last_error})")
