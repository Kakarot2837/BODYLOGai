import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { VisionReportSection } from '@/components/vision-report-section';
import type {
  FluctuationFlag,
  RealityEvaluateResponse,
  VisionReportDisplay,
} from '@/lib/api';
import { formatWeight, formatWeightDelta } from '@/lib/units';
import type { DataReliability, UnitSystem } from '@/types/database';

interface RealityCheckCardProps {
  reality: RealityEvaluateResponse | null;
  vision: VisionReportDisplay | null;
  targetWeek: number | null;
  unitSystem: UnitSystem;
  loading: boolean;
  runningVision: boolean;
  error: string | null;
  visionError: string | null;
  onRetry: () => void;
  onRunVision: () => void;
}

const RELIABILITY_STYLES: Record<
  DataReliability,
  { label: string; badgeClass: string; textClass: string }
> = {
  high: {
    label: 'High Reliability',
    badgeClass: 'border-emerald-800 bg-emerald-950/60',
    textClass: 'text-emerald-300',
  },
  medium: {
    label: 'Medium Reliability',
    badgeClass: 'border-amber-800 bg-amber-950/50',
    textClass: 'text-amber-300',
  },
  low: {
    label: 'Low Reliability',
    badgeClass: 'border-zinc-700 bg-zinc-800',
    textClass: 'text-zinc-300',
  },
};

const FLUCTUATION_META: Record<
  FluctuationFlag,
  { label: string; badgeClass: string; textClass: string }
> = {
  on_track: {
    label: 'On Track',
    badgeClass: 'border-emerald-800 bg-emerald-950/60',
    textClass: 'text-emerald-300',
  },
  acute_water_shift: {
    label: 'Acute Water Shift',
    badgeClass: 'border-sky-800 bg-sky-950/60',
    textClass: 'text-sky-300',
  },
  stagnation_watch: {
    label: 'Stagnation Watch',
    badgeClass: 'border-amber-800 bg-amber-950/60',
    textClass: 'text-amber-300',
  },
  off_pace: {
    label: 'Off Pace',
    badgeClass: 'border-red-900 bg-red-950/60',
    textClass: 'text-red-300',
  },
};

export function RealityCheckCard({
  reality,
  vision,
  targetWeek,
  unitSystem,
  loading,
  runningVision,
  error,
  visionError,
  onRetry,
  onRunVision,
}: RealityCheckCardProps) {
  const reliability = reality
    ? RELIABILITY_STYLES[reality.data_reliability]
    : null;
  const fluctuation = reality
    ? FLUCTUATION_META[reality.fluctuation_flag]
    : null;

  const varianceText = reality
    ? formatWeightDelta(reality.actual_weight_kg, reality.expected_weight_kg, unitSystem)
    : null;

  const maxBarWeight = reality
    ? Math.max(reality.actual_weight_kg, reality.expected_weight_kg, 1)
    : 1;
  const expectedBarPct = reality
    ? Math.max(15, Math.round((reality.expected_weight_kg / maxBarWeight) * 100))
    : 0;
  const actualBarPct = reality
    ? Math.max(15, Math.round((reality.actual_weight_kg / maxBarWeight) * 100))
    : 0;

  return (
    <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
          Reality Check
        </Text>
        {reliability ? (
          <View className={`rounded-full border px-2.5 py-1 ${reliability.badgeClass}`}>
            <Text className={`text-[11px] font-semibold ${reliability.textClass}`}>
              {reliability.label}
            </Text>
          </View>
        ) : null}
      </View>

      {loading && !reality && !error ? (
        <View className="py-4 items-center gap-2">
          <ActivityIndicator color="#FAFAFA" />
          <Text className="text-xs text-zinc-400">Evaluating logging consistency...</Text>
        </View>
      ) : error ? (
        <View className="rounded-xl border border-red-900/80 bg-red-950/50 p-4 gap-3">
          <Text className="text-sm text-red-200">{error}</Text>
          <Pressable
            onPress={onRetry}
            className="self-start rounded-lg bg-zinc-100 px-3.5 py-2 active:opacity-80">
            <Text className="text-xs font-semibold text-zinc-950">Retry Reality Check</Text>
          </Pressable>
        </View>
      ) : reality ? (
        <View className="gap-4">
          {/* Reality Score */}
          <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-2.5">
            <View className="flex-row items-baseline justify-between">
              <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Consistency Score
              </Text>
              <View className="flex-row items-baseline gap-1">
                <Text className="text-2xl font-bold text-zinc-50">
                  {reality.reality_score}
                </Text>
                <Text className="text-xs text-zinc-500">/ 100</Text>
              </View>
            </View>

            <View className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <View
                className="h-full rounded-full bg-zinc-100"
                style={{ width: `${reality.reality_score}%` }}
              />
            </View>

            <Text className="text-[11px] text-zinc-400">
              {reality.score_breakdown.workout_max && reality.score_breakdown.workout_max > 0
                ? `Weigh-ins ${reality.score_breakdown.weigh_in_points}/${reality.score_breakdown.weigh_in_max} · Photos ${reality.score_breakdown.photo_points}/${reality.score_breakdown.photo_max} · Train ${reality.score_breakdown.workout_points ?? 0}/${reality.score_breakdown.workout_max} · Diet ${reality.score_breakdown.diet_points ?? 0}/${reality.score_breakdown.diet_max ?? 25}`
                : `Weigh-ins ${reality.score_breakdown.weigh_in_points}/40 · Photos ${reality.score_breakdown.photo_points}/35 · Tape ${reality.score_breakdown.measurement_points}/25`}
            </Text>

            <Text className="text-[11px] italic text-zinc-500">
              Measures logging & check-in consistency—not your physical worth.
            </Text>
          </View>

          {/* Expected vs. Actual Weight */}
          <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Expected vs. Actual
              </Text>
              <Text className="text-xs font-semibold text-zinc-300">
                Variance: {varianceText}
              </Text>
            </View>

            <View className="gap-2">
              <View className="gap-1">
                <View className="flex-row justify-between">
                  <Text className="text-xs text-zinc-400">Expected</Text>
                  <Text className="text-xs font-semibold text-zinc-200">
                    {formatWeight(reality.expected_weight_kg, unitSystem)}
                  </Text>
                </View>
                <View className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <View
                    className="h-full rounded-full bg-zinc-500"
                    style={{ width: `${expectedBarPct}%` }}
                  />
                </View>
              </View>

              <View className="gap-1">
                <View className="flex-row justify-between">
                  <Text className="text-xs text-zinc-400">Actual</Text>
                  <Text className="text-xs font-semibold text-zinc-50">
                    {formatWeight(reality.actual_weight_kg, unitSystem)}
                  </Text>
                </View>
                <View className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <View
                    className="h-full rounded-full bg-zinc-100"
                    style={{ width: `${actualBarPct}%` }}
                  />
                </View>
              </View>
            </View>

            <Text className="text-[11px] text-zinc-500">
              {reality.elapsed_weeks.toFixed(1)} wk elapsed · 7d avg:{' '}
              {formatWeight(reality.rolling_7d_avg_kg, unitSystem)}
            </Text>
          </View>

          {/* Weight Fluctuation Explainer */}
          {fluctuation ? (
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Fluctuation Explainer
                </Text>
                <View className={`rounded-full border px-2.5 py-0.5 ${fluctuation.badgeClass}`}>
                  <Text className={`text-[11px] font-semibold ${fluctuation.textClass}`}>
                    {fluctuation.label}
                  </Text>
                </View>
              </View>
              <Text className="text-xs leading-5 text-zinc-300">
                {reality.fluctuation_explanation}
              </Text>
            </View>
          ) : null}

          {/* Slice 7: Gemini Vision BF%, Photo Consistency & Honest Feedback */}
          <VisionReportSection
            vision={vision}
            targetWeek={targetWeek}
            running={runningVision}
            error={visionError}
            onRun={onRunVision}
          />
        </View>
      ) : (
        <Text className="text-sm text-zinc-400">
          Log your first weight entry to generate your deterministic Reality Check.
        </Text>
      )}
    </View>
  );
}
