import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { LineChart } from 'react-native-gifted-charts';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  type SimulatorProjectResponse,
  calculateMetrics,
  fetchAnalyticsTrends,
  projectGoalSimulation,
} from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { kgToLbs, lbsToKg } from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type { BodyLog, UnitSystem, WeeklyRealityReport } from '@/types/database';

type TargetMode = 'bf' | 'weight';

interface TooltipItem {
  value: number;
  label?: string;
  tooltipTitle?: string;
  tooltipValue?: string;
  tooltipSub?: string;
}

const DELTA_PRESETS = [-750, -500, -300, 250, 400];
const SCREEN_WIDTH = Dimensions.get('window').width;
const CHART_WIDTH = Math.max(220, SCREEN_WIDTH - 118);

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export default function GoalSimulatorScreen() {
  const router = useRouter();
  const { user, session, profile } = useAuth();
  const unitSystem: UnitSystem = profile?.unit_system ?? 'metric';
  const weightUnit = unitSystem === 'imperial' ? 'lbs' : 'kg';

  const [loadingInit, setLoadingInit] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [currentWeightKg, setCurrentWeightKg] = useState<number>(75);
  const [tdeeKcal, setTdeeKcal] = useState<number>(2300);
  const [currentBfPct, setCurrentBfPct] = useState<number>(20);
  const [hasSavedBf, setHasSavedBf] = useState<boolean>(false);
  const [realAdherencePct, setRealAdherencePct] = useState<number>(75);
  const [realAdherenceSource, setRealAdherenceSource] = useState<string>('default');

  const [mode, setMode] = useState<TargetMode>(
    profile?.fitness_goal === 'lean_bulk' ? 'weight' : 'bf'
  );
  const [targetBfPct, setTargetBfPct] = useState<number>(15);
  const [targetWeightKg, setTargetWeightKg] = useState<number>(70);
  const [dailyDelta, setDailyDelta] = useState<number>(
    profile?.fitness_goal === 'lean_bulk' ? 250 : -500
  );
  const [adherencePct, setAdherencePct] = useState<number>(80);

  const [projection, setProjection] = useState<SimulatorProjectResponse | null>(null);

  const loadBaseline = useCallback(async () => {
    if (!user || !profile) return;
    setLoadingInit(true);
    setErrorMessage(null);

    try {
      const [logRes, reportRes, trendsRes] = await Promise.all([
        supabase
          .from('body_logs')
          .select('weight_kg')
          .eq('user_id', user.id)
          .order('logged_at', { ascending: false })
          .limit(1)
          .maybeSingle<Pick<BodyLog, 'weight_kg'>>(),
        supabase
          .from('weekly_reality_reports')
          .select('bf_min_pct, bf_max_pct, reality_score')
          .eq('user_id', user.id)
          .order('week_number', { ascending: false })
          .limit(1)
          .maybeSingle<
            Pick<WeeklyRealityReport, 'bf_min_pct' | 'bf_max_pct' | 'reality_score'>
          >(),
        fetchAnalyticsTrends('30d', session?.access_token ?? null).catch(() => null),
      ]);

      const weightKg = logRes.data?.weight_kg ?? 75;
      setCurrentWeightKg(weightKg);

      const defaultGoalWeight =
        profile.fitness_goal === 'lean_bulk'
          ? Number((weightKg + 3).toFixed(1))
          : Number(Math.max(40, weightKg - 5).toFixed(1));
      setTargetWeightKg(defaultGoalWeight);

      if (
        reportRes.data &&
        reportRes.data.bf_min_pct !== null &&
        reportRes.data.bf_max_pct !== null
      ) {
        const mid = Number(
          (
            (Number(reportRes.data.bf_min_pct) + Number(reportRes.data.bf_max_pct)) /
            2
          ).toFixed(1)
        );
        setCurrentBfPct(mid);
        setHasSavedBf(true);
        setTargetBfPct(Math.max(8, Math.round(mid - 4)));
      } else {
        const fallbackBf = profile.gender === 'female' ? 28 : 20;
        setCurrentBfPct(fallbackBf);
        setHasSavedBf(false);
        setTargetBfPct(profile.gender === 'female' ? 22 : 14);
      }

      if (trendsRes && trendsRes.nutrition_adherence_pct !== null) {
        const clamped = clamp(Math.round(trendsRes.nutrition_adherence_pct), 50, 100);
        setRealAdherencePct(clamped);
        setAdherencePct(clamped);
        setRealAdherenceSource('30d diet adherence');
      } else if (reportRes.data?.reality_score !== undefined) {
        const clamped = clamp(Math.round(reportRes.data.reality_score), 50, 100);
        setRealAdherencePct(clamped);
        setAdherencePct(clamped);
        setRealAdherenceSource('Reality Score');
      } else {
        setRealAdherencePct(75);
        setAdherencePct(80);
        setRealAdherenceSource('baseline estimate');
      }

      const metrics = await calculateMetrics({
        weight_kg: weightKg,
        height_cm: profile.height_cm,
        age: profile.age,
        gender: profile.gender,
        activity_level: profile.activity_level,
      });
      setTdeeKcal(metrics.tdee);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load simulator baseline.'
      );
    } finally {
      setLoadingInit(false);
    }
  }, [user, profile, session?.access_token]);

  useFocusEffect(
    useCallback(() => {
      void loadBaseline();
    }, [loadBaseline])
  );

  useEffect(() => {
    if (loadingInit || !profile) return;
    const timer = setTimeout(() => {
      setSimulating(true);
      void projectGoalSimulation({
        current_weight_kg: currentWeightKg,
        tdee_kcal: tdeeKcal,
        gender: profile.gender,
        current_bf_pct: mode === 'bf' ? currentBfPct : null,
        target_bf_pct: mode === 'bf' ? targetBfPct : null,
        target_weight_kg: mode === 'weight' ? targetWeightKg : null,
        daily_calorie_delta: dailyDelta,
        adherence_pct: adherencePct,
      })
        .then((res) => {
          setProjection(res);
          setErrorMessage(null);
        })
        .catch((err) => {
          setErrorMessage(
            err instanceof Error ? err.message : 'Simulation request failed.'
          );
        })
        .finally(() => setSimulating(false));
    }, 180);

    return () => clearTimeout(timer);
  }, [
    loadingInit,
    profile,
    currentWeightKg,
    tdeeKcal,
    mode,
    currentBfPct,
    targetBfPct,
    targetWeightKg,
    dailyDelta,
    adherencePct,
  ]);

  const toDisplayWeight = useCallback(
    (kg: number) => (unitSystem === 'imperial' ? kgToLbs(kg) : Number(kg.toFixed(1))),
    [unitSystem]
  );

  const chartSeries = useMemo(() => {
    if (!projection || projection.points.length < 2) {
      return {
        locked: [] as TooltipItem[],
        reality: [] as TooltipItem[],
        yOffset: 0,
      };
    }

    const labelStep = Math.max(1, Math.floor(projection.points.length / 6));
    const locked = projection.points.map((pt, idx) => {
      const lVal = toDisplayWeight(pt.locked_weight_kg);
      const rVal = toDisplayWeight(pt.reality_weight_kg);
      return {
        value: lVal,
        label:
          idx === 0 || idx === projection.points.length - 1 || idx % labelStep === 0
            ? pt.label
            : '',
        tooltipTitle: `${pt.label} (${pt.date})`,
        tooltipValue: `100%: ${lVal.toFixed(1)} ${weightUnit}`,
        tooltipSub: `Reality (${projection.adherence_pct}%): ${rVal.toFixed(1)} ${weightUnit}`,
      };
    });

    const reality = projection.points.map((pt) => ({
      value: toDisplayWeight(pt.reality_weight_kg),
    }));

    const allVals = [...locked.map((p) => p.value), ...reality.map((p) => p.value)];
    const minVal = Math.min(...allVals);
    return {
      locked,
      reality,
      yOffset: Math.max(0, Math.floor(minVal - 2)),
    };
  }, [projection, toDisplayWeight, weightUnit]);

  const weightStepKg = unitSystem === 'imperial' ? lbsToKg(1) : 0.5;
  const chartSpacing =
    chartSeries.locked.length <= 2
      ? 120
      : Math.max(14, Math.floor((CHART_WIDTH - 24) / Math.max(1, chartSeries.locked.length - 1)));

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
          SIMULATOR
        </Text>

        <View className="w-16 items-end">
          {simulating ? <ActivityIndicator size="small" color="#34D399" /> : null}
        </View>
      </View>

      <ScrollView contentContainerClassName="px-6 py-5 pb-16 gap-5">
        {loadingInit ? (
          <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-10 items-center gap-3">
            <ActivityIndicator color="#FAFAFA" />
            <Text className="text-xs text-zinc-400">Loading your energy baseline...</Text>
          </View>
        ) : (
          <>
            {/* Mode Toggle */}
            <View className="flex-row rounded-2xl border border-zinc-800 bg-[#121212] p-1">
              <Pressable
                onPress={() => setMode('bf')}
                className={`flex-1 items-center rounded-xl py-2.5 ${
                  mode === 'bf' ? 'bg-zinc-50' : ''
                }`}>
                <Text
                  className={`text-xs font-bold ${
                    mode === 'bf' ? 'text-zinc-950' : 'text-zinc-400'
                  }`}>
                  Cut to Target BF%
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setMode('weight')}
                className={`flex-1 items-center rounded-xl py-2.5 ${
                  mode === 'weight' ? 'bg-zinc-50' : ''
                }`}>
                <Text
                  className={`text-xs font-bold ${
                    mode === 'weight' ? 'text-zinc-950' : 'text-zinc-400'
                  }`}>
                  Target Weight
                </Text>
              </Pressable>
            </View>

            {/* Controls Card */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-zinc-400">
                  Start: {toDisplayWeight(currentWeightKg).toFixed(1)} {weightUnit} · TDEE {tdeeKcal} kcal
                </Text>
                {projection ? (
                  <Text className="text-xs font-semibold text-zinc-200">
                    Goal: {toDisplayWeight(projection.implied_target_weight_kg).toFixed(1)} {weightUnit}
                  </Text>
                ) : null}
              </View>

              {/* Target Stepper */}
              {mode === 'bf' ? (
                <View className="gap-3">
                  <StepperRow
                    label="Target Body Fat %"
                    value={`${targetBfPct.toFixed(1)}%`}
                    onMinus={() => setTargetBfPct((v) => clamp(Number((v - 0.5).toFixed(1)), 5, 45))}
                    onPlus={() => setTargetBfPct((v) => clamp(Number((v + 0.5).toFixed(1)), 5, 45))}
                  />
                  <StepperRow
                    label={hasSavedBf ? 'Current BF% (From Reality Check)' : 'Estimated Current BF%'}
                    value={`${currentBfPct.toFixed(1)}%`}
                    onMinus={() => setCurrentBfPct((v) => clamp(Number((v - 0.5).toFixed(1)), 5, 55))}
                    onPlus={() => setCurrentBfPct((v) => clamp(Number((v + 0.5).toFixed(1)), 5, 55))}
                  />
                </View>
              ) : (
                <StepperRow
                  label={`Target Weight (${weightUnit})`}
                  value={`${toDisplayWeight(targetWeightKg).toFixed(1)} ${weightUnit}`}
                  onMinus={() =>
                    setTargetWeightKg((w) => clamp(Number((w - weightStepKg).toFixed(2)), 35, 250))
                  }
                  onPlus={() =>
                    setTargetWeightKg((w) => clamp(Number((w + weightStepKg).toFixed(2)), 35, 250))
                  }
                />
              )}

              {/* Daily Calorie Delta Stepper + Presets */}
              <View className="gap-2.5 border-t border-zinc-800/80 pt-4">
                <StepperRow
                  label="Daily Deficit / Surplus"
                  value={`${dailyDelta > 0 ? '+' : ''}${dailyDelta} kcal (${tdeeKcal + dailyDelta} kcal/d)`}
                  onMinus={() => setDailyDelta((d) => clamp(d - 50, -1500, 1000))}
                  onPlus={() => setDailyDelta((d) => clamp(d + 50, -1500, 1000))}
                />
                <View className="flex-row flex-wrap gap-2">
                  {DELTA_PRESETS.map((preset) => {
                    const active = dailyDelta === preset;
                    return (
                      <Pressable
                        key={preset}
                        onPress={() => setDailyDelta(preset)}
                        className={`rounded-xl border px-3 py-1.5 ${
                          active
                            ? 'border-zinc-50 bg-zinc-50'
                            : 'border-zinc-800 bg-zinc-950'
                        }`}>
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-zinc-950' : 'text-zinc-300'
                          }`}>
                          {preset > 0 ? `+${preset}` : preset} kcal
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Adherence % Stepper + Real Adherence Pill */}
              <View className="gap-2.5 border-t border-zinc-800/80 pt-4">
                <StepperRow
                  label="Honest Adherence %"
                  value={`${adherencePct}%`}
                  onMinus={() => setAdherencePct((a) => clamp(a - 5, 50, 100))}
                  onPlus={() => setAdherencePct((a) => clamp(a + 5, 50, 100))}
                />
                <Pressable
                  onPress={() => setAdherencePct(realAdherencePct)}
                  className="self-start flex-row items-center gap-1.5 rounded-full border border-emerald-800/80 bg-emerald-950/40 px-3 py-1.5 active:opacity-80">
                  <Ionicons name="pulse-outline" size={13} color="#34D399" />
                  <Text className="text-[11px] font-semibold text-emerald-300">
                    Use My Real Adherence ({realAdherencePct}% · {realAdherenceSource})
                  </Text>
                </Pressable>
              </View>
            </View>

            {errorMessage ? (
              <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
                <Text className="text-xs text-red-200">{errorMessage}</Text>
              </View>
            ) : null}

            {/* Warnings & Reality Gap Callouts */}
            {projection?.direction_warning ? (
              <View className="rounded-2xl border border-red-800 bg-red-950/40 p-4 gap-1">
                <Text className="text-xs font-bold uppercase tracking-wider text-red-300">
                  Direction Mismatch
                </Text>
                <Text className="text-xs leading-5 text-red-100">
                  {projection.direction_warning}
                </Text>
              </View>
            ) : null}

            {projection?.crash_diet_warning ? (
              <View className="rounded-2xl border border-amber-700 bg-amber-950/45 p-4 gap-1">
                <Text className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Muscle Loss / Crash Diet Risk
                </Text>
                <Text className="text-xs leading-5 text-amber-100">
                  {projection.crash_diet_warning}
                </Text>
              </View>
            ) : null}

            {projection?.reality_gap_callout ? (
              <View className="rounded-2xl border border-amber-800/80 bg-[#121212] p-4 gap-1">
                <Text className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Reality Gap
                </Text>
                <Text className="text-xs leading-5 text-zinc-200">
                  {projection.reality_gap_callout}
                </Text>
              </View>
            ) : null}

            {/* Dual-Line Projection Chart & Date Summary */}
            {projection ? (
              <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Locked-In vs. Your Reality
                  </Text>
                  <Text className="text-[11px] text-zinc-500">7,700 kcal ≈ 1 kg</Text>
                </View>

                <View className="flex-row gap-3">
                  <View className="flex-1 rounded-xl border border-emerald-900/70 bg-zinc-950 p-3 gap-1">
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                      100% Locked-In
                    </Text>
                    <Text className="text-base font-bold text-zinc-50">
                      {projection.locked_weeks_to_goal !== null
                        ? `${projection.locked_weeks_to_goal} wks`
                        : '—'}
                    </Text>
                    <Text className="text-[11px] text-zinc-400">
                      {projection.locked_target_date ?? 'Beyond 52 wks'} ·{' '}
                      {toDisplayWeight(projection.locked_weekly_rate_kg).toFixed(2)} {weightUnit}/wk
                    </Text>
                  </View>

                  <View className="flex-1 rounded-xl border border-amber-900/70 bg-zinc-950 p-3 gap-1">
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                      Reality ({projection.adherence_pct}%)
                    </Text>
                    <Text className="text-base font-bold text-zinc-50">
                      {projection.reality_weeks_to_goal !== null
                        ? `${projection.reality_weeks_to_goal} wks`
                        : '—'}
                    </Text>
                    <Text className="text-[11px] text-zinc-400">
                      {projection.reality_target_date ?? 'Beyond 52 wks'} ·{' '}
                      {toDisplayWeight(projection.reality_weekly_rate_kg).toFixed(2)} {weightUnit}/wk
                    </Text>
                  </View>
                </View>

                <View className="flex-row items-center gap-4">
                  <View className="flex-row items-center gap-1.5">
                    <View className="h-2 w-2 rounded-full bg-emerald-400" />
                    <Text className="text-[11px] text-zinc-400">100% Locked-In</Text>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View className="h-2 w-2 rounded-full bg-amber-400" />
                    <Text className="text-[11px] text-zinc-400">
                      Reality ({projection.adherence_pct}%)
                    </Text>
                  </View>
                </View>

                {chartSeries.locked.length >= 2 ? (
                  <View className="pt-2">
                    <LineChart
                      data={chartSeries.locked}
                      data2={chartSeries.reality}
                      width={CHART_WIDTH}
                      height={190}
                      spacing={chartSpacing}
                      initialSpacing={14}
                      endSpacing={14}
                      yAxisOffset={chartSeries.yOffset}
                      noOfSections={4}
                      color="#34D399"
                      color2="#FBBF24"
                      thickness={2.5}
                      thickness2={2.5}
                      hideDataPoints={chartSeries.locked.length > 14}
                      hideDataPoints2={chartSeries.reality.length > 14}
                      dataPointsColor="#34D399"
                      dataPointsColor2="#FBBF24"
                      dataPointsRadius={2.5}
                      dataPointsRadius2={2.5}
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
                        pointerLabelWidth: 155,
                        pointerLabelHeight: 60,
                        autoAdjustPointerLabelPosition: true,
                        pointerLabelComponent: (items: TooltipItem[]) => {
                          const first = items?.[0];
                          if (!first) return null;
                          return (
                            <View className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5">
                              <Text className="text-[10px] font-semibold text-zinc-400">
                                {first.tooltipTitle}
                              </Text>
                              <Text className="text-xs font-bold text-emerald-300">
                                {first.tooltipValue}
                              </Text>
                              <Text className="text-[10px] font-semibold text-amber-300">
                                {first.tooltipSub}
                              </Text>
                            </View>
                          );
                        },
                      }}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StepperRow({
  label,
  value,
  onMinus,
  onPlus,
}: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <View className="flex-1 gap-0.5">
        <Text className="text-xs font-medium text-zinc-400">{label}</Text>
        <Text className="text-sm font-bold text-zinc-50">{value}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Pressable
          onPress={onMinus}
          className="h-9 w-9 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 active:opacity-75">
          <Ionicons name="remove" size={16} color="#FAFAFA" />
        </Pressable>
        <Pressable
          onPress={onPlus}
          className="h-9 w-9 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 active:opacity-75">
          <Ionicons name="add" size={16} color="#FAFAFA" />
        </Pressable>
      </View>
    </View>
  );
}
