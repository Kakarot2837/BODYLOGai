import json
import logging
import os
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from google import genai
from pydantic import BaseModel, Field

from app.services.coach_context import fetch_coach_snapshot_for_user
from app.services.gemini_client import (
    DEFAULT_FALLBACK_MODEL,
    DEFAULT_VISION_MODEL,
    extract_interaction_text,
)

logger = logging.getLogger("bodylog.coach")

COACH_SYSTEM_INSTRUCTION = (
    "You are the BODYLOG AI Coach — direct, evidence-based, zero sugarcoating, and zero toxic shaming. "
    "STRICT GROUNDING RULES:\n"
    "1. Cite exact logged numbers from the LIVE_USER_SNAPSHOT JSON provided with each turn "
    "(for example, if fat loss stalled and nutrition_7d shows days_logged_of_7=2, call that out directly).\n"
    "2. ANTI-HALLUCINATION: NEVER invent weights, workouts, meals, lab values, or dates not in the snapshot. "
    "If any section says 'No data logged yet.', state plainly: 'No data logged yet.'\n"
    "3. MEDICAL SAFETY: Never diagnose diseases or prescribe medications/supplements. "
    "If discussing out-of-range blood markers or any injury with pain_level >= 7, include a brief reminder "
    "to review with a qualified doctor or physiotherapist.\n"
    "4. BREVITY: Keep responses concise and mobile-readable (under 180 words unless the user explicitly "
    "asks for a deep breakdown). Use crisp bullet points only when helpful."
)


class CoachChatRequest(BaseModel):
    thread_id: str | None = None
    message: str = Field(..., min_length=1, max_length=2000)


class CoachChatResponse(BaseModel):
    thread_id: str
    thread_title: str
    message_id: str
    reply: str
    context_badges: list[str]
    model_used: str


class CoachThreadItem(BaseModel):
    id: str
    title: str
    last_interaction_id: str | None = None
    created_at: str
    updated_at: str


class CoachMessageItem(BaseModel):
    id: str
    thread_id: str
    role: str
    content: str
    context_badges: list[str] | None = None
    created_at: str


class CoachThreadsResponse(BaseModel):
    threads: list[CoachThreadItem]


class CoachThreadMessagesResponse(BaseModel):
    thread_id: str
    messages: list[CoachMessageItem]


def _supabase_config(access_token: str | None) -> tuple[str, dict[str, str]]:
    if not access_token:
        raise ValueError("Authorization Bearer token is required.")
    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not supabase_url or not supabase_anon_key:
        raise RuntimeError("SUPABASE_URL or SUPABASE_ANON_KEY not configured.")
    headers = {
        "apikey": supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }
    return supabase_url, headers


def _get_verified_user_id(client: httpx.Client, supabase_url: str, headers: dict[str, str]) -> str:
    resp = client.get(f"{supabase_url}/auth/v1/user", headers=headers)
    if resp.status_code != 200:
        raise ValueError("Invalid or expired Supabase user session.")
    uid = resp.json().get("id")
    if not isinstance(uid, str) or not uid:
        raise ValueError("Unable to resolve authenticated user id.")
    return uid


def _derive_thread_title(message: str) -> str:
    cleaned = " ".join(message.strip().split())
    if len(cleaned) <= 44:
        return cleaned or "Coaching Thread"
    return cleaned[:41].rstrip() + "..."


def _run_coach_interaction(
    *,
    prompt: str,
    stateless_fallback_prompt: str,
    previous_interaction_id: str | None,
) -> tuple[str, str | None, str]:
    """Call Gemini Interactions API using previous_interaction_id with clean stateless fallback."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env.")

    primary_model = (
        os.getenv("GEMINI_VISION_MODEL", DEFAULT_VISION_MODEL).strip()
        or DEFAULT_VISION_MODEL
    )
    fallback_model = (
        os.getenv("GEMINI_VISION_FALLBACK_MODEL", DEFAULT_FALLBACK_MODEL).strip()
        or DEFAULT_FALLBACK_MODEL
    )

    models_to_try = [primary_model]
    if fallback_model and fallback_model not in models_to_try:
        models_to_try.append(fallback_model)
    if "gemini-3.5-flash" not in models_to_try:
        models_to_try.append("gemini-3.5-flash")

    client = genai.Client(api_key=api_key)
    last_error: Exception | None = None

    for idx, model_name in enumerate(models_to_try):
        use_prev_id = previous_interaction_id if idx == 0 else None
        payload = prompt if use_prev_id else stateless_fallback_prompt
        attempts = [use_prev_id, None] if use_prev_id else [None]

        for prev_id in attempts:
            started = time.perf_counter()
            try:
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "system_instruction": COACH_SYSTEM_INSTRUCTION,
                    "input": payload if prev_id else stateless_fallback_prompt,
                    "generation_config": {"thinking_level": "minimal"},
                    "timeout": 45.0,
                }
                if prev_id:
                    kwargs["previous_interaction_id"] = prev_id

                interaction = client.interactions.create(**kwargs)
                reply_text = extract_interaction_text(interaction)
                new_interaction_id = getattr(interaction, "id", None)
                elapsed = time.perf_counter() - started
                logger.info(
                    "Coach reply succeeded model=%s chained=%s elapsed=%.2fs",
                    model_name,
                    bool(prev_id),
                    elapsed,
                )
                return (
                    reply_text,
                    new_interaction_id if isinstance(new_interaction_id, str) else None,
                    model_name,
                )
            except Exception as exc:
                elapsed = time.perf_counter() - started
                logger.warning(
                    "Coach interaction failed model=%s prev_id=%s elapsed=%.2fs error=%s",
                    model_name,
                    bool(prev_id),
                    elapsed,
                    exc,
                )
                last_error = exc

    raise RuntimeError(f"AI Coach failed to respond ({last_error})")


def chat_with_coach(
    payload: CoachChatRequest,
    *,
    access_token: str | None,
) -> CoachChatResponse:
    """Pull fresh user snapshot, call grounded Gemini coach, and persist thread/messages under RLS."""
    supabase_url, headers = _supabase_config(access_token)
    snapshot, context_badges = fetch_coach_snapshot_for_user(access_token or "")
    user_message = payload.message.strip()
    if not user_message:
        raise ValueError("Message cannot be empty.")

    with httpx.Client(timeout=15.0) as client:
        user_id = _get_verified_user_id(client, supabase_url, headers)

        thread_row: dict[str, Any] | None = None
        if payload.thread_id:
            t_resp = client.get(
                f"{supabase_url}/rest/v1/coach_threads",
                headers=headers,
                params={"select": "*", "id": f"eq.{payload.thread_id}", "limit": "1"},
            )
            if t_resp.status_code == 200 and t_resp.json():
                thread_row = t_resp.json()[0]

        if not thread_row:
            new_title = _derive_thread_title(user_message)
            create_resp = client.post(
                f"{supabase_url}/rest/v1/coach_threads",
                headers={**headers, "Prefer": "return=representation"},
                json={"user_id": user_id, "title": new_title},
            )
            if create_resp.status_code not in (200, 201) or not create_resp.json():
                raise RuntimeError(
                    f"Unable to create coaching thread ({create_resp.status_code}): {create_resp.text}"
                )
            thread_row = create_resp.json()[0]

        thread_id = str(thread_row["id"])
        thread_title = str(thread_row.get("title") or "Coaching Thread")
        prev_interaction_id = thread_row.get("last_interaction_id")
        if thread_title == "New Coaching Thread":
            thread_title = _derive_thread_title(user_message)

        # Fetch recent conversation turns for stateless fallback continuity
        msg_hist_resp = client.get(
            f"{supabase_url}/rest/v1/coach_messages",
            headers=headers,
            params={
                "select": "role,content,created_at",
                "thread_id": f"eq.{thread_id}",
                "order": "created_at.desc",
                "limit": "10",
            },
        )
        history_rows = (
            list(reversed(msg_hist_resp.json()))
            if msg_hist_resp.status_code == 200
            else []
        )

    snapshot_json = json.dumps(snapshot, separators=(",", ":"))
    chained_prompt = (
        f"LIVE_USER_SNAPSHOT={snapshot_json}\n\n"
        f"USER_MESSAGE: {user_message}"
    )

    if history_rows:
        transcript = "\n".join(
            f"{'User' if r.get('role') == 'user' else 'Coach'}: {r.get('content', '')}"
            for r in history_rows
        )
        stateless_prompt = (
            f"LIVE_USER_SNAPSHOT={snapshot_json}\n\n"
            f"RECENT_THREAD_HISTORY:\n{transcript}\n\n"
            f"USER_MESSAGE: {user_message}"
        )
    else:
        stateless_prompt = chained_prompt

    reply_text, new_interaction_id, used_model = _run_coach_interaction(
        prompt=chained_prompt,
        stateless_fallback_prompt=stateless_prompt,
        previous_interaction_id=(
            str(prev_interaction_id) if prev_interaction_id else None
        ),
    )

    now_iso = datetime.now(timezone.utc).isoformat()
    with httpx.Client(timeout=15.0) as client:
        ins_resp = client.post(
            f"{supabase_url}/rest/v1/coach_messages",
            headers={**headers, "Prefer": "return=representation"},
            json=[
                {
                    "thread_id": thread_id,
                    "user_id": user_id,
                    "role": "user",
                    "content": user_message,
                    "context_badges": None,
                },
                {
                    "thread_id": thread_id,
                    "user_id": user_id,
                    "role": "assistant",
                    "content": reply_text,
                    "context_badges": context_badges,
                },
            ],
        )
        if ins_resp.status_code not in (200, 201) or not ins_resp.json():
            raise RuntimeError(
                f"Unable to save coaching messages ({ins_resp.status_code}): {ins_resp.text}"
            )
        saved_assistant = ins_resp.json()[-1]

        client.patch(
            f"{supabase_url}/rest/v1/coach_threads",
            headers=headers,
            params={"id": f"eq.{thread_id}"},
            json={
                "title": thread_title,
                "last_interaction_id": new_interaction_id,
                "updated_at": now_iso,
            },
        )

    return CoachChatResponse(
        thread_id=thread_id,
        thread_title=thread_title,
        message_id=str(saved_assistant["id"]),
        reply=reply_text,
        context_badges=context_badges,
        model_used=used_model,
    )


def list_coach_threads(access_token: str | None) -> CoachThreadsResponse:
    """List user's saved coach threads ordered by most recently updated."""
    supabase_url, headers = _supabase_config(access_token)
    with httpx.Client(timeout=12.0) as client:
        resp = client.get(
            f"{supabase_url}/rest/v1/coach_threads",
            headers=headers,
            params={
                "select": "id,title,last_interaction_id,created_at,updated_at",
                "order": "updated_at.desc",
                "limit": "30",
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(f"Unable to fetch coach threads ({resp.status_code}).")
        rows = resp.json()

    return CoachThreadsResponse(
        threads=[CoachThreadItem.model_validate(r) for r in rows]
    )


def list_thread_messages(
    thread_id: str,
    access_token: str | None,
) -> CoachThreadMessagesResponse:
    """List chronological messages inside a coaching thread under RLS."""
    supabase_url, headers = _supabase_config(access_token)
    with httpx.Client(timeout=12.0) as client:
        resp = client.get(
            f"{supabase_url}/rest/v1/coach_messages",
            headers=headers,
            params={
                "select": "id,thread_id,role,content,context_badges,created_at",
                "thread_id": f"eq.{thread_id}",
                "order": "created_at.asc",
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(f"Unable to fetch thread messages ({resp.status_code}).")
        rows = resp.json()

    return CoachThreadMessagesResponse(
        thread_id=thread_id,
        messages=[CoachMessageItem.model_validate(r) for r in rows],
    )
