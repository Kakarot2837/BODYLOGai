import asyncio
import logging
import os

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

logger = logging.getLogger("bodylog.api")

from app.metrics import (
    MetricsCalculateRequest,
    MetricsCalculateResponse,
    calculate_mifflin_st_jeor,
)
from app.services.reality_engine import (
    HeatmapResponse,
    RealityEvaluateRequest,
    RealityEvaluateResponse,
    evaluate_reality_metrics,
    fetch_consistency_heatmap_for_user,
)
from app.services.nutrition_service import (
    BarcodeLookupResponse,
    DietGenerateRequest,
    DietGenerateResponse,
    FoodPhotoAnalyzeRequest,
    FoodPhotoAnalyzeResponse,
    IndianFoodItem,
    analyze_food_photo,
    generate_indian_diet_plan,
    lookup_barcode_open_food_facts,
    search_indian_foods,
)
from app.services.vision_coach import (
    RealityAnalyzeWeekRequest,
    RealityAnalyzeWeekResponse,
    analyze_week_with_gemini,
)
from app.services.workout_generator import (
    WorkoutGenerateRequest,
    WorkoutGenerateResponse,
    generate_workout_plan,
)
from app.services.progressive_overload import (
    ProgressiveOverloadRequest,
    ProgressiveOverloadResponse,
    evaluate_progressive_overload,
)
from app.services.injury_engine import (
    FilterWorkoutRequest,
    FilterWorkoutResponse,
    ProtocolsResponse,
    filter_workout_for_injuries,
    get_protocols_response,
)
from app.services.blood_engine import (
    BloodAnalyzeResponse,
    BloodTrendsResponse,
    DietPref as BloodDietPref,
    analyze_blood_report_file,
    fetch_blood_trends_for_user,
)
from app.services.analytics_engine import (
    AnalyticsTrendsResponse,
    RangeKey,
    fetch_analytics_trends_for_user,
)
from app.services.coach_service import (
    CoachChatRequest,
    CoachChatResponse,
    CoachThreadMessagesResponse,
    CoachThreadsResponse,
    chat_with_coach,
    list_coach_threads,
    list_thread_messages,
)
from app.services.simulator_engine import (
    SimulatorProjectRequest,
    SimulatorProjectResponse,
    project_cut_bulk_reality,
)

load_dotenv()

raw_origins = os.getenv("CORS_ORIGINS", "*").strip()
allow_origins = (
    ["*"]
    if raw_origins == "*"
    else [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
)

app = FastAPI(
    title="BODYLOG AI API",
    version="0.1.0",
    description="Reality-based body-tracking API (Phase 1 MVP).",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=allow_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check() -> dict[str, str]:
    """Return basic service health status."""
    return {"status": "ok"}


@app.post("/api/metrics/calculate", response_model=MetricsCalculateResponse)
def calculate_metrics(payload: MetricsCalculateRequest) -> MetricsCalculateResponse:
    """Calculate deterministic BMR, TDEE, Cut, and Lean Bulk targets."""
    return calculate_mifflin_st_jeor(payload)


@app.post("/api/reality/evaluate-metrics", response_model=RealityEvaluateResponse)
def evaluate_reality(payload: RealityEvaluateRequest) -> RealityEvaluateResponse:
    """Evaluate deterministic weight projections, consistency score, and fluctuation flags."""
    return evaluate_reality_metrics(payload)


@app.post("/api/reality/analyze-week", response_model=RealityAnalyzeWeekResponse)
async def analyze_week(
    payload: RealityAnalyzeWeekRequest,
    authorization: str | None = Header(default=None),
) -> RealityAnalyzeWeekResponse:
    """Run Gemini Vision BF%, photo consistency check, and blunt weekly coaching."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None

    try:
        return await asyncio.to_thread(
            analyze_week_with_gemini, payload, access_token=token
        )
    except ValueError as exc:
        logger.warning("analyze_week validation error: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        logger.error("analyze_week runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/workouts/generate", response_model=WorkoutGenerateResponse)
async def generate_workout(payload: WorkoutGenerateRequest) -> WorkoutGenerateResponse:
    """Generate a structured weekly split via Gemini Interactions API."""
    try:
        return await asyncio.to_thread(generate_workout_plan, payload)
    except RuntimeError as exc:
        logger.error("generate_workout runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/workouts/progressive-overload", response_model=ProgressiveOverloadResponse)
def progressive_overload(payload: ProgressiveOverloadRequest) -> ProgressiveOverloadResponse:
    """Deterministically detect PRs and compute next-session progressive overload targets."""
    return evaluate_progressive_overload(payload)


@app.get("/api/nutrition/foods", response_model=list[IndianFoodItem])
def get_indian_foods(q: str = "") -> list[IndianFoodItem]:
    """Search the curated Indian staple nutrition database."""
    return search_indian_foods(q)


@app.post("/api/nutrition/generate-diet", response_model=DietGenerateResponse)
async def generate_diet(payload: DietGenerateRequest) -> DietGenerateResponse:
    """Generate a practical Indian meal plan with deterministic macro targets."""
    try:
        return await asyncio.to_thread(generate_indian_diet_plan, payload)
    except RuntimeError as exc:
        logger.error("generate_diet runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/nutrition/analyze-food-photo", response_model=FoodPhotoAnalyzeResponse)
async def analyze_food_photo_endpoint(payload: FoodPhotoAnalyzeRequest) -> FoodPhotoAnalyzeResponse:
    """Estimate rough meal macros from a photo via Gemini Vision."""
    try:
        return await asyncio.to_thread(analyze_food_photo, payload)
    except RuntimeError as exc:
        logger.error("analyze_food_photo runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/nutrition/barcode/{code}", response_model=BarcodeLookupResponse)
def lookup_barcode(code: str) -> BarcodeLookupResponse:
    """Look up packaged food macros from Open Food Facts."""
    return lookup_barcode_open_food_facts(code)


@app.get("/api/analytics/heatmap", response_model=HeatmapResponse)
def get_consistency_heatmap(
    authorization: str | None = Header(default=None),
) -> HeatmapResponse:
    """Return last 35 days of deterministic training, food, and water completion states."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return fetch_consistency_heatmap_for_user(token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/analytics/trends", response_model=AnalyticsTrendsResponse)
def get_analytics_trends(
    range: RangeKey = "30d",
    authorization: str | None = Header(default=None),
) -> AnalyticsTrendsResponse:
    """Return deterministic multi-metric analytics series (30d | 90d | all)."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return fetch_analytics_trends_for_user(token, range_key=range)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/injuries/protocols", response_model=ProtocolsResponse)
def get_injury_protocols() -> ProtocolsResponse:
    """Return clinician-aligned static injury protocols, safe swaps, and mobility drills."""
    return get_protocols_response()


@app.post("/api/injuries/filter-workout", response_model=FilterWorkoutResponse)
def filter_workout(payload: FilterWorkoutRequest) -> FilterWorkoutResponse:
    """Deterministically flag or lock restricted movements for active user injuries."""
    return filter_workout_for_injuries(payload)


@app.post("/api/blood/analyze", response_model=BloodAnalyzeResponse)
async def analyze_blood_report(
    file: UploadFile = File(...),
    diet_pref: BloodDietPref = Form("non_veg"),
) -> BloodAnalyzeResponse:
    """Extract printed blood markers via Gemini and classify deterministically in Python."""
    file_bytes = await file.read()
    mime_type = (file.content_type or "").lower()
    if not mime_type and file.filename:
        lower_name = file.filename.lower()
        if lower_name.endswith(".pdf"):
            mime_type = "application/pdf"
        elif lower_name.endswith(".png"):
            mime_type = "image/png"
        elif lower_name.endswith(".webp"):
            mime_type = "image/webp"
        else:
            mime_type = "image/jpeg"

    try:
        return await asyncio.to_thread(
            analyze_blood_report_file,
            file_bytes=file_bytes,
            mime_type=mime_type,
            diet_pref=diet_pref,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        logger.error("analyze_blood_report runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/blood/trends", response_model=BloodTrendsResponse)
def get_blood_trends(
    authorization: str | None = Header(default=None),
) -> BloodTrendsResponse:
    """Return historical biomarker trends across uploaded blood reports."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return fetch_blood_trends_for_user(token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/coach/chat", response_model=CoachChatResponse)
async def coach_chat(
    payload: CoachChatRequest,
    authorization: str | None = Header(default=None),
) -> CoachChatResponse:
    """Ground AI Coach reply in the user's live Supabase snapshot and persist thread history."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return await asyncio.to_thread(chat_with_coach, payload, access_token=token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        logger.error("coach_chat runtime error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/coach/threads", response_model=CoachThreadsResponse)
def get_coach_threads(
    authorization: str | None = Header(default=None),
) -> CoachThreadsResponse:
    """Return user's saved AI Coach threads."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return list_coach_threads(token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/coach/threads/{thread_id}/messages", response_model=CoachThreadMessagesResponse)
def get_coach_thread_messages(
    thread_id: str,
    authorization: str | None = Header(default=None),
) -> CoachThreadMessagesResponse:
    """Return chronological messages in a coach thread."""
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip() or None
    try:
        return list_thread_messages(thread_id, token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/simulator/project", response_model=SimulatorProjectResponse)
def simulate_goal_projection(payload: SimulatorProjectRequest) -> SimulatorProjectResponse:
    """Deterministically simulate 100% Locked-In vs. Realistic Adherence weight trajectories."""
    try:
        return project_cut_bulk_reality(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
