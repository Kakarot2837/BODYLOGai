import { Platform } from 'react-native';

import type {
  ActivityLevel,
  BloodMarkerKey,
  BloodMarkerStatus,
  DataReliability,
  DietPref,
  ExperienceLevel,
  FitnessGoal,
  Gender,
  InjuryBodyPart,
  InjuryStatus,
  MealType,
  PhotoConsistencyStatus,
  PhotoPose,
  PlannedMeal,
  WorkoutDayPlan,
  WorkoutEnvironment,
  WeeklyRealityReport,
} from '@/types/database';

export interface MetricsCalculateRequest {
  weight_kg: number;
  height_cm: number;
  age: number;
  gender: Gender;
  activity_level: ActivityLevel;
}

export interface MetricsCalculateResponse {
  bmr: number;
  tdee: number;
  cut_calories: number;
  lean_bulk_calories: number;
}

export interface RealityBodyLogInput {
  logged_at: string;
  weight_kg: number;
  waist_cm?: number | null;
  chest_cm?: number | null;
  arms_cm?: number | null;
  shoulders_cm?: number | null;
  thighs_cm?: number | null;
  hips_cm?: number | null;
}

export interface RealityWeeklyPhotoInput {
  week_number: number;
  pose: PhotoPose;
  taken_at?: string | null;
}

export interface RealityEvaluateRequest {
  fitness_goal: FitnessGoal;
  body_logs: RealityBodyLogInput[];
  weekly_photos: RealityWeeklyPhotoInput[];
  current_week_number?: number;
  workout_sessions_7d?: number;
  planned_workouts_per_week?: number;
  diet_days_logged_7d?: number;
  avg_daily_calories_7d?: number;
  target_calories?: number;
}

export type FluctuationFlag =
  | 'acute_water_shift'
  | 'stagnation_watch'
  | 'on_track'
  | 'off_pace';

export interface RealityScoreBreakdown {
  weigh_in_points: number;
  weigh_in_max: number;
  weigh_ins_7d: number;
  photo_points: number;
  photo_max: number;
  photos_current_week: number;
  target_week: number;
  measurement_points: number;
  measurement_max: number;
  has_recent_measurement: boolean;
  workout_points?: number;
  workout_max?: number;
  diet_points?: number;
  diet_max?: number;
  summary: string;
}

export interface RealityEvaluateResponse {
  week_number: number;
  baseline_weight_kg: number;
  actual_weight_kg: number;
  expected_weight_kg: number;
  weight_delta_kg: number;
  variance_kg: number;
  elapsed_weeks: number;
  rolling_7d_avg_kg: number;
  reality_score: number;
  data_reliability: DataReliability;
  score_breakdown: RealityScoreBreakdown;
  fluctuation_flag: FluctuationFlag;
  fluctuation_explanation: string;
}

export interface AnalyzePhotoInput {
  pose: PhotoPose;
  week_number: number;
  signed_url: string;
}

export interface RealityAnalyzeWeekRequest {
  week_number: number;
  fitness_goal: FitnessGoal;
  gender: Gender;
  age: number;
  height_cm: number;
  actual_weight_kg: number;
  expected_weight_kg: number;
  weight_delta_kg: number;
  variance_kg: number;
  reality_score: number;
  data_reliability: DataReliability;
  fluctuation_flag: string;
  fluctuation_explanation: string;
  current_photos: AnalyzePhotoInput[];
  previous_photos: AnalyzePhotoInput[];
}

export interface VisionReportDisplay {
  week_number: number;
  bf_min_pct: number;
  bf_max_pct: number;
  bf_confidence: DataReliability;
  bf_visual_cues: string[];
  photo_consistency_status: PhotoConsistencyStatus;
  photo_consistency_notes: string;
  honest_feedback: string;
  next_week_actions: string[];
}

export interface RealityAnalyzeWeekResponse extends VisionReportDisplay {
  model_used: string;
  saved_to_db: boolean;
}

const DEFAULT_TIMEOUT_MS = 60000;
const COLD_START_NOTICE_MS = 8000;
const AI_TIMEOUT_MS = 90000;

export function getMissingPublicEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.EXPO_PUBLIC_SUPABASE_URL?.trim()) {
    missing.push('EXPO_PUBLIC_SUPABASE_URL');
  }
  if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim()) {
    missing.push('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  }
  if (!process.env.EXPO_PUBLIC_API_URL?.trim()) {
    missing.push('EXPO_PUBLIC_API_URL');
  }
  return missing;
}

type WakeListener = (waking: boolean) => void;
const wakeListeners = new Set<WakeListener>();
let activeSlowRequests = 0;

function notifyWakeListeners() {
  const isWaking = activeSlowRequests > 0;
  wakeListeners.forEach((listener) => listener(isWaking));
}

export function subscribeServerWakeStatus(listener: WakeListener): () => void {
  wakeListeners.add(listener);
  listener(activeSlowRequests > 0);
  return () => {
    wakeListeners.delete(listener);
  };
}

class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

export function getApiBaseUrl(): string {
  const url = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (!url) {
    throw new Error(
      'EXPO_PUBLIC_API_URL is not configured in mobile/.env.'
    );
  }
  return url.replace(/\/+$/, '');
}

function isNetworkConnectionError(err: Error): boolean {
  return /network request failed|failed to fetch|networkerror|could not connect|econnrefused|econnreset|etimedout|socket/i.test(
    err.message
  );
}

async function parseApiErrorText(status: number, statusText: string, raw: string): Promise<string> {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { detail?: unknown; message?: unknown };
      if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
        return `${parsed.detail} (HTTP ${status})`;
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return `${parsed.message} (HTTP ${status})`;
      }
    } catch {
      // Not JSON; fall through to raw text
    }
    return `Server error (${status}): ${raw}`;
  }
  return `Server error (${status}): ${statusText || 'Request failed'}`;
}

async function parseApiError(response: Response): Promise<string> {
  const raw = await response.text();
  return parseApiErrorText(response.status, response.statusText, raw);
}

async function requestJson<TRes>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: string },
  options?: { timeoutMs?: number; accessToken?: string | null }
): Promise<TRes> {
  const baseUrl = getApiBaseUrl();
  const endpoint = `${baseUrl}${path}`;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let didTimeout = false;
  let markedSlow = false;
  const slowTimerId = setTimeout(() => {
    markedSlow = true;
    activeSlowRequests += 1;
    notifyWakeListeners();
  }, COLD_START_NOTICE_MS);
  const timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  const headers: Record<string, string> = {};
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  try {
    const response = await fetch(endpoint, {
      method: init.method,
      headers,
      body: init.body,
      signal: controller.signal,
    });

    if (!response.ok) {
      const message = await parseApiError(response);
      throw new ApiHttpError(response.status, message);
    }

    return (await response.json()) as TRes;
  } catch (err) {
    if (err instanceof ApiHttpError) {
      throw err;
    }
    if (
      didTimeout ||
      (err instanceof Error &&
        (err.name === 'AbortError' || /abort|cancel/i.test(err.message)))
    ) {
      const seconds = Math.round(timeoutMs / 1000);
      throw new Error(
        `Server took too long to respond (${seconds}s timeout) at ${baseUrl}. If on a free cloud tier, it may still be waking up—tap Retry.`
      );
    }
    if (err instanceof Error && isNetworkConnectionError(err)) {
      throw new Error(`Cannot reach ${baseUrl}: ${err.message}`);
    }
    throw err;
  } finally {
    clearTimeout(slowTimerId);
    clearTimeout(timeoutId);
    if (markedSlow) {
      activeSlowRequests = Math.max(0, activeSlowRequests - 1);
      notifyWakeListeners();
    }
  }
}

function postJson<TReq, TRes>(
  path: string,
  payload: TReq,
  options?: { timeoutMs?: number; accessToken?: string | null }
): Promise<TRes> {
  return requestJson<TRes>(
    path,
    { method: 'POST', body: JSON.stringify(payload) },
    options
  );
}

function getJson<TRes>(
  path: string,
  options?: { timeoutMs?: number; accessToken?: string | null }
): Promise<TRes> {
  return requestJson<TRes>(path, { method: 'GET' }, options);
}

export function calculateMetrics(
  payload: MetricsCalculateRequest
): Promise<MetricsCalculateResponse> {
  return postJson<MetricsCalculateRequest, MetricsCalculateResponse>(
    '/api/metrics/calculate',
    payload
  );
}

export function evaluateRealityMetrics(
  payload: RealityEvaluateRequest
): Promise<RealityEvaluateResponse> {
  return postJson<RealityEvaluateRequest, RealityEvaluateResponse>(
    '/api/reality/evaluate-metrics',
    payload
  );
}

export function analyzeWeekReality(
  payload: RealityAnalyzeWeekRequest,
  accessToken?: string | null
): Promise<RealityAnalyzeWeekResponse> {
  return postJson<RealityAnalyzeWeekRequest, RealityAnalyzeWeekResponse>(
    '/api/reality/analyze-week',
    payload,
    { timeoutMs: AI_TIMEOUT_MS, accessToken }
  );
}

export interface ActiveInjuryInput {
  body_part: InjuryBodyPart;
  injury_label: string;
  pain_level: number;
  status: InjuryStatus;
  movement_limitations: string;
}

export interface WorkoutGenerateRequest {
  environment: WorkoutEnvironment;
  level: ExperienceLevel;
  days_per_week: number;
  fitness_goal: FitnessGoal;
  active_injuries?: ActiveInjuryInput[];
}

export interface WorkoutGenerateResponse {
  plan_name: string;
  split_summary: string;
  days: WorkoutDayPlan[];
  environment: WorkoutEnvironment;
  level: ExperienceLevel;
  days_per_week: number;
  model_used: string;
}

export interface WorkoutSetInput {
  session_id: string;
  set_number: number;
  reps: number;
  weight_kg: number;
  logged_at: string;
}

export interface ProgressiveOverloadRequest {
  exercise_name: string;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  past_sets: WorkoutSetInput[];
  current_session_sets: WorkoutSetInput[];
}

export type OverloadStatus =
  | 'baseline'
  | 'increase_weight'
  | 'increase_reps'
  | 'hold_weight';

export interface ProgressiveOverloadResponse {
  exercise_name: string;
  status: OverloadStatus;
  recommended_weight_kg: number | null;
  recommended_reps: number;
  recommendation: string;
  previous_best_weight_kg: number | null;
  previous_best_e1rm_kg: number | null;
  previous_best_reps: number | null;
  current_set_pr_flags: boolean[];
  any_new_pr: boolean;
}

export function generateWorkoutPlan(
  payload: WorkoutGenerateRequest
): Promise<WorkoutGenerateResponse> {
  return postJson<WorkoutGenerateRequest, WorkoutGenerateResponse>(
    '/api/workouts/generate',
    payload,
    { timeoutMs: AI_TIMEOUT_MS }
  );
}

export function evaluateProgressiveOverload(
  payload: ProgressiveOverloadRequest
): Promise<ProgressiveOverloadResponse> {
  return postJson<ProgressiveOverloadRequest, ProgressiveOverloadResponse>(
    '/api/workouts/progressive-overload',
    payload
  );
}

export interface IndianFoodItem {
  id: string;
  name: string;
  category: string;
  serving_desc: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  is_veg: boolean;
}

export interface DietGenerateRequest {
  diet_pref: DietPref;
  budget_mode: boolean;
  target_calories: number;
  weight_kg: number;
  fitness_goal: FitnessGoal;
  lab_priorities?: string[];
}

export interface DietGenerateResponse {
  target_calories: number;
  target_protein_g: number;
  target_carbs_g: number;
  target_fat_g: number;
  target_fibre_g: number;
  plan_title: string;
  diet_pref: DietPref;
  budget_mode: boolean;
  meals: PlannedMeal[];
  planned_totals: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fibre_g: number;
  };
  model_used: string;
}

export interface FoodPhotoAnalyzeResponse {
  meal_summary: string;
  quantity_desc: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  disclaimer: string;
  model_used: string;
}

export interface BarcodeLookupResponse {
  found: boolean;
  code: string;
  product_name: string | null;
  serving_desc: string | null;
  calories: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  message: string;
}

export interface HeatmapDay {
  date: string;
  trained: boolean;
  logged_food: boolean;
  water_ml: number;
  water_met: boolean;
  level: 0 | 1 | 2 | 3;
}

export interface HeatmapResponse {
  days: HeatmapDay[];
  total_days: number;
  active_days: number;
  trained_days: number;
  food_logged_days: number;
  water_target_ml: number;
}

export function searchIndianFoods(query: string): Promise<IndianFoodItem[]> {
  return getJson<IndianFoodItem[]>(
    `/api/nutrition/foods?q=${encodeURIComponent(query.trim())}`
  );
}

export function generateDietPlan(
  payload: DietGenerateRequest
): Promise<DietGenerateResponse> {
  return postJson<DietGenerateRequest, DietGenerateResponse>(
    '/api/nutrition/generate-diet',
    payload,
    { timeoutMs: AI_TIMEOUT_MS }
  );
}

export function analyzeFoodPhoto(
  imageBase64: string,
  mealType: MealType
): Promise<FoodPhotoAnalyzeResponse> {
  return postJson<{ image_base64: string; meal_type: MealType }, FoodPhotoAnalyzeResponse>(
    '/api/nutrition/analyze-food-photo',
    { image_base64: imageBase64, meal_type: mealType },
    { timeoutMs: AI_TIMEOUT_MS }
  );
}

export function lookupBarcode(code: string): Promise<BarcodeLookupResponse> {
  return getJson<BarcodeLookupResponse>(
    `/api/nutrition/barcode/${encodeURIComponent(code.trim())}`
  );
}

export function fetchConsistencyHeatmap(
  accessToken: string | null
): Promise<HeatmapResponse> {
  return getJson<HeatmapResponse>('/api/analytics/heatmap', { accessToken });
}

export interface RestrictedMovementRule {
  pattern: string;
  reason: string;
  safe_swap: string;
}

export interface RehabDrill {
  name: string;
  dosage: string;
  focus: string;
}

export interface InjuryProtocol {
  id: string;
  body_part: InjuryBodyPart;
  injury_label: string;
  summary: string;
  restricted_movements: RestrictedMovementRule[];
  safe_alternatives: string[];
  rehab_and_core_mobility: RehabDrill[];
  return_to_training_checklist: string[];
  red_flags: string[];
}

export interface InjuryProtocolsResponse {
  disclaimer: string;
  lock_pain_threshold: number;
  red_flag_pain_threshold: number;
  protocols: InjuryProtocol[];
}

export type ExerciseRiskLevel = 'safe' | 'caution' | 'locked';

export interface ExerciseSafetyResult {
  day_number: number;
  exercise_name: string;
  risk_level: ExerciseRiskLevel;
  locked: boolean;
  matched_body_part: InjuryBodyPart | null;
  matched_injury_label: string | null;
  pain_level: number | null;
  reason: string | null;
  safe_alternative: string | null;
}

export interface FilterWorkoutRequest {
  active_injuries: ActiveInjuryInput[];
  days: {
    day_number: number;
    day_name: string;
    exercises: { exercise_name: string; swap_alternative?: string }[];
  }[];
}

export interface FilterWorkoutResponse {
  disclaimer: string;
  red_flag_triggered: boolean;
  red_flag_message: string | null;
  red_flag_items: string[];
  results: ExerciseSafetyResult[];
  locked_count: number;
  caution_count: number;
}

export function fetchInjuryProtocols(): Promise<InjuryProtocolsResponse> {
  return getJson<InjuryProtocolsResponse>('/api/injuries/protocols');
}

export function filterWorkoutForInjuries(
  payload: FilterWorkoutRequest
): Promise<FilterWorkoutResponse> {
  return postJson<FilterWorkoutRequest, FilterWorkoutResponse>(
    '/api/injuries/filter-workout',
    payload
  );
}

export interface ClassifiedBloodMarker {
  marker_key: BloodMarkerKey;
  display_name: string;
  value: number;
  unit: string;
  ref_min: number | null;
  ref_max: number | null;
  reference_source: 'lab_printed' | 'general_reference';
  status: BloodMarkerStatus;
}

export interface BloodFoodSuggestion {
  marker_key: BloodMarkerKey;
  title: string;
  indian_foods: string[];
  practical_note: string;
}

export type RecommendationCategory =
  | 'targeted_nutrient'
  | 'supportive_recovery'
  | 'maintenance';

export interface BloodNutritionRecommendation {
  category: RecommendationCategory;
  triggered_by: string[];
  title: string;
  why_it_matters: string;
  indian_foods: string[];
  avoid_or_watch: string[];
}

export interface BloodAnalyzeResponse {
  disclaimer: string;
  report_date: string;
  lab_name: string | null;
  markers: ClassifiedBloodMarker[];
  summary_notes: string;
  food_suggestions: BloodFoodSuggestion[];
  nutrition_recommendations: BloodNutritionRecommendation[];
  doctor_prep_questions: string[];
  model_used: string;
}

export interface MarkerTrendPoint {
  report_id: string;
  recorded_at: string;
  value: number;
  unit: string;
  ref_min: number | null;
  ref_max: number | null;
  status: BloodMarkerStatus;
}

export interface MarkerTrendSeries {
  marker_key: BloodMarkerKey;
  display_name: string;
  unit: string;
  latest_value: number;
  latest_status: BloodMarkerStatus;
  delta_from_previous: number | null;
  points: MarkerTrendPoint[];
}

export interface BloodTrendsResponse {
  disclaimer: string;
  series: MarkerTrendSeries[];
}

function uploadMultipartWithXhr<TRes>(
  endpoint: string,
  baseUrl: string,
  formData: FormData,
  timeoutMs: number
): Promise<TRes> {
  return new Promise<TRes>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.timeout = timeoutMs;

    xhr.onload = () => {
      const raw = xhr.responseText ?? '';
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(raw) as TRes);
        } catch {
          reject(new Error('Invalid JSON response from server.'));
        }
        return;
      }
      void parseApiErrorText(xhr.status, xhr.statusText || '', raw).then((msg) =>
        reject(new ApiHttpError(xhr.status, msg))
      );
    };

    xhr.onerror = () => {
      reject(
        new Error(
          `Cannot reach ${baseUrl}. Confirm uvicorn is running with "--host 0.0.0.0 --port 8000" and your phone is on the same Wi-Fi.`
        )
      );
    };

    xhr.ontimeout = () => {
      const seconds = Math.round(timeoutMs / 1000);
      reject(
        new Error(
          `Cannot reach ${baseUrl} (request timed out after ${seconds}s). Confirm uvicorn is running with "--host 0.0.0.0 --port 8000".`
        )
      );
    };

    xhr.send(formData);
  });
}

export async function analyzeBloodReport(params: {
  uri: string;
  fileName: string;
  mimeType: string;
  dietPref: DietPref;
}): Promise<BloodAnalyzeResponse> {
  const baseUrl = getApiBaseUrl();
  const endpoint = `${baseUrl}/api/blood/analyze`;
  const safeName = params.fileName?.trim() || 'blood_report.pdf';
  const safeMimeType =
    params.mimeType?.trim() ||
    (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

  const formData = new FormData();
  if (Platform.OS === 'web') {
    const blob = await (await fetch(params.uri)).blob();
    formData.append('file', blob, safeName);
    formData.append('diet_pref', String(params.dietPref));

    const controller = new AbortController();
    let didTimeout = false;
    const timeoutId = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, AI_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      if (!response.ok) {
        const message = await parseApiError(response);
        throw new ApiHttpError(response.status, message);
      }
      return (await response.json()) as BloodAnalyzeResponse;
    } catch (err) {
      if (err instanceof ApiHttpError) throw err;
      if (
        didTimeout ||
        (err instanceof Error &&
          (err.name === 'AbortError' || /abort|cancel/i.test(err.message)))
      ) {
        throw new Error(
          `Cannot reach ${baseUrl} (request timed out after 90s).`
        );
      }
      if (err instanceof Error && isNetworkConnectionError(err)) {
        throw new Error(`Cannot reach ${baseUrl}: ${err.message}`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // React Native native path: use XMLHttpRequest (RCTNetworking) because Expo SDK 58's
  // winter fetch polyfill rejects `{ uri, name, type }` FormData parts on Android/iOS.
  formData.append('file', {
    uri: params.uri,
    name: safeName,
    type: safeMimeType,
  } as unknown as Blob);
  formData.append('diet_pref', String(params.dietPref));

  return uploadMultipartWithXhr<BloodAnalyzeResponse>(
    endpoint,
    baseUrl,
    formData,
    AI_TIMEOUT_MS
  );
}

export function fetchBloodTrends(
  accessToken: string | null
): Promise<BloodTrendsResponse> {
  return getJson<BloodTrendsResponse>('/api/blood/trends', { accessToken });
}

export type AnalyticsRangeKey = '30d' | '90d' | 'all';

export interface AnalyticsWeightPoint {
  date: string;
  label: string;
  weight_kg: number;
  rolling_7d_avg_kg: number;
}

export interface AnalyticsWaistPoint {
  date: string;
  label: string;
  waist_cm: number;
}

export interface AnalyticsBodyFatPoint {
  week_number: number;
  label: string;
  date: string;
  bf_min_pct: number;
  bf_max_pct: number;
  bf_midpoint_pct: number;
}

export interface AnalyticsWeeklyVolumePoint {
  week_start: string;
  label: string;
  total_volume_kg: number;
  sessions_count: number;
}

export interface AnalyticsLift1RMPoint {
  date: string;
  label: string;
  best_weight_kg: number;
  best_reps: number;
  estimated_1rm_kg: number;
  is_pr: boolean;
}

export interface AnalyticsLiftProgression {
  exercise_name: string;
  total_sets: number;
  best_e1rm_kg: number;
  delta_e1rm_kg: number | null;
  points: AnalyticsLift1RMPoint[];
}

export interface AnalyticsNutritionPoint {
  date: string;
  label: string;
  calories: number;
  protein_g: number;
}

export interface AnalyticsRealityScorePoint {
  week_number: number;
  label: string;
  date: string;
  reality_score: number;
}

export interface AnalyticsTrendVerdict {
  status: 'on_pace' | 'slow_or_flat' | 'off_pace' | 'insufficient_data';
  headline: string;
  detail: string;
}

export interface AnalyticsTrendsResponse {
  range: AnalyticsRangeKey;
  fitness_goal: string;
  is_weekly_aggregated: boolean;
  trend_verdict: AnalyticsTrendVerdict;
  latest_weight_kg: number | null;
  weight_change_kg: number | null;
  weekly_rate_kg: number | null;
  latest_waist_cm: number | null;
  waist_change_cm: number | null;
  weight_series: AnalyticsWeightPoint[];
  waist_series: AnalyticsWaistPoint[];
  body_fat_series: AnalyticsBodyFatPoint[];
  weekly_volume_series: AnalyticsWeeklyVolumePoint[];
  lift_progressions: AnalyticsLiftProgression[];
  nutrition_series: AnalyticsNutritionPoint[];
  target_calories: number | null;
  target_protein_g: number | null;
  avg_calories: number | null;
  avg_protein_g: number | null;
  nutrition_adherence_pct: number | null;
  nutrition_days_logged: number;
  reality_score_series: AnalyticsRealityScorePoint[];
}

export function fetchAnalyticsTrends(
  range: AnalyticsRangeKey,
  accessToken: string | null
): Promise<AnalyticsTrendsResponse> {
  return getJson<AnalyticsTrendsResponse>(
    `/api/analytics/trends?range=${encodeURIComponent(range)}`,
    { accessToken }
  );
}

export interface CoachChatRequest {
  thread_id?: string | null;
  message: string;
}

export interface CoachChatResponse {
  thread_id: string;
  thread_title: string;
  message_id: string;
  reply: string;
  context_badges: string[];
  model_used: string;
}

export interface CoachThreadDto {
  id: string;
  title: string;
  last_interaction_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CoachMessageDto {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  context_badges: string[] | null;
  created_at: string;
}

export function sendCoachMessage(
  payload: CoachChatRequest,
  accessToken: string | null
): Promise<CoachChatResponse> {
  return postJson<CoachChatRequest, CoachChatResponse>(
    '/api/coach/chat',
    payload,
    { timeoutMs: AI_TIMEOUT_MS, accessToken }
  );
}

export function fetchCoachThreads(
  accessToken: string | null
): Promise<{ threads: CoachThreadDto[] }> {
  return getJson<{ threads: CoachThreadDto[] }>('/api/coach/threads', {
    accessToken,
  });
}

export function fetchCoachThreadMessages(
  threadId: string,
  accessToken: string | null
): Promise<{ thread_id: string; messages: CoachMessageDto[] }> {
  return getJson<{ thread_id: string; messages: CoachMessageDto[] }>(
    `/api/coach/threads/${encodeURIComponent(threadId)}/messages`,
    { accessToken }
  );
}

export interface SimulatorProjectRequest {
  current_weight_kg: number;
  tdee_kcal: number;
  gender: Gender;
  current_bf_pct?: number | null;
  target_weight_kg?: number | null;
  target_bf_pct?: number | null;
  daily_calorie_delta: number;
  adherence_pct: number;
}

export interface SimulatorWeekPoint {
  week: number;
  label: string;
  date: string;
  locked_weight_kg: number;
  reality_weight_kg: number;
}

export interface SimulatorProjectResponse {
  current_weight_kg: number;
  implied_target_weight_kg: number;
  current_bf_pct_used: number | null;
  target_bf_pct: number | null;
  bf_baseline_assumed: boolean;
  tdee_kcal: number;
  target_daily_calories: number;
  daily_calorie_delta: number;
  adherence_pct: number;
  locked_weekly_rate_kg: number;
  locked_weeks_to_goal: number | null;
  locked_target_date: string | null;
  reality_weekly_rate_kg: number;
  reality_weeks_to_goal: number | null;
  reality_target_date: string | null;
  weeks_delayed: number | null;
  crash_diet_warning: string | null;
  reality_gap_callout: string | null;
  direction_warning: string | null;
  points: SimulatorWeekPoint[];
}

export function projectGoalSimulation(
  payload: SimulatorProjectRequest
): Promise<SimulatorProjectResponse> {
  return postJson<SimulatorProjectRequest, SimulatorProjectResponse>(
    '/api/simulator/project',
    payload
  );
}

export function mapDbReportToVisionDisplay(
  row: WeeklyRealityReport | null
): VisionReportDisplay | null {
  if (
    !row ||
    row.bf_min_pct === null ||
    row.bf_max_pct === null ||
    !row.bf_confidence ||
    !row.photo_consistency_status ||
    !row.honest_feedback
  ) {
    return null;
  }

  let nextWeekActions: string[] = [];
  let bfVisualCues: string[] = [];

  if (Array.isArray(row.action_items)) {
    nextWeekActions = row.action_items.filter((x): x is string => typeof x === 'string');
  } else if (row.action_items && typeof row.action_items === 'object') {
    if (Array.isArray(row.action_items.next_week_actions)) {
      nextWeekActions = row.action_items.next_week_actions.filter(
        (x): x is string => typeof x === 'string'
      );
    }
    if (Array.isArray(row.action_items.bf_visual_cues)) {
      bfVisualCues = row.action_items.bf_visual_cues.filter(
        (x): x is string => typeof x === 'string'
      );
    }
  }

  return {
    week_number: row.week_number,
    bf_min_pct: Number(row.bf_min_pct),
    bf_max_pct: Number(row.bf_max_pct),
    bf_confidence: row.bf_confidence,
    bf_visual_cues: bfVisualCues,
    photo_consistency_status: row.photo_consistency_status,
    photo_consistency_notes: row.photo_consistency_notes ?? '',
    honest_feedback: row.honest_feedback,
    next_week_actions: nextWeekActions,
  };
}
