import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import type { VisionReportDisplay } from '@/lib/api';
import type { DataReliability, PhotoConsistencyStatus } from '@/types/database';

interface VisionReportSectionProps {
  vision: VisionReportDisplay | null;
  targetWeek: number | null;
  running: boolean;
  error: string | null;
  onRun: () => void;
}

const CONFIDENCE_STYLES: Record<
  DataReliability,
  { label: string; badgeClass: string; textClass: string }
> = {
  high: {
    label: 'High Confidence',
    badgeClass: 'border-emerald-800 bg-emerald-950/60',
    textClass: 'text-emerald-300',
  },
  medium: {
    label: 'Medium Confidence',
    badgeClass: 'border-amber-800 bg-amber-950/50',
    textClass: 'text-amber-300',
  },
  low: {
    label: 'Low Confidence',
    badgeClass: 'border-zinc-700 bg-zinc-800',
    textClass: 'text-zinc-300',
  },
};

function getConsistencyStyle(
  status: PhotoConsistencyStatus,
  weekNumber: number
): { label: string; boxClass: string; badgeClass: string; textClass: string } {
  switch (status) {
    case 'consistent':
      return {
        label: 'Consistent',
        boxClass: 'border-emerald-900/70 bg-emerald-950/40',
        badgeClass: 'border-emerald-800 bg-emerald-950/80',
        textClass: 'text-emerald-300',
      };
    case 'warning':
      return {
        label: 'Lighting / Distance Warning',
        boxClass: 'border-amber-900/70 bg-amber-950/40',
        badgeClass: 'border-amber-800 bg-amber-950/80',
        textClass: 'text-amber-300',
      };
    default:
      return {
        label: `Week ${weekNumber} Baseline`,
        boxClass: 'border-zinc-800 bg-zinc-950',
        badgeClass: 'border-zinc-700 bg-zinc-800',
        textClass: 'text-zinc-300',
      };
  }
}

export function VisionReportSection({
  vision,
  targetWeek,
  running,
  error,
  onRun,
}: VisionReportSectionProps) {
  const confidence = vision ? CONFIDENCE_STYLES[vision.bf_confidence] : null;
  const consistency = vision
    ? getConsistencyStyle(vision.photo_consistency_status, vision.week_number)
    : null;

  return (
    <View className="gap-3">
      {vision ? (
        <View className="gap-3">
          {/* 1. Estimated Body Fat Range */}
          <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-2.5">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Estimated Body Fat (Wk {vision.week_number})
              </Text>
              {confidence ? (
                <View className={`rounded-full border px-2.5 py-0.5 ${confidence.badgeClass}`}>
                  <Text className={`text-[11px] font-semibold ${confidence.textClass}`}>
                    {confidence.label}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text className="text-3xl font-bold tracking-tight text-zinc-50">
              {vision.bf_min_pct.toFixed(1)}–{vision.bf_max_pct.toFixed(1)}%
            </Text>

            <Text className="text-[11px] italic text-zinc-500">
              Visual estimate only—not a DEXA scan.
            </Text>

            {vision.bf_visual_cues.length > 0 ? (
              <View className="gap-1 pt-1 border-t border-zinc-800/80">
                {vision.bf_visual_cues.map((cue, idx) => (
                  <Text key={idx} className="text-xs text-zinc-300">
                    • {cue}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>

          {/* 2. Photo Consistency Banner */}
          {consistency ? (
            <View className={`rounded-xl border p-4 gap-2 ${consistency.boxClass}`}>
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Photo Consistency
                </Text>
                <View className={`rounded-full border px-2.5 py-0.5 ${consistency.badgeClass}`}>
                  <Text className={`text-[11px] font-semibold ${consistency.textClass}`}>
                    {consistency.label}
                  </Text>
                </View>
              </View>
              <Text className="text-xs leading-5 text-zinc-200">
                {vision.photo_consistency_notes}
              </Text>
            </View>
          ) : null}

          {/* 3. Honest Weekly Feedback Card */}
          <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-3">
            <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Honest Weekly Feedback
            </Text>
            <Text className="text-sm leading-5 text-zinc-100">
              {vision.honest_feedback}
            </Text>

            {vision.next_week_actions.length > 0 ? (
              <View className="gap-1.5 border-t border-zinc-800 pt-3">
                <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Next Week Actions
                </Text>
                {vision.next_week_actions.map((action, idx) => (
                  <Text key={idx} className="text-xs leading-5 text-zinc-300">
                    • {action}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      ) : (
        <View className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 p-4 gap-1">
          <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            AI Vision Body-Fat % & Honest Feedback
          </Text>
          <Text className="text-xs text-zinc-500">
            Run the weekly check{targetWeek ? ` for Week ${targetWeek}` : ''} to estimate a conservative BF% range, verify photo consistency, and get blunt coaching.
          </Text>
        </View>
      )}

      {error ? (
        <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
          <Text className="text-xs text-red-200">{error}</Text>
        </View>
      ) : null}

      <Pressable
        onPress={onRun}
        disabled={running}
        className="flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3.5 px-4 active:opacity-80 disabled:opacity-50">
        {running ? (
          <>
            <ActivityIndicator size="small" color="#09090B" />
            <Text className="text-sm font-semibold text-zinc-950">
              Analyzing with Gemini Vision...
            </Text>
          </>
        ) : (
          <>
            <Ionicons name="sparkles-outline" size={16} color="#09090B" />
            <Text className="text-sm font-semibold text-zinc-950">
              {vision ? 'Re-run Weekly Reality Check' : 'Run Weekly Reality Check'}
            </Text>
          </>
        )}
      </Pressable>
    </View>
  );
}
