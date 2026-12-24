# BODYLOG AI — Phase 1 Implementation Progress

Core principle: **Reality-based tracking only. Never fabricate or exaggerate progress.**

---

## Slice Checklist

- [x] **Slice 1: Monorepo Setup, Database Schema & Tracking**
  - Root:
    - `.gitignore` (ignores `.env`, `.env.local`, `**/.env`, `**/.env.local`, `backend/.venv/`, `mobile/node_modules/`)
    - `PROGRESS.md`
  - Database:
    - `supabase/schema.sql` (`profiles`, `body_logs`, `weekly_photos` tables + RLS policies + private `progress-photos` storage bucket & folder-scoped storage RLS)
  - Backend (`/backend`):
    - `backend/.env.example` (sanitized template)
    - `backend/.env` (local project config, git-ignored)
    - `backend/requirements.txt` & `backend/pyproject.toml`
    - `backend/app/__init__.py`
    - `backend/app/main.py` (`GET /health`)
  - Mobile (`/mobile`):
    - `mobile/.env.example` (sanitized template)
    - `mobile/.env` (local project config using `EXPO_PUBLIC_*` publishable key, git-ignored)
    - `mobile/.gitignore` (ignores `.env`, `.env.local`, `.env*.local`)
    - Expo SDK 58 + TypeScript + Expo Router scaffold (`mobile/src/app/_layout.tsx`, `mobile/src/app/index.tsx`)

- [x] **Slice 2: Authentication & Minimalist Onboarding**
  - Supabase Auth client & session provider:
    - `mobile/src/lib/supabase.ts` (`AsyncStorage`-backed Supabase client using `EXPO_PUBLIC_*` publishable key)
    - `mobile/src/providers/auth-provider.tsx` (`AuthProvider` & `useAuth` managing session + `profiles` state)
    - `mobile/src/types/database.ts`, `mobile/src/lib/units.ts`, `mobile/src/constants/options.ts`, `mobile/src/components/option-group.tsx`, `mobile/src/components/auth-form.tsx`
  - Email/Password Login & Sign Up routes:
    - `mobile/src/app/(auth)/_layout.tsx`
    - `mobile/src/app/(auth)/login.tsx` (`/(auth)/login`)
    - `mobile/src/app/(auth)/signup.tsx` (`/(auth)/signup`)
  - Minimalist Onboarding screen saving to `profiles` + starting weight to `body_logs`:
    - `mobile/src/app/onboarding.tsx` (`/onboarding`)
  - Protected 4-tab layout (`Home`, `Log`, `Photos`, `Compare`) & root auth guard:
    - `mobile/src/app/_layout.tsx`
    - `mobile/src/app/(tabs)/_layout.tsx`
    - `mobile/src/app/(tabs)/index.tsx` (`/(tabs)` / Home)
    - `mobile/src/app/(tabs)/log.tsx` (`/(tabs)/log`)
    - `mobile/src/app/(tabs)/photos.tsx` (`/(tabs)/photos`)
    - `mobile/src/app/(tabs)/compare.tsx` (`/(tabs)/compare`)

- [x] **Slice 3: Deterministic BMR & TDEE Engine (FastAPI)**
  - Backend:
    - `backend/app/metrics.py` (`MetricsCalculateRequest`, `MetricsCalculateResponse`, `calculate_mifflin_st_jeor` with exact Mifflin-St Jeor equation + standard activity multipliers)
    - `backend/app/main.py` (`GET /health` returning `{"status": "ok"}`, `POST /api/metrics/calculate`)
    - `backend/tests/test_metrics.py` (unit tests for health check and deterministic male/female calculations)
  - Mobile:
    - `mobile/.env` (`EXPO_PUBLIC_API_URL=http://192.168.1.4:8000` — local Wi-Fi IPv4 for Expo Go)
    - `mobile/src/lib/api.ts` (`calculateMetrics` calling `POST /api/metrics/calculate`)
    - `mobile/src/app/(tabs)/index.tsx` (Home Dashboard displaying Current Weight, BMR, TDEE, Cut, Lean Bulk, Quick Actions, and Baseline Profile)

- [x] **Slice 4: Weight & Tape Measurement Logger**
  - `mobile/src/lib/units.ts` (metric/imperial parsing, conversion, and signed delta formatting helpers)
  - `mobile/src/app/(tabs)/log.tsx` (`/(tabs)/log` — Weight + optional collapsible tape inputs, standardized metric storage in `body_logs`, chronological history with honest deltas vs previous entry, and delete confirmation)
  - Connected `Log Weight` quick action and `useFocusEffect` refresh on `mobile/src/app/(tabs)/index.tsx` (`/(tabs)`)

- [x] **Slice 5: Weekly Photo Check-In (Ghost Overlay) & Comparison Slider**
  - Storage & Helpers:
    - `supabase/schema.sql` (private `progress-photos` bucket + `storage.objects` folder-scoped RLS policies + `weekly_photos` RLS)
    - `mobile/src/lib/photos.ts` (`ImageManipulator` max-width `1080px` JPEG `0.75` compression, non-empty `ArrayBuffer` upload to `{user_id}/week_{week_number}/{pose}.jpg`, `weekly_photos` upsert, short-lived signed URL generation)
  - Weekly Check-In & 30% Ghost Overlay:
    - `mobile/src/components/ghost-camera-modal.tsx` (`expo-camera` `CameraView`, 30% opacity previous-week pose ghost overlay with On/Off toggle, front/back flip, 3s/5s self-timer)
    - `mobile/src/app/(tabs)/photos.tsx` (`/(tabs)/photos` — Week selector, Front/Side/Back pose cards with thumbnails, Camera + Gallery fallback)
  - Reality Check Comparison:
    - `mobile/src/components/before-after-slider.tsx` (draggable vertical divider before/after comparison)
    - `mobile/src/app/(tabs)/compare.tsx` (`/(tabs)/compare` — Week A vs Week B picker, Front/Side/Back toggle, Drag Slider & Side-by-Side modes, honest Metric Delta Strip from `body_logs`)

---

## Phase 1 Status: Complete (All 5 Vertical Slices Built)

---

## Phase 2: The Reality Check Engine

- [x] **Slice 6: Deterministic Reality Math & Database Schema**
  - Database:
    - `supabase/schema_phase2.sql` (`public.weekly_reality_reports` table, unique `(user_id, week_number)`, RLS enabled + `authenticated` grants)
  - Backend:
    - `backend/app/services/reality_engine.py` (pure-Python expected vs actual weight projection, 0-100 behavior-only consistency score with 40/35/25 breakdown, and weight fluctuation explainer)
    - `backend/app/main.py` (`POST /api/reality/evaluate-metrics`)
    - `backend/tests/test_reality_engine.py` (unit tests for projections, consistency score, `acute_water_shift`, `stagnation_watch`, `on_track`)
  - Mobile:
    - `mobile/src/types/database.ts` (`WeeklyRealityReport` type)
    - `mobile/src/lib/api.ts` (`evaluateRealityMetrics`)
    - `mobile/src/components/reality-check-card.tsx` (Reality Score, Expected vs. Actual bar, Fluctuation Explainer, and Slice 7 AI Vision placeholder)
    - `mobile/src/app/(tabs)/index.tsx` (Home Dashboard rendering Reality Check Card)

- [x] **Slice 7: AI Vision Body-Fat % & Honest Weekly Feedback (Gemini)**
  - Backend:
    - `backend/requirements.txt` & `backend/pyproject.toml` (`google-genai`, `httpx`)
    - `backend/.env.example` (`GEMINI_API_KEY`, `GEMINI_VISION_MODEL=gemini-helium`, `GEMINI_VISION_FALLBACK_MODEL=gemini-3.5-flash-lite`)
    - `backend/app/services/vision_coach.py` (`client.interactions.create(...)` with base64 JPEG image inputs, strict Pydantic JSON Schema `WeeklyVisionReport`, 2–4% BF range normalization, model fallback, and RLS-authenticated Supabase persistence into `public.weekly_reality_reports`)
    - `backend/app/main.py` (`POST /api/reality/analyze-week`)
    - `backend/tests/test_vision_coach.py` (unit tests for BF% range enforcement and Interactions API fallback)
  - Mobile:
    - `mobile/src/lib/api.ts` (`analyzeWeekReality` with 45s timeout, `mapDbReportToVisionDisplay`)
    - `mobile/src/lib/reality-runner.ts` (signed URL + deterministic metrics + Vision orchestrator & fallback DB persistence)
    - `mobile/src/components/vision-report-section.tsx` (Estimated BF% range, Photo Consistency Banner, Honest Weekly Feedback + next-week actions, `Run Weekly Reality Check` trigger)
    - `mobile/src/components/reality-check-card.tsx`, `mobile/src/app/(tabs)/index.tsx`, `mobile/src/app/(tabs)/compare.tsx` (loads saved `weekly_reality_reports` from Supabase without burning API calls; runs Gemini only on user tap)

---

## Phase 2 Status: Complete (Slices 6 & 7 Built)

---

## Phase 3: AI Training, Macro Diet & Blood Report Intelligence

- [x] **Slice 8: AI Workout Generator, Daily Workout Logger & PR Tracker**
  - Database:
    - `supabase/schema_phase3_workouts.sql` (`public.workout_plans`, `public.workout_sessions`, `public.workout_sets` + RLS enabled + `authenticated` table & sequence grants)
  - Backend:
    - `backend/app/services/gemini_client.py` (shared `google-genai` Interactions API structured JSON helper)
    - `backend/app/services/workout_generator.py` (`POST /api/workouts/generate` via `gemini-helium` / `gemini-3.5-flash-lite`)
    - `backend/app/services/progressive_overload.py` (`POST /api/workouts/progressive-overload` deterministic PR detection & rep/weight progression math)
    - `backend/tests/test_workouts.py` (unit tests for workout split generation & progressive overload)
  - Navigation & Mobile UI:
    - `mobile/src/app/(tabs)/_layout.tsx` (5-tab bar: `Home`, `Train`, `Diet`, `Log`, `Photos`)
    - `mobile/src/app/(tabs)/photos.tsx`, `mobile/src/components/photos-checkin-view.tsx`, `mobile/src/components/photos-compare-view.tsx` (segmented `Check-In` | `Compare` inside `Photos`, removed standalone `compare.tsx`)
    - `mobile/src/app/(tabs)/diet.tsx` (Slice 9 placeholder)
    - `mobile/src/components/active-workout-view.tsx` & `mobile/src/app/(tabs)/train.tsx` (AI Split generator, active set/rep/weight/RPE logger, inline rest timer, 1-tap exercise swap, instant PR badges, workout history & consistency)

- [x] **Slice 9: Indian Nutrition System, Food Photo/Barcode Logger & Consistency Heatmap**
  - Database:
    - `supabase/schema_phase3_nutrition.sql` (`public.diet_plans`, `public.food_logs`, `public.water_logs` + RLS enabled + `authenticated` table & sequence grants)
  - Backend:
    - `backend/app/data/indian_foods.json` (65 everyday Indian staples with per-serving calories, protein, carbs, fat, and fibre)
    - `backend/app/services/nutrition_service.py` (`GET /api/nutrition/foods`, deterministic macro targets + `POST /api/nutrition/generate-diet`, `POST /api/nutrition/analyze-food-photo`, `GET /api/nutrition/barcode/{code}` via Open Food Facts)
    - `backend/app/services/reality_engine.py` (upgraded 4-pillar Reality Score: Weigh-ins 25 + Photos 20 + Training 30 + Diet 25, plus `GET /api/analytics/heatmap` returning 35-day completion grid)
    - `backend/app/main.py` & `backend/tests/test_nutrition_and_heatmap.py`
  - Mobile UI:
    - `mobile/src/components/food-search-modal.tsx`, `mobile/src/components/barcode-scanner-modal.tsx`, `mobile/src/app/(tabs)/diet.tsx` (Actual vs Planned macro bars, +250ml Water counter, Indian Foods search, Snap Meal Photo with editable rough estimate, Barcode scanner, collapsible Budget-Friendly AI Indian Meal Plan with 1-tap Swap)
    - `mobile/src/components/consistency-heatmap-card.tsx`, `mobile/src/components/reality-check-card.tsx`, `mobile/src/app/(tabs)/index.tsx` (5-week GitHub-style Consistency Heatmap + upgraded 4-pillar Reality Score)

---

## Phase 3 Status: Complete (Slices 8 & 9 Built)

---

## Phase 4: Health & Safety Intelligence

- [x] **Slice 10: Injury Safeguards, Exercise Restrictions & Recovery Tracking**
  - Database:
    - `supabase/schema_phase4_injuries.sql` (`public.user_injuries`, `public.injury_logs` + RLS enabled + `authenticated` table & sequence grants)
  - Backend:
    - `backend/app/data/injury_protocols.json` (clinician-aligned static protocols covering shoulder, lower back, knee, wrist, elbow, ankle, neck, and hip with restricted movements, safe swaps, core/mobility drills, return-to-training checklists, and red flags)
    - `backend/app/services/injury_engine.py` (`GET /api/injuries/protocols`, pure-Python `POST /api/injuries/filter-workout`)
    - `backend/app/services/workout_generator.py` (hooked active injuries into prompt constraints + deterministic post-generation auto-swap safety net)
    - `backend/tests/test_injuries.py` (unit tests for protocols, pain >=5 locks, pain <5 cautions, pain >=8 red flags, and workout generator safety net)
  - Mobile UI:
    - `mobile/src/app/(tabs)/index.tsx` (`Health & Rehab` entry card keeping bottom bar at 5 tabs)
    - `mobile/src/app/health/injuries.tsx` (`/health/injuries` — permanent medical disclaimer, red-flag banner, 1–10 pain & mobility tracking, return-to-training checklist, and Core & Mobility Rehab drills)
    - `mobile/src/app/(tabs)/train.tsx` & `mobile/src/components/active-workout-view.tsx` (auto-lock guarded exercises at pain >=5/10 with 1-tap "Swap to Safe Alternative")

- [x] **Slice 11: Blood Report Upload, Marker Tracking & Deficiency-Aware Food Guide**
  - Database & Storage:
    - `supabase/schema_phase4_blood.sql` (`public.blood_reports`, `public.blood_markers`, RLS + `authenticated` grants, private `blood-reports` bucket + folder-scoped `storage.objects` RLS)
  - Backend:
    - `backend/requirements.txt` & `backend/pyproject.toml` (`python-multipart`)
    - `backend/app/services/blood_engine.py` (`POST /api/blood/analyze` extracting all printed CBC/LFT/KFT/lipid/thyroid markers via `google-genai` inside `asyncio.to_thread`, deterministic range parsing (`13 - 17`, `< 2`, `L`/`H` flags), abnormal-first sorting, 3-tier deterministic `build_nutrition_recommendations` covering nutrient/metabolic, CBC immune/RBC indices, and all-normal maintenance, doctor appointment prep questions, and `GET /api/blood/trends`)
    - `backend/app/services/nutrition_service.py` (accepts `lab_priorities` into `POST /api/nutrition/generate-diet`)
    - `backend/app/main.py` & `backend/tests/test_blood_engine.py`
  - Mobile UI:
    - `mobile/package.json` (`expo-document-picker` `~58.0.5`)
    - `mobile/src/lib/blood-foods.ts` (deterministic `buildNutritionRecommendations` + `getLabFocusForDiet` mirroring backend rules dynamically for saved & fresh panels)
    - `mobile/src/app/health/blood-reports.tsx` (`/health/blood-reports` — Pick PDF & Scan/Pick Image upload with 90s timeout, abnormal-first marker sorting, `SUGGESTED INDIAN NUTRITION` card with trigger chips, Veg/Non-Veg food chips & `Apply to Diet Plan →`, historical trends, shareable Doctor Prep Summary, permanent non-diagnostic disclaimer)
    - `mobile/src/app/(tabs)/index.tsx` & `mobile/src/app/(tabs)/diet.tsx` (`Blood Reports` entry card + `Lab Focus Active` banner & `lab_priorities` wiring into AI meal plan generation)

---

## Phase 4 Status: Complete (Slices 10 & 11 Built)

---

## Phase 5: Deep Analytics & Final Polish

- [x] **Slice 12: Deep Progress Analytics & Multi-Metric Graphs**
  - Backend:
    - `backend/app/services/analytics_engine.py` (`GET /api/analytics/trends?range=30d|90d|all` pure-Python aggregation from Supabase `body_logs`, `workout_sessions`, `workout_sets`, `food_logs`, `weekly_reality_reports`, `diet_plans`, `profiles` — 7-day rolling weight avg, waist series, BF% midpoint/range, weekly volume, top-3 compound lifts Epley 1RM, calorie/protein adherence, reality score history, deterministic Trend Verdict, weekly downsampling for `all` >30 points)
    - `backend/app/main.py` & `backend/tests/test_analytics_engine.py`
  - Mobile UI:
    - `mobile/package.json` (`react-native-gifted-charts`, `react-native-svg`, `expo-linear-gradient` installed via `npx expo install`)
    - `mobile/src/lib/api.ts` (`fetchAnalyticsTrends`, typed `AnalyticsTrendsResponse`)
    - `mobile/src/app/analytics.tsx` (`/analytics` — `30D | 90D | ALL` selector, Trend Verdict Strip, Weight + 7-Day Trend / Waist LineChart, Weekly Volume BarChart + top-3 Lift Epley 1RM picker, Calorie & Protein Adherence Chart with target reference line, Reality Score & Body Fat % Timeline)
    - `mobile/src/app/(tabs)/index.tsx` & `mobile/src/app/(tabs)/log.tsx` (`Progress Analytics` card on `Home` and header icon shortcut on `Log`, keeping bottom bar cleanly at 5 tabs)

- [x] **Slice 13: Context-Aware, Brutally Honest AI Coach**
  - Database:
    - `supabase/schema_phase5_coach.sql` (`public.coach_threads`, `public.coach_messages` + RLS enabled + `authenticated` table & sequence grants)
  - Backend:
    - `backend/app/services/coach_context.py` (`build_coach_snapshot` & `fetch_coach_snapshot_for_user` compiling strictly factual profile/targets, 14d body logs, latest Reality Report, 7d workouts/volume/missed days, 7d food/water adherence, active injuries, and abnormal blood markers + active `context_badges`)
    - `backend/app/services/coach_service.py` (`POST /api/coach/chat`, `GET /api/coach/threads`, `GET /api/coach/threads/{thread_id}/messages` via `google-genai` Interactions API inside `asyncio.to_thread` with `previous_interaction_id` chaining + stateless fallback, anti-hallucination & medical safety guardrails, RLS persistence)
    - `backend/app/main.py` & `backend/tests/test_coach.py`
  - Mobile UI:
    - `mobile/src/types/database.ts` (`CoachThread`, `CoachMessage`) & `mobile/src/lib/api.ts` (`sendCoachMessage`, `fetchCoachThreads`, `fetchCoachThreadMessages`)
    - `mobile/src/app/coach.tsx` (`/coach` — matte-black chat UI, Quick-Ask Reality Prompts, **Data Checked** badge pills per coach reply, Thread History modal, New Chat button, 90s timeout, permanent medical disclaimer)
    - `mobile/src/app/(tabs)/index.tsx` (`AI Coach` header button & `Ask BODYLOG AI Coach` card on `Home`)

---

## Phase 5 Status: Complete (Slices 12 & 13 Built)

---

## Phase 6: Deterministic Simulator & Production Deployment Prep

- [x] **Slice 14: Deterministic Cut/Bulk Reality Simulator & Production Deployment Prep**
  - Backend:
    - `backend/app/services/simulator_engine.py` (`POST /api/simulator/project` — pure-Python 7,700 kcal/kg math, BF%-to-target-weight lean-mass retention projection, 100% Locked-In vs. Realistic Adherence dual trajectory capped at 52 weeks, `Muscle Loss / Crash Diet Risk` >1.0%/wk or calorie floor guardrails, `Reality Gap` callout when adherence <75%)
    - `backend/app/main.py` & `backend/tests/test_simulator_engine.py`
  - Mobile UI:
    - `mobile/src/app/simulator.tsx` (`/simulator` — `Cut to Target BF%` | `Target Weight` toggle, deficit/surplus & target steppers, adherence % stepper with 1-tap `Use My Real Adherence` pill, dual-line `react-native-gifted-charts` projection graph, target dates & crash-diet / reality-gap cards)
    - `mobile/src/app/(tabs)/index.tsx` & `mobile/src/app/analytics.tsx` (`Goal Simulator` card on `Home` & `Simulator` header shortcut on `Analytics`)
    - `mobile/src/lib/api.ts` & `mobile/src/app/_layout.tsx` (45s default timeout, `Waking up server...` banner after 8s cold start, `EXPO_PUBLIC_API_URL` only with zero hardcoded LAN IPs)
  - Deployment Prep:
    - `backend/requirements.txt` (exact pinned dependencies matching `backend/pyproject.toml`)
    - `backend/render.yaml` (Render Python Web Service blueprint with `uvicorn app.main:app --host 0.0.0.0 --port $PORT` and `/health` check)
    - `mobile/app.json` (`BODYLOG AI`, `#0A0A0A` splash & adaptive icon background, Android package `com.bodylog.ai`)
    - `mobile/eas.json` (`preview` internal Android `.apk` build profile + `development` & `production` profiles)
