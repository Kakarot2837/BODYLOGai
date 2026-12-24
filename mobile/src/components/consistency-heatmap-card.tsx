import { ActivityIndicator, Text, View } from 'react-native';

import type { HeatmapResponse } from '@/lib/api';

interface ConsistencyHeatmapCardProps {
  heatmap: HeatmapResponse | null;
  loading: boolean;
  error: string | null;
}

const LEVEL_CLASS: Record<0 | 1 | 2 | 3, string> = {
  0: 'border-zinc-800 bg-zinc-950',
  1: 'border-emerald-900 bg-emerald-950',
  2: 'border-emerald-600 bg-emerald-700',
  3: 'border-emerald-300 bg-emerald-400',
};

export function ConsistencyHeatmapCard({
  heatmap,
  loading,
  error,
}: ConsistencyHeatmapCardProps) {
  const weeks: NonNullable<HeatmapResponse['days']>[] = [];
  if (heatmap?.days) {
    for (let i = 0; i < heatmap.days.length; i += 7) {
      weeks.push(heatmap.days.slice(i, i + 7));
    }
  }

  return (
    <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
      <View className="flex-row items-center justify-between gap-2">
        <View className="gap-0.5">
          <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            Consistency Heatmap
          </Text>
          <Text className="text-[11px] text-zinc-500">
            Last 5 weeks (training + food + water)
          </Text>
        </View>
        {heatmap ? (
          <Text className="text-xs font-semibold text-zinc-200">
            {heatmap.active_days}/{heatmap.total_days}d active
          </Text>
        ) : null}
      </View>

      {loading && !heatmap ? (
        <View className="py-4 items-center">
          <ActivityIndicator color="#FAFAFA" />
        </View>
      ) : error ? (
        <Text className="text-xs text-zinc-400">{error}</Text>
      ) : heatmap ? (
        <View className="gap-3">
          <View className="gap-1.5">
            {weeks.map((weekRow, wIdx) => (
              <View key={wIdx} className="flex-row gap-1.5">
                {weekRow.map((day) => (
                  <View
                    key={day.date}
                    className={`flex-1 rounded-md border ${LEVEL_CLASS[day.level]}`}
                    style={{ aspectRatio: 1 }}
                  />
                ))}
              </View>
            ))}
          </View>

          <View className="flex-row items-center justify-between">
            <Text className="text-[11px] text-zinc-400">
              Trained {heatmap.trained_days}d · Diet logged {heatmap.food_logged_days}d
            </Text>
            <View className="flex-row items-center gap-1">
              <Text className="text-[10px] text-zinc-500">Less</Text>
              {([0, 1, 2, 3] as const).map((lvl) => (
                <View
                  key={lvl}
                  className={`h-2.5 w-2.5 rounded-sm border ${LEVEL_CLASS[lvl]}`}
                />
              ))}
              <Text className="text-[10px] text-zinc-500">More</Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}
