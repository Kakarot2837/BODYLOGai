export type Gender = 'male' | 'female';

export type ActivityLevel =
  | 'sedentary'
  | 'light'
  | 'moderate'
  | 'active'
  | 'very_active';

export type FitnessGoal = 'lose_fat' | 'maintain' | 'lean_bulk';

export type UnitSystem = 'metric' | 'imperial';

export type TrainingEnv = 'gym' | 'home' | 'calisthenics';

export type DietPref = 'veg' | 'non_veg';

export type PhotoPose = 'front' | 'side' | 'back';

export interface Profile {
  id: string;
  age: number;
  gender: Gender;
  height_cm: number;
  activity_level: ActivityLevel;
  fitness_goal: FitnessGoal;
  unit_system: UnitSystem;
  training_env: TrainingEnv;
  diet_pref: DietPref;
  created_at: string;
}

export interface ProfileInsert {
  id: string;
  age: number;
  gender: Gender;
  height_cm: number;
  activity_level: ActivityLevel;
  fitness_goal: FitnessGoal;
  unit_system: UnitSystem;
  training_env: TrainingEnv;
  diet_pref: DietPref;
}

export interface BodyLog {
  id: string;
  user_id: string;
  logged_at: string;
  weight_kg: number;
  waist_cm: number | null;
  chest_cm: number | null;
  arms_cm: number | null;
  shoulders_cm: number | null;
  thighs_cm: number | null;
  hips_cm: number | null;
}

export interface WeeklyPhoto {
  id: string;
  user_id: string;
  week_number: number;
  pose: PhotoPose;
  storage_path: string;
  taken_at: string;
}

export type DataReliability = 'low' | 'medium' | 'high';

export type PhotoConsistencyStatus = 'consistent' | 'warning' | 'baseline';

export interface WeeklyRealityReport {
  id: string;
  user_id: string;
  week_number: number;
  created_at: string;
  actual_weight_kg: number;
  expected_weight_kg: number;
  weight_delta_kg: number;
  variance_kg: number;
  reality_score: number;
  data_reliability: DataReliability;
  fluctuation_flag: string;
  fluctuation_explanation: string;
  bf_min_pct: number | null;
  bf_max_pct: number | null;
  bf_confidence: DataReliability | null;
  photo_consistency_status: PhotoConsistencyStatus | null;
  photo_consistency_notes: string | null;
  honest_feedback: string | null;
  action_items:
    | string[]
    | { next_week_actions?: string[]; bf_visual_cues?: string[] }
    | null;
}

export type WorkoutEnvironment =
  | 'gym'
  | 'home'
  | 'calisthenics'
  | 'dumbbell'
  | 'no_equipment';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface WorkoutExercisePlan {
  exercise_name: string;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  rest_seconds: number;
  swap_alternative: string;
  notes: string;
}

export interface WorkoutDayPlan {
  day_number: number;
  day_name: string;
  focus: string;
  exercises: WorkoutExercisePlan[];
}

export interface GeneratedWorkoutPlanJson {
  plan_name: string;
  split_summary: string;
  days: WorkoutDayPlan[];
}

export interface WorkoutPlan {
  id: string;
  user_id: string;
  name: string;
  environment: WorkoutEnvironment;
  level: ExperienceLevel;
  days_per_week: number;
  plan_json: GeneratedWorkoutPlanJson;
  is_active: boolean;
  created_at: string;
}

export type WorkoutSessionStatus = 'in_progress' | 'completed';

export interface WorkoutSession {
  id: string;
  user_id: string;
  plan_id: string | null;
  day_name: string;
  started_at: string;
  completed_at: string | null;
  status: WorkoutSessionStatus;
  total_volume_kg: number;
}

export interface WorkoutSet {
  id: string;
  session_id: string;
  user_id: string;
  exercise_name: string;
  set_number: number;
  reps: number;
  weight_kg: number;
  rpe: number | null;
  is_pr: boolean;
  logged_at: string;
}

export type MealType = 'breakfast' | 'lunch' | 'snack' | 'dinner';

export type FoodSource = 'database' | 'ai_photo' | 'barcode' | 'custom';

export interface MealOption {
  food_name: string;
  quantity_desc: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface PlannedMeal {
  meal_type: MealType;
  primary: MealOption;
  swap_option: MealOption;
  prep_note: string;
}

export interface DietPlanJson {
  plan_title: string;
  target_fibre_g?: number;
  meals: PlannedMeal[];
  planned_totals?: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fibre_g: number;
  };
}

export interface DietPlan {
  id: string;
  user_id: string;
  diet_pref: DietPref;
  budget_mode: boolean;
  target_calories: number;
  target_protein_g: number;
  target_carbs_g: number;
  target_fat_g: number;
  plan_json: DietPlanJson;
  is_active: boolean;
  created_at: string;
}

export interface FoodLog {
  id: string;
  user_id: string;
  logged_date: string;
  meal_type: MealType;
  food_name: string;
  quantity_desc: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  source: FoodSource;
  created_at: string;
}

export interface WaterLog {
  id: string;
  user_id: string;
  logged_date: string;
  amount_ml: number;
  created_at: string;
}

export type InjuryBodyPart =
  | 'shoulder'
  | 'lower_back'
  | 'knee'
  | 'wrist'
  | 'elbow'
  | 'ankle'
  | 'neck'
  | 'hip';

export type InjuryStatus = 'active' | 'recovering' | 'resolved';

export interface UserInjury {
  id: string;
  user_id: string;
  body_part: InjuryBodyPart;
  injury_label: string;
  pain_level: number;
  status: InjuryStatus;
  movement_limitations: string;
  started_at: string;
  updated_at: string;
}

export interface InjuryLog {
  id: string;
  injury_id: string;
  user_id: string;
  pain_level: number;
  mobility_score: number;
  notes: string;
  logged_at: string;
}

export type BloodMarkerKey = string;

export type BloodMarkerStatus = 'low' | 'normal' | 'high' | 'borderline';

export interface BloodReport {
  id: string;
  user_id: string;
  report_date: string;
  lab_name: string | null;
  storage_path: string;
  summary_notes: string;
  doctor_prep_questions: string[];
  created_at: string;
}

export interface BloodMarker {
  id: string;
  report_id: string;
  user_id: string;
  marker_key: BloodMarkerKey;
  display_name: string;
  value: number;
  unit: string;
  ref_min: number | null;
  ref_max: number | null;
  status: BloodMarkerStatus;
  recorded_at: string;
}

export interface CoachThread {
  id: string;
  user_id: string;
  title: string;
  last_interaction_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CoachMessage {
  id: string;
  thread_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  context_badges: string[] | null;
  created_at: string;
}
