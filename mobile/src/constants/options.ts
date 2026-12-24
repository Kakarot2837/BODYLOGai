import type {
  ActivityLevel,
  DietPref,
  FitnessGoal,
  Gender,
  TrainingEnv,
  UnitSystem,
} from '@/types/database';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

export const UNIT_OPTIONS: SelectOption<UnitSystem>[] = [
  { value: 'metric', label: 'Metric (kg / cm)' },
  { value: 'imperial', label: 'Imperial (lbs / in)' },
];

export const GENDER_OPTIONS: SelectOption<Gender>[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

export const ACTIVITY_OPTIONS: SelectOption<ActivityLevel>[] = [
  { value: 'sedentary', label: 'Sedentary', description: 'Desk job, little to no exercise' },
  { value: 'light', label: 'Light', description: '1-3 workouts or light activity / week' },
  { value: 'moderate', label: 'Moderate', description: '3-5 moderate sessions / week' },
  { value: 'active', label: 'Active', description: '6-7 hard training days / week' },
  { value: 'very_active', label: 'Very Active', description: 'Physical job or 2x daily training' },
];

export const GOAL_OPTIONS: SelectOption<FitnessGoal>[] = [
  { value: 'lose_fat', label: 'Lose Fat' },
  { value: 'maintain', label: 'Maintain' },
  { value: 'lean_bulk', label: 'Lean Bulk' },
];

export const TRAINING_ENV_OPTIONS: SelectOption<TrainingEnv>[] = [
  { value: 'gym', label: 'Gym' },
  { value: 'home', label: 'Home' },
  { value: 'calisthenics', label: 'Calisthenics' },
];

export const DIET_PREF_OPTIONS: SelectOption<DietPref>[] = [
  { value: 'non_veg', label: 'Non-Veg' },
  { value: 'veg', label: 'Veg' },
];

export function getOptionLabel<T extends string>(
  options: SelectOption<T>[],
  value: T
): string {
  return options.find((item) => item.value === value)?.label ?? value;
}
