import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { BarChart, LineChart } from 'react-native-gifted-charts';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  type AnalyticsRangeKey,
  type AnalyticsTrendsResponse,
  fetchAnalyticsTrends,
} from '@/lib/api';
import { cmToInches, kgToLbs } from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type { UnitSystem } from '@/types/database';

const RANGE_OPTIONS: { value: AnalyticsRangeKey; label: string }[] = [
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: 'all', label: 'ALL' },
];

type WeightChartMode = 'weight' | 'waist';
type NutritionChartMode = 'calories' | 'protein';

interface TooltipLineItem {
  value: number;
  label?: string;
  tooltipTitle?: string;
  tooltipValue?: string;
  tooltipSub?: string;
}

const SCREEN_WIDTH = Dimensions.get('window').width;
const CHART_WIDTH = Math.max(220, SCREEN_WIDTH - 118);

function computeSpacing(count: number): number {
  if (count <= 2) return Math.max(90, Math.floor(CHART_WIDTH / 2));
  return Math.max(36, Math.min(72, Math.floor((CHART_WIDTH - 24) / Math.max(1, count - 1))));
}

function renderLineTooltip(items: TooltipLineItem[]) {
  const first = items?.[0];
  if (!first) return null;
  return (
    <View className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5">
      {first.tooltipTitle ? (
        <Text className="text-[10px] font-semibold text-zinc-400">
          {first.tooltipTitle}
        </Text>
      ) : null}
      <Text className="text-xs font-bold text-zinc-50">
        {first.tooltipValue ?? String(first.value)}
      </Text>
      {first.tooltipSub ? (
        <Text className="text-[10px] text-emerald-300">{first.tooltipSub}</Text>
      ) : null}
    </View>
  );
}

function verdictStyle(status: AnalyticsTrendsResponse['trend_verdict']['status']) {
  switch (status) {
    case 'on_pace':
      return {
        borderClass: 'border-emerald-800/80 bg-emerald-950/35',
        badgeClass: 'border-emerald-700 bg-emerald-950',
        textClass: 'text-emerald-300',
        label: 'ON PACE',
      };
    case 'slow_or_flat':
      return {
        borderClass: 'border-amber-800/80 bg-amber-950/35',
        badgeClass: 'border-amber-700 bg-amber-950',
        textClass: 'text-amber-300',
        label: 'WATCH',
      };
    case 'off_pace':
      return {
        borderClass: 'border-red-800/80 bg-red-950/35',
        badgeClass: 'border-red-700 bg-red-950',
        textClass: 'text-red-300',
        label: 'OFF PACE',
      };
    default:
      return {
        borderClass: 'border-zinc-800 bg-[#121212]',
        badgeClass: 'border-zinc-700 bg-zinc-900',
        textClass: 'text-zinc-300',
        label: 'INSUFFICIENT DATA',
      };
  }
}

export default function AnalyticsScreen() {
  const router = useRouter();
  const { session, profile } = useAuth();
  const unitSystem: UnitSystem = profile?.unit_system ?? 'metric';
  const weightUnit = unitSystem === 'imperial' ? 'lbs' : 'kg';
  const tapeUnit = unitSystem === 'imperial' ? 'in' : 'cm';

  const [range, setRange] = useState<AnalyticsRangeKey>('30d');
  const [weightMode, setWeightMode] = useState<WeightChartMode>('weight');
  const [nutritionMode, setNutritionMode] = useState<NutritionChartMode>('calories');
  const [selectedLiftIdx, setSelectedLiftIdx] = useState<number>(0);

  const [data, setData] = useState<AnalyticsTrendsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (selectedRange: AnalyticsRangeKey, isPullRefresh = false) => {
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const res = await fetchAnalyticsTrends(
          selectedRange,
          session?.access_token ?? null
        );
        setData(res);
        setSelectedLiftIdx(0);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load analytics trends.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session?.access_token]
  );

  useFocusEffect(
    useCallback(() => {
      void loadAnalytics(range, false);
    }, [loadAnalytics, range])
  );

  const displayWeightVal = useCallback(
    (kg: number) => (unitSystem === 'imperial' ? kgToLbs(kg) : Number(kg.toFixed(1))),
    [unitSystem]
  );

  const displayTapeVal = useCallback(
    (cm: number) => (unitSystem === 'imperial' ? cmToInches(cm) : Number(cm.toFixed(1))),
    [unitSystem]
  );

  // 1. Weight + 7d Moving Avg / Waist Chart Series (Memoized)
  const weightChart = useMemo(() => {
    if (!data) {
      return { raw: [] as TooltipLineItem[], avg: [] as TooltipLineItem[], yOffset: 0 };
    }
    if (weightMode === 'waist') {
      const pts = data.waist_series.map((p) => {
        const val = displayTapeVal(p.waist_cm);
        return {
          value: val,
          label: p.label,
          tooltipTitle: p.date,
          tooltipValue: `${val.toFixed(1)} ${tapeUnit}`,
        };
      });
      const minVal = pts.length > 0 ? Math.min(...pts.map((p) => p.value)) : 0;
      return {
        raw: pts,
        avg: [] as TooltipLineItem[],
        yOffset: pts.length > 0 ? Math.max(0, Math.floor(minVal - 2)) : 0,
      };
    }

    const raw = data.weight_series.map((p) => {
      const wVal = displayWeightVal(p.weight_kg);
      const avgVal = displayWeightVal(p.rolling_7d_avg_kg);
      return {
        value: wVal,
        label: p.label,
        tooltipTitle: p.date,
        tooltipValue: `${wVal.toFixed(1)} ${weightUnit}`,
        tooltipSub: `7d avg: ${avgVal.toFixed(1)} ${weightUnit}`,
      };
    });
    const avg = data.weight_series.map((p) => ({
      value: displayWeightVal(p.rolling_7d_avg_kg),
    }));
    const allVals = [...raw.map((x) => x.value), ...avg.map((x) => x.value)];
    const minVal = allVals.length > 0 ? Math.min(...allVals) : 0;
    return {
      raw,
      avg,
      yOffset: allVals.length > 0 ? Math.max(0, Math.floor(minVal - 2)) : 0,
    };
  }, [data, weightMode, displayWeightVal, displayTapeVal, weightUnit, tapeUnit]);

  // 2. Weekly Volume Bar Chart (Memoized)
  const volumeChartData = useMemo(() => {
    if (!data) return [];
    return data.weekly_volume_series.map((wk) => {
      const val =
        unitSystem === 'imperial'
          ? Math.round(kgToLbs(wk.total_volume_kg))
          : Math.round(wk.total_volume_kg);
      return {
        value: val,
        label: wk.label,
        frontColor: '#34D399',
        sessions: wk.sessions_count,
        weekStart: wk.week_start,
      };
    });
  }, [data, unitSystem]);

  // 3. Selected Compound Lift 1RM Series (Memoized)
  const activeLift = useMemo(() => {
    if (!data || data.lift_progressions.length === 0) return null;
    return data.lift_progressions[selectedLiftIdx] ?? data.lift_progressions[0];
  }, [data, selectedLiftIdx]);

  const liftChart = useMemo(() => {
    if (!activeLift) return { pts: [] as TooltipLineItem[], yOffset: 0 };
    const pts = activeLift.points.map((p) => {
      const e1rm = displayWeightVal(p.estimated_1rm_kg);
      const bestW = displayWeightVal(p.best_weight_kg);
      return {
        value: e1rm,
        label: p.label,
        tooltipTitle: p.date,
        tooltipValue: `e1RM: ${e1rm.toFixed(1)} ${weightUnit}`,
        tooltipSub: `${bestW.toFixed(1)} ${weightUnit} × ${p.best_reps}${p.is_pr ? ' · PR' : ''}`,
      };
    });
    const minVal = pts.length > 0 ? Math.min(...pts.map((p) => p.value)) : 0;
    return {
      pts,
      yOffset: pts.length > 0 ? Math.max(0, Math.floor(minVal - 5)) : 0,
    };
  }, [activeLift, displayWeightVal, weightUnit]);

  // 4. Nutrition Adherence Chart (Memoized)
  const nutritionChart = useMemo(() => {
    if (!data) {
      return {
        pts: [] as TooltipLineItem[],
        target: null as number | null,
        maxValue: 3000,
      };
    }
    const isCalories = nutritionMode === 'calories';
    const pts = data.nutrition_series.map((p) => {
      const val = isCalories ? Math.round(p.calories) : Number(p.protein_g.toFixed(1));
      return {
        value: val,
        label: p.label,
        tooltipTitle: p.date,
        tooltipValue: isCalories ? `${val} kcal` : `${val} g protein`,
        tooltipSub: isCalories
          ? `Protein: ${p.protein_g.toFixed(0)} g`
          : `Calories: ${Math.round(p.calories)} kcal`,
      };
    });
    const target = isCalories
      ? data.target_calories
      : data.target_protein_g
        ? Math.round(data.target_protein_g)
        : null;
    const peakData = Math.max(
      ...pts.map((p) => p.value),
      target ?? 0,
      isCalories ? 1800 : 120
    );
    return {
      pts,
      target,
      maxValue: Math.ceil(peakData * 1.15),
    };
  }, [data, nutritionMode]);

  // 5. Reality Score & Body Fat % Series (Memoized)
  const realityChartData = useMemo(() => {
    if (!data) return [] as TooltipLineItem[];
    return data.reality_score_series.map((p) => ({
      value: p.reality_score,
      label: p.label,
      tooltipTitle: `Week ${p.week_number} (${p.date})`,
      tooltipValue: `${p.reality_score} / 100`,
    }));
  }, [data]);

  const bodyFatChart = useMemo(() => {
    if (!data) return { pts: [] as TooltipLineItem[], yOffset: 0 };
    const pts = data.body_fat_series.map((p) => ({
      value: p.bf_midpoint_pct,
      label: p.label,
      tooltipTitle: `Week ${p.week_number} (${p.date})`,
      tooltipValue: `${p.bf_min_pct.toFixed(1)}–${p.bf_max_pct.toFixed(1)}% BF`,
      tooltipSub: `Midpoint ${p.bf_midpoint_pct.toFixed(1)}%`,
    }));
    const minVal = pts.length > 0 ? Math.min(...pts.map((p) => p.value)) : 0;
    return {
      pts,
      yOffset: pts.length > 0 ? Math.max(0, Math.floor(minVal - 3)) : 0,
    };
  }, [data]);

  const vStyle = data ? verdictStyle(data.trend_verdict.status) : null;

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 border-b border-zinc-900 flex-row items-center justify-between">
        <Pressable
          onPress={() => router.back()}
          className="flex-row items-center gap-1.5 rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
          <Ionicons name="chevron-back" size={16} color="#D4D4D8" />
          <Text className="text-xs font-semibold text-zinc-300">Back</Text>
        </Pressable>

        <Text className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
          ANALYTICS
        </Text>

        <Pressable
          onPress={() => router.push('/simulator')}
          className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 active:opacity-75">
          <Text className="text-xs font-semibold text-amber-300">Simulator</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerClassName="px-6 py-5 pb-16 gap-5"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadAnalytics(range, true)}
            tintColor="#FAFAFA"
          />
        }>
        {/* Timeframe Selector Pill */}
        <View className="flex-row rounded-2xl border border-zinc-800 bg-[#121212] p-1">
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.value;
            return (
              <Pressable
                key={opt.value}
                onPress={() => setRange(opt.value)}
                className={`flex-1 items-center rounded-xl py-2.5 ${
                  active ? 'bg-zinc-50' : ''
                }`}>
                <Text
                  className={`text-xs font-bold tracking-wider ${
                    active ? 'text-zinc-950' : 'text-zinc-400'
                  }`}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {errorMessage ? (
          <View className="rounded-2xl border border-red-900/80 bg-red-950/60 p-4 gap-3">
            <Text className="text-xs text-red-200">{errorMessage}</Text>
            <Pressable
              onPress={() => loadAnalytics(range, false)}
              className="self-start rounded-lg bg-zinc-100 px-3.5 py-2">
              <Text className="text-xs font-semibold text-zinc-950">Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {loading && !data ? (
          <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-10 items-center gap-3">
            <ActivityIndicator color="#FAFAFA" />
            <Text className="text-xs text-zinc-400">
              Computing deterministic trends...
            </Text>
          </View>
        ) : data ? (
          <>
            {/* 1. Trend Verdict Strip */}
            {vStyle ? (
              <View className={`rounded-2xl border p-4 gap-2 ${vStyle.borderClass}`}>
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
                    Deterministic Verdict
                  </Text>
                  <View className={`rounded-full border px-2.5 py-0.5 ${vStyle.badgeClass}`}>
                    <Text className={`text-[10px] font-bold ${vStyle.textClass}`}>
                      {vStyle.label}
                    </Text>
                  </View>
                </View>
                <Text className="text-base font-bold text-zinc-50">
                  {data.trend_verdict.headline}
                </Text>
                <Text className="text-xs leading-5 text-zinc-300">
                  {data.trend_verdict.detail}
                </Text>
                {data.is_weekly_aggregated ? (
                  <Text className="text-[10px] text-zinc-500">
                    ALL view automatically aggregates 30+ entries weekly for clarity.
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* 2. Weight + 7-Day Trend Line Chart (with Waist Toggle) */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-1 gap-0.5">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    {weightMode === 'weight' ? 'Weight & 7-Day Trend' : 'Waist Circumference'}
                  </Text>
                  <Text className="text-xl font-bold text-zinc-50">
                    {weightMode === 'weight'
                      ? data.latest_weight_kg !== null
                        ? `${displayWeightVal(data.latest_weight_kg).toFixed(1)} ${weightUnit}`
                        : 'No weigh-ins'
                      : data.latest_waist_cm !== null
                        ? `${displayTapeVal(data.latest_waist_cm).toFixed(1)} ${tapeUnit}`
                        : 'No waist logs'}
                  </Text>
                </View>

                <View className="flex-row rounded-xl border border-zinc-800 bg-zinc-950 p-1">
                  {(['weight', 'waist'] as WeightChartMode[]).map((mode) => {
                    const active = weightMode === mode;
                    return (
                      <Pressable
                        key={mode}
                        onPress={() => setWeightMode(mode)}
                        className={`rounded-lg px-2.5 py-1.5 ${
                          active ? 'bg-zinc-800' : ''
                        }`}>
                        <Text
                          className={`text-[11px] font-semibold capitalize ${
                            active ? 'text-zinc-50' : 'text-zinc-500'
                          }`}>
                          {mode}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {weightMode === 'weight' ? (
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-4">
                    <LegendDot color="#A1A1AA" label="Scale" />
                    <LegendDot color="#34D399" label="7-Day Avg" />
                  </View>
                  {data.weight_change_kg !== null ? (
                    <Text className="text-xs font-semibold text-zinc-400">
                      Net:{' '}
                      {(unitSystem === 'imperial'
                        ? kgToLbs(data.weight_change_kg)
                        : data.weight_change_kg) > 0
                        ? '+'
                        : ''}
                      {(unitSystem === 'imperial'
                        ? kgToLbs(data.weight_change_kg)
                        : data.weight_change_kg
                      ).toFixed(1)}{' '}
                      {weightUnit}
                    </Text>
                  ) : null}
                </View>
              ) : data.waist_change_cm !== null ? (
                <Text className="text-xs font-semibold text-zinc-400">
                  Net change:{' '}
                  {(unitSystem === 'imperial'
                    ? cmToInches(data.waist_change_cm)
                    : data.waist_change_cm) > 0
                    ? '+'
                    : ''}
                  {(unitSystem === 'imperial'
                    ? cmToInches(data.waist_change_cm)
                    : data.waist_change_cm
                  ).toFixed(1)}{' '}
                  {tapeUnit}
                </Text>
              ) : null}

              {weightChart.raw.length >= 2 ? (
                <View className="pt-2">
                  <LineChart
                    data={weightChart.raw}
                    data2={weightMode === 'weight' ? weightChart.avg : undefined}
                    width={CHART_WIDTH}
                    height={180}
                    spacing={computeSpacing(weightChart.raw.length)}
                    initialSpacing={16}
                    endSpacing={16}
                    yAxisOffset={weightChart.yOffset}
                    noOfSections={4}
                    color={weightMode === 'weight' ? '#71717A' : '#FBBF24'}
                    color2="#34D399"
                    thickness={2}
                    thickness2={2.5}
                    curved={false}
                    dataPointsColor={weightMode === 'weight' ? '#D4D4D8' : '#FBBF24'}
                    dataPointsColor2="#34D399"
                    dataPointsRadius={3}
                    dataPointsRadius2={2}
                    hideDataPoints2={weightChart.raw.length > 10}
                    rulesColor="#27272A"
                    rulesType="solid"
                    xAxisColor="#27272A"
                    yAxisColor="#27272A"
                    yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                    yAxisLabelWidth={42}
                    showFractionalValues
                    roundToDigits={1}
                    pointerConfig={{
                      pointerStripColor: '#3F3F46',
                      pointerStripWidth: 1,
                      pointerColor: '#FAFAFA',
                      radius: 4,
                      pointerLabelWidth: 132,
                      pointerLabelHeight: 56,
                      autoAdjustPointerLabelPosition: true,
                      pointerLabelComponent: (items: TooltipLineItem[]) =>
                        renderLineTooltip(items),
                    }}
                  />
                </View>
              ) : weightChart.raw.length === 1 ? (
                <Text className="text-xs text-zinc-400">
                  1 entry logged ({weightChart.raw[0].tooltipValue}). Add at least 2 entries to plot a trend line.
                </Text>
              ) : (
                <Text className="text-xs text-zinc-400">
                  No {weightMode} entries recorded in this window.
                </Text>
              )}
            </View>

            {/* 3. Weekly Training Volume Bar Chart & Estimated 1RM Lift Picker */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
              <View className="gap-0.5">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Weekly Training Volume
                </Text>
                <Text className="text-xs text-zinc-500">
                  Completed session tonnage ({weightUnit}). Tap a bar to inspect.
                </Text>
              </View>

              {volumeChartData.length > 0 ? (
                <View className="pt-2">
                  <BarChart
                    data={volumeChartData}
                    width={CHART_WIDTH}
                    height={160}
                    barWidth={volumeChartData.length <= 4 ? 32 : 22}
                    spacing={volumeChartData.length <= 4 ? 30 : 18}
                    initialSpacing={14}
                    roundedTop
                    noOfSections={4}
                    rulesColor="#27272A"
                    xAxisColor="#27272A"
                    yAxisColor="#27272A"
                    yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                    yAxisLabelWidth={46}
                    renderTooltip={(item: { value: number; sessions?: number; weekStart?: string }) => (
                      <View className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 mb-1">
                        <Text className="text-xs font-bold text-zinc-50">
                          {item.value.toLocaleString()} {weightUnit}
                        </Text>
                        <Text className="text-[10px] text-emerald-300">
                          {item.sessions ?? 1} session(s)
                        </Text>
                      </View>
                    )}
                  />
                </View>
              ) : (
                <Text className="text-xs text-zinc-400">
                  No completed workout sessions logged in this window.
                </Text>
              )}

              {/* Top 3 Compound Lifts Estimated 1RM */}
              <View className="border-t border-zinc-800/80 pt-4 gap-3">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Estimated 1RM (Epley)
                  </Text>
                  {activeLift ? (
                    <Text className="text-xs font-bold text-zinc-100">
                      Best: {displayWeightVal(activeLift.best_e1rm_kg).toFixed(1)} {weightUnit}
                    </Text>
                  ) : null}
                </View>

                {data.lift_progressions.length > 0 ? (
                  <>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerClassName="gap-2">
                      {data.lift_progressions.map((lift, idx) => {
                        const selected = idx === selectedLiftIdx;
                        return (
                          <Pressable
                            key={lift.exercise_name}
                            onPress={() => setSelectedLiftIdx(idx)}
                            className={`rounded-xl border px-3 py-1.5 ${
                              selected
                                ? 'border-zinc-50 bg-zinc-50'
                                : 'border-zinc-800 bg-zinc-950'
                            }`}>
                            <Text
                              className={`text-xs font-semibold ${
                                selected ? 'text-zinc-950' : 'text-zinc-300'
                              }`}>
                              {lift.exercise_name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>

                    {activeLift && activeLift.delta_e1rm_kg !== null ? (
                      <Text className="text-xs text-zinc-400">
                        {activeLift.total_sets} sets logged · Change:{' '}
                        {(unitSystem === 'imperial'
                          ? kgToLbs(activeLift.delta_e1rm_kg)
                          : activeLift.delta_e1rm_kg) > 0
                          ? '+'
                          : ''}
                        {(unitSystem === 'imperial'
                          ? kgToLbs(activeLift.delta_e1rm_kg)
                          : activeLift.delta_e1rm_kg
                        ).toFixed(1)}{' '}
                        {weightUnit}
                      </Text>
                    ) : null}

                    {liftChart.pts.length >= 2 ? (
                      <View className="pt-2">
                        <LineChart
                          data={liftChart.pts}
                          width={CHART_WIDTH}
                          height={150}
                          spacing={computeSpacing(liftChart.pts.length)}
                          initialSpacing={16}
                          endSpacing={16}
                          yAxisOffset={liftChart.yOffset}
                          noOfSections={3}
                          color="#FAFAFA"
                          thickness={2.5}
                          dataPointsColor="#FAFAFA"
                          dataPointsRadius={3.5}
                          rulesColor="#27272A"
                          xAxisColor="#27272A"
                          yAxisColor="#27272A"
                          yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                          xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                          yAxisLabelWidth={42}
                          showFractionalValues
                          roundToDigits={1}
                          pointerConfig={{
                            pointerStripColor: '#3F3F46',
                            pointerStripWidth: 1,
                            pointerColor: '#FAFAFA',
                            radius: 4,
                            pointerLabelWidth: 140,
                            pointerLabelHeight: 56,
                            autoAdjustPointerLabelPosition: true,
                            pointerLabelComponent: (items: TooltipLineItem[]) =>
                              renderLineTooltip(items),
                          }}
                        />
                      </View>
                    ) : liftChart.pts.length === 1 ? (
                      <Text className="text-xs text-zinc-400">
                        1 session logged ({liftChart.pts[0].tooltipValue}). Log another session to plot 1RM progression.
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text className="text-xs text-zinc-400">
                    Log weighted sets on the Train tab to track estimated 1RM progression.
                  </Text>
                )}
              </View>
            </View>

            {/* 4. Calorie & Protein Consistency Chart */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-1 gap-0.5">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Nutrition Adherence
                  </Text>
                  <Text className="text-sm font-bold text-zinc-50">
                    {data.nutrition_days_logged > 0
                      ? nutritionMode === 'calories'
                        ? `Avg ${Math.round(data.avg_calories ?? 0).toLocaleString()} kcal/d`
                        : `Avg ${(data.avg_protein_g ?? 0).toFixed(0)} g/d protein`
                      : 'No food logs'}
                  </Text>
                </View>

                <View className="flex-row rounded-xl border border-zinc-800 bg-zinc-950 p-1">
                  {(['calories', 'protein'] as NutritionChartMode[]).map((mode) => {
                    const active = nutritionMode === mode;
                    return (
                      <Pressable
                        key={mode}
                        onPress={() => setNutritionMode(mode)}
                        className={`rounded-lg px-2.5 py-1.5 ${
                          active ? 'bg-zinc-800' : ''
                        }`}>
                        <Text
                          className={`text-[11px] font-semibold capitalize ${
                            active ? 'text-zinc-50' : 'text-zinc-500'
                          }`}>
                          {mode}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-zinc-400">
                  {nutritionChart.target !== null
                    ? `Target (dashed): ${nutritionChart.target.toLocaleString()} ${
                        nutritionMode === 'calories' ? 'kcal' : 'g'
                      }`
                    : 'No nutrition target configured'}
                </Text>
                {data.nutrition_adherence_pct !== null ? (
                  <Text className="text-xs font-semibold text-emerald-300">
                    {data.nutrition_adherence_pct.toFixed(0)}% on target
                  </Text>
                ) : null}
              </View>

              {nutritionChart.pts.length >= 2 ? (
                <View className="pt-2">
                  <LineChart
                    data={nutritionChart.pts}
                    width={CHART_WIDTH}
                    height={165}
                    spacing={computeSpacing(nutritionChart.pts.length)}
                    initialSpacing={16}
                    endSpacing={16}
                    maxValue={nutritionChart.maxValue}
                    noOfSections={4}
                    color={nutritionMode === 'calories' ? '#FBBF24' : '#34D399'}
                    thickness={2.5}
                    dataPointsColor={
                      nutritionMode === 'calories' ? '#FBBF24' : '#34D399'
                    }
                    dataPointsRadius={3}
                    showReferenceLine1={nutritionChart.target !== null}
                    referenceLine1Position={nutritionChart.target ?? 0}
                    referenceLine1Config={{
                      color: '#71717A',
                      dashWidth: 6,
                      dashGap: 4,
                      thickness: 1.5,
                    }}
                    rulesColor="#27272A"
                    xAxisColor="#27272A"
                    yAxisColor="#27272A"
                    yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                    yAxisLabelWidth={46}
                    pointerConfig={{
                      pointerStripColor: '#3F3F46',
                      pointerStripWidth: 1,
                      pointerColor: '#FAFAFA',
                      radius: 4,
                      pointerLabelWidth: 140,
                      pointerLabelHeight: 56,
                      autoAdjustPointerLabelPosition: true,
                      pointerLabelComponent: (items: TooltipLineItem[]) =>
                        renderLineTooltip(items),
                    }}
                  />
                </View>
              ) : nutritionChart.pts.length === 1 ? (
                <Text className="text-xs text-zinc-400">
                  1 day logged ({nutritionChart.pts[0].tooltipValue}). Log at least 2 days to graph consistency.
                </Text>
              ) : (
                <Text className="text-xs text-zinc-400">
                  No meals logged on the Diet tab in this window.
                </Text>
              )}
            </View>

            {/* 5. Reality Score & Body-Fat % Timeline */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
              <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                Reality Score & Body Fat % Timeline
              </Text>

              {realityChartData.length >= 2 ? (
                <View className="gap-2">
                  <Text className="text-xs font-semibold text-zinc-300">
                    Weekly Reality Score (0–100)
                  </Text>
                  <LineChart
                    data={realityChartData}
                    width={CHART_WIDTH}
                    height={145}
                    spacing={computeSpacing(realityChartData.length)}
                    initialSpacing={16}
                    endSpacing={16}
                    maxValue={100}
                    noOfSections={4}
                    color="#34D399"
                    thickness={2.5}
                    dataPointsColor="#34D399"
                    dataPointsRadius={3.5}
                    rulesColor="#27272A"
                    xAxisColor="#27272A"
                    yAxisColor="#27272A"
                    yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                    yAxisLabelWidth={36}
                    pointerConfig={{
                      pointerStripColor: '#3F3F46',
                      pointerStripWidth: 1,
                      pointerColor: '#FAFAFA',
                      radius: 4,
                      pointerLabelWidth: 136,
                      pointerLabelHeight: 52,
                      autoAdjustPointerLabelPosition: true,
                      pointerLabelComponent: (items: TooltipLineItem[]) =>
                        renderLineTooltip(items),
                    }}
                  />
                </View>
              ) : realityChartData.length === 1 ? (
                <Text className="text-xs text-zinc-400">
                  1 Reality Check saved ({realityChartData[0].tooltipValue}). Save 2+ weekly reports to plot score history.
                </Text>
              ) : (
                <Text className="text-xs text-zinc-400">
                  No saved weekly Reality Reports in this timeframe.
                </Text>
              )}

              <View className="border-t border-zinc-800/80 pt-4 gap-2">
                <Text className="text-xs font-semibold text-zinc-300">
                  Visual Body Fat % Midpoint (Tap to see Range)
                </Text>
                {bodyFatChart.pts.length >= 2 ? (
                  <LineChart
                    data={bodyFatChart.pts}
                    width={CHART_WIDTH}
                    height={145}
                    spacing={computeSpacing(bodyFatChart.pts.length)}
                    initialSpacing={16}
                    endSpacing={16}
                    yAxisOffset={bodyFatChart.yOffset}
                    noOfSections={3}
                    color="#FAFAFA"
                    thickness={2.5}
                    dataPointsColor="#FAFAFA"
                    dataPointsRadius={3.5}
                    rulesColor="#27272A"
                    xAxisColor="#27272A"
                    yAxisColor="#27272A"
                    yAxisTextStyle={{ color: '#71717A', fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: '#71717A', fontSize: 9 }}
                    yAxisLabelWidth={38}
                    showFractionalValues
                    roundToDigits={1}
                    pointerConfig={{
                      pointerStripColor: '#3F3F46',
                      pointerStripWidth: 1,
                      pointerColor: '#FAFAFA',
                      radius: 4,
                      pointerLabelWidth: 140,
                      pointerLabelHeight: 56,
                      autoAdjustPointerLabelPosition: true,
                      pointerLabelComponent: (items: TooltipLineItem[]) =>
                        renderLineTooltip(items),
                    }}
                  />
                ) : bodyFatChart.pts.length === 1 ? (
                  <Text className="text-xs text-zinc-400">
                    Latest visual estimate: {bodyFatChart.pts[0].tooltipValue} (Week{' '}
                    {data.body_fat_series[0].week_number}). Run a second Reality Check later to compare over time.
                  </Text>
                ) : (
                  <Text className="text-xs text-zinc-400">
                    No saved body-fat vision estimates yet. Run a Weekly Reality Check from Home or Photos.
                  </Text>
                )}
              </View>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <View
        style={{ backgroundColor: color }}
        className="h-2 w-2 rounded-full"
      />
      <Text className="text-[11px] font-medium text-zinc-400">{label}</Text>
    </View>
  );
}
