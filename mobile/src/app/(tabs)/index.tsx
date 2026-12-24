import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConsistencyHeatmapCard } from '@/components/consistency-heatmap-card';
import { RealityCheckCard } from '@/components/reality-check-card';
import {
  ACTIVITY_OPTIONS,
  DIET_PREF_OPTIONS,
  GENDER_OPTIONS,
  GOAL_OPTIONS,
  TRAINING_ENV_OPTIONS,
  getOptionLabel,
} from '@/constants/options';
import {
  type HeatmapResponse,
  type MetricsCalculateResponse,
  type RealityEvaluateResponse,
  type VisionReportDisplay,
  calculateMetrics,
  evaluateRealityMetrics,
  fetchConsistencyHeatmap,
  getApiBaseUrl,
  mapDbReportToVisionDisplay,
} from '@/lib/api';
import { runWeeklyRealityAnalysis } from '@/lib/reality-runner';
import { supabase } from '@/lib/supabase';
import { formatHeight, formatWeight } from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type {
  BloodMarker,
  BodyLog,
  DietPlan,
  FitnessGoal,
  FoodLog,
  Profile,
  UserInjury,
  WeeklyPhoto,
  WeeklyRealityReport,
  WorkoutPlan,
  WorkoutSession,
} from '@/types/database';

function getRecommendedTarget(
  goal: FitnessGoal,
  metrics: MetricsCalculateResponse
): { label: string; kcal: number } {
  switch (goal) {
    case 'lose_fat':
      return { label: 'Cut Target', kcal: metrics.cut_calories };
    case 'lean_bulk':
      return { label: 'Lean Bulk Target', kcal: metrics.lean_bulk_calories };
    default:
      return { label: 'Maintenance Target', kcal: metrics.tdee };
  }
}

export default function HomeScreen() {
  const router = useRouter();
  const { user, session, profile: cachedProfile, signOut } = useAuth();

  const [profile, setProfile] = useState<Profile | null>(cachedProfile);
  const [bodyLogs, setBodyLogs] = useState<BodyLog[]>([]);
  const [weeklyPhotos, setWeeklyPhotos] = useState<WeeklyPhoto[]>([]);
  const [latestLog, setLatestLog] = useState<BodyLog | null>(null);
  const [metrics, setMetrics] = useState<MetricsCalculateResponse | null>(null);
  const [reality, setReality] = useState<RealityEvaluateResponse | null>(null);
  const [vision, setVision] = useState<VisionReportDisplay | null>(null);
  const [heatmap, setHeatmap] = useState<HeatmapResponse | null>(null);
  const [activeInjuries, setActiveInjuries] = useState<UserInjury[]>([]);
  const [flaggedMarkersCount, setFlaggedMarkersCount] = useState<number>(0);

  const [loadingData, setLoadingData] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [runningVision, setRunningVision] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [realityError, setRealityError] = useState<string | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [heatmapError, setHeatmapError] = useState<string | null>(null);

  const loadDashboard = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoadingData(true);
      }
      setDataError(null);
      setMetricsError(null);
      setRealityError(null);
      setVisionError(null);
      setHeatmapError(null);

      try {
        const sevenDaysAgoDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const sevenDaysAgoIso = sevenDaysAgoDate.toISOString();
        const sevenDaysAgoDateOnly = sevenDaysAgoIso.slice(0, 10);

        const [
          profileRes,
          logsRes,
          photosRes,
          reportsRes,
          workoutPlanRes,
          workoutSessionsRes,
          dietPlanRes,
          foodLogsRes,
          injuriesRes,
          bloodMarkersRes,
        ] = await Promise.all([
          supabase.from('profiles').select('*').eq('id', user.id).maybeSingle<Profile>(),
          supabase
            .from('body_logs')
            .select('*')
            .eq('user_id', user.id)
            .order('logged_at', { ascending: false })
            .returns<BodyLog[]>(),
          supabase
            .from('weekly_photos')
            .select('*')
            .eq('user_id', user.id)
            .order('week_number', { ascending: false })
            .returns<WeeklyPhoto[]>(),
          supabase
            .from('weekly_reality_reports')
            .select('*')
            .eq('user_id', user.id)
            .order('week_number', { ascending: false })
            .limit(1)
            .maybeSingle<WeeklyRealityReport>(),
          supabase
            .from('workout_plans')
            .select('days_per_week')
            .eq('user_id', user.id)
            .eq('is_active', true)
            .limit(1)
            .maybeSingle<Pick<WorkoutPlan, 'days_per_week'>>(),
          supabase
            .from('workout_sessions')
            .select('id')
            .eq('user_id', user.id)
            .eq('status', 'completed')
            .gte('started_at', sevenDaysAgoIso)
            .returns<Pick<WorkoutSession, 'id'>[]>(),
          supabase
            .from('diet_plans')
            .select('target_calories')
            .eq('user_id', user.id)
            .eq('is_active', true)
            .limit(1)
            .maybeSingle<Pick<DietPlan, 'target_calories'>>(),
          supabase
            .from('food_logs')
            .select('logged_date, calories')
            .eq('user_id', user.id)
            .gte('logged_date', sevenDaysAgoDateOnly)
            .returns<Pick<FoodLog, 'logged_date' | 'calories'>[]>(),
          supabase
            .from('user_injuries')
            .select('*')
            .eq('user_id', user.id)
            .neq('status', 'resolved')
            .returns<UserInjury[]>(),
          supabase
            .from('blood_markers')
            .select('status')
            .eq('user_id', user.id)
            .neq('status', 'normal')
            .returns<Pick<BloodMarker, 'status'>[]>(),
        ]);

        if (profileRes.error) {
          setDataError(profileRes.error.message);
          return;
        }
        if (logsRes.error) {
          setDataError(logsRes.error.message);
          return;
        }
        if (photosRes.error) {
          setDataError(photosRes.error.message);
          return;
        }

        const activeProfile = profileRes.data ?? cachedProfile;
        const allLogs = logsRes.data ?? [];
        const currentLog = allLogs[0] ?? null;
        const allPhotos = photosRes.data ?? [];

        setProfile(activeProfile);
        setBodyLogs(allLogs);
        setLatestLog(currentLog);
        setWeeklyPhotos(allPhotos);
        setVision(
          reportsRes.error ? null : mapDbReportToVisionDisplay(reportsRes.data ?? null)
        );
        setActiveInjuries(injuriesRes.error ? [] : (injuriesRes.data ?? []));
        setFlaggedMarkersCount(
          bloodMarkersRes.error ? 0 : (bloodMarkersRes.data?.length ?? 0)
        );

        const foodRows = foodLogsRes.error ? [] : (foodLogsRes.data ?? []);
        const dailyCalTotals = new Map<string, number>();
        for (const f of foodRows) {
          dailyCalTotals.set(
            f.logged_date,
            (dailyCalTotals.get(f.logged_date) ?? 0) + Number(f.calories)
          );
        }
        const dietDaysLogged7d = dailyCalTotals.size;
        const avgDailyCalories7d =
          dietDaysLogged7d > 0
            ? Array.from(dailyCalTotals.values()).reduce((a, b) => a + b, 0) /
              dietDaysLogged7d
            : 0;

        if (activeProfile && currentLog) {
          const metricsValue = await calculateMetrics({
            weight_kg: currentLog.weight_kg,
            height_cm: activeProfile.height_cm,
            age: activeProfile.age,
            gender: activeProfile.gender,
            activity_level: activeProfile.activity_level,
          }).catch((err: unknown) => {
            setMetrics(null);
            setMetricsError(
              err instanceof Error
                ? err.message
                : `Unable to reach metrics API (${getApiBaseUrl()}).`
            );
            return null;
          });

          if (metricsValue) {
            setMetrics(metricsValue);
          }

          const computedGoalCalories = metricsValue
            ? activeProfile.fitness_goal === 'lose_fat'
              ? metricsValue.cut_calories
              : activeProfile.fitness_goal === 'lean_bulk'
                ? metricsValue.lean_bulk_calories
                : metricsValue.tdee
            : undefined;

          const targetCalories =
            dietPlanRes.data?.target_calories ?? computedGoalCalories;

          const [realityResult, heatmapResult] = await Promise.allSettled([
            evaluateRealityMetrics({
              fitness_goal: activeProfile.fitness_goal,
              body_logs: allLogs.map((log) => ({
                logged_at: log.logged_at,
                weight_kg: log.weight_kg,
                waist_cm: log.waist_cm,
                chest_cm: log.chest_cm,
                arms_cm: log.arms_cm,
                shoulders_cm: log.shoulders_cm,
                thighs_cm: log.thighs_cm,
                hips_cm: log.hips_cm,
              })),
              weekly_photos: allPhotos.map((photo) => ({
                week_number: photo.week_number,
                pose: photo.pose,
                taken_at: photo.taken_at,
              })),
              workout_sessions_7d: workoutSessionsRes.error
                ? 0
                : (workoutSessionsRes.data?.length ?? 0),
              planned_workouts_per_week: workoutPlanRes.data?.days_per_week ?? 3,
              diet_days_logged_7d: dietDaysLogged7d,
              avg_daily_calories_7d: avgDailyCalories7d,
              target_calories: targetCalories,
            }),
            fetchConsistencyHeatmap(session?.access_token ?? null),
          ]);

          if (realityResult.status === 'fulfilled') {
            setReality(realityResult.value);
          } else {
            setReality(null);
            setRealityError(
              realityResult.reason instanceof Error
                ? realityResult.reason.message
                : `Unable to reach reality engine (${getApiBaseUrl()}).`
            );
          }

          if (heatmapResult.status === 'fulfilled') {
            setHeatmap(heatmapResult.value);
          } else {
            setHeatmapError(
              heatmapResult.reason instanceof Error
                ? heatmapResult.reason.message
                : 'Unable to load consistency heatmap.'
            );
          }
        } else {
          setMetrics(null);
          setReality(null);
        }
      } catch (err) {
        setDataError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      } finally {
        setLoadingData(false);
        setRefreshing(false);
      }
    },
    [user, session?.access_token, cachedProfile]
  );

  useFocusEffect(
    useCallback(() => {
      void loadDashboard(false);
    }, [loadDashboard])
  );

  const targetWeek =
    weeklyPhotos.length > 0
      ? Math.max(...weeklyPhotos.map((p) => p.week_number))
      : reality?.week_number ?? 1;

  async function handleRunVisionCheck() {
    if (!user || !profile) return;
    setRunningVision(true);
    setVisionError(null);
    try {
      const result = await runWeeklyRealityAnalysis({
        userId: user.id,
        accessToken: session?.access_token ?? null,
        profile,
        bodyLogs,
        weeklyPhotos,
        targetWeek,
      });
      setReality(result.deterministic);
      setVision(result.vision);
    } catch (err) {
      setVisionError(
        err instanceof Error ? err.message : 'Unable to complete Gemini Reality Check.'
      );
    } finally {
      setRunningVision(false);
    }
  }

  if (!profile) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-zinc-950">
        <ActivityIndicator color="#FAFAFA" />
      </SafeAreaView>
    );
  }

  const recommended = metrics ? getRecommendedTarget(profile.fitness_goal, metrics) : null;

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <ScrollView
        contentContainerClassName="px-6 py-8 pb-12 gap-6"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadDashboard(true)}
            tintColor="#FAFAFA"
          />
        }>
        <View className="flex-row items-center justify-between">
          <View className="gap-1">
            <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
              BODYLOG AI
            </Text>
            <Text className="text-2xl font-bold tracking-tight text-zinc-50">Dashboard</Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={() => router.push('/coach')}
              className="flex-row items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 active:opacity-75">
              <Ionicons name="chatbubble-ellipses-outline" size={14} color="#34D399" />
              <Text className="text-xs font-semibold text-zinc-100">AI Coach</Text>
            </Pressable>
            <Pressable
              onPress={signOut}
              className="rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
              <Text className="text-xs font-semibold text-zinc-300">Sign out</Text>
            </Pressable>
          </View>
        </View>

        {dataError ? (
          <View className="rounded-2xl border border-red-900/80 bg-red-950/60 p-4 gap-2">
            <Text className="text-sm text-red-300">{dataError}</Text>
          </View>
        ) : null}

        {/* Current Weight Card */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              Current Weight
            </Text>
            <View className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-1">
              <Text className="text-[11px] font-semibold text-zinc-200">
                {getOptionLabel(GOAL_OPTIONS, profile.fitness_goal)}
              </Text>
            </View>
          </View>

          {loadingData && !latestLog ? (
            <ActivityIndicator color="#FAFAFA" className="self-start py-2" />
          ) : latestLog ? (
            <View className="gap-1">
              <Text className="text-4xl font-bold tracking-tight text-zinc-50">
                {formatWeight(latestLog.weight_kg, profile.unit_system)}
              </Text>
              <Text className="text-xs text-zinc-400">
                Last recorded {new Date(latestLog.logged_at).toLocaleDateString()}
              </Text>
            </View>
          ) : (
            <Text className="text-sm text-zinc-400">
              No weight logged yet. Log your weight to compute BMR & TDEE.
            </Text>
          )}
        </View>

        {/* Quick Actions */}
        <View className="flex-row gap-3">
          <Pressable
            onPress={() => router.push('/(tabs)/log')}
            className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3.5 px-4 active:opacity-80">
            <Ionicons name="scale-outline" size={18} color="#09090B" />
            <Text className="text-sm font-semibold text-zinc-950">Log Weight</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/(tabs)/photos')}
            className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 py-3.5 px-4 active:opacity-80">
            <Ionicons name="camera-outline" size={18} color="#FAFAFA" />
            <Text className="text-sm font-semibold text-zinc-100">Weekly Photo</Text>
          </Pressable>
        </View>

        {/* Progress Analytics & AI Coach Entry Cards */}
        <Pressable
          onPress={() => router.push('/coach')}
          className="rounded-2xl border border-emerald-900/70 bg-zinc-900 p-4 flex-row items-center justify-between gap-3 active:opacity-80">
          <View className="flex-row items-center gap-3 flex-1">
            <View className="rounded-xl border border-emerald-800/70 bg-zinc-950 p-2.5">
              <Ionicons name="chatbubble-ellipses-outline" size={18} color="#34D399" />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-zinc-50">
                Ask BODYLOG AI Coach
              </Text>
              <Text className="text-xs text-zinc-400">
                Audit your last 7 days, weight plateau, diet & labs
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#71717A" />
        </Pressable>

        <Pressable
          onPress={() => router.push('/analytics')}
          className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 flex-row items-center justify-between gap-3 active:opacity-80">
          <View className="flex-row items-center gap-3 flex-1">
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
              <Ionicons name="stats-chart-outline" size={18} color="#34D399" />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-zinc-50">
                Progress Analytics
              </Text>
              <Text className="text-xs text-zinc-400">
                Weight 7-day trend, volume, 1RM progression & adherence
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#71717A" />
        </Pressable>

        <Pressable
          onPress={() => router.push('/simulator')}
          className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 flex-row items-center justify-between gap-3 active:opacity-80">
          <View className="flex-row items-center gap-3 flex-1">
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
              <Ionicons name="git-branch-outline" size={18} color="#FBBF24" />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-zinc-50">
                Goal Simulator
              </Text>
              <Text className="text-xs text-zinc-400">
                100% Locked-In vs. Realistic Adherence timeline & BF% target
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#71717A" />
        </Pressable>

        {/* Health / Rehab Entry Card */}
        <Pressable
          onPress={() => router.push('/health/injuries')}
          className={`rounded-2xl border p-4 flex-row items-center justify-between gap-3 active:opacity-80 ${
            activeInjuries.some((i) => i.pain_level >= 8)
              ? 'border-red-800 bg-red-950/40'
              : activeInjuries.length > 0
                ? 'border-amber-800/80 bg-zinc-900'
                : 'border-zinc-800 bg-zinc-900'
          }`}>
          <View className="flex-row items-center gap-3 flex-1">
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
              <Ionicons
                name="medkit-outline"
                size={18}
                color={activeInjuries.length > 0 ? '#FCD34D' : '#A1A1AA'}
              />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-zinc-50">
                Health & Rehab
              </Text>
              <Text className="text-xs text-zinc-400">
                {activeInjuries.length > 0
                  ? `${activeInjuries.length} active issue(s) · Max pain ${Math.max(
                      ...activeInjuries.map((i) => i.pain_level)
                    )}/10`
                  : 'Log injuries, rehab drills & movement safeguards'}
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#71717A" />
        </Pressable>

        {/* Blood Reports Entry Card */}
        <Pressable
          onPress={() => router.push('/health/blood-reports')}
          className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 flex-row items-center justify-between gap-3 active:opacity-80">
          <View className="flex-row items-center gap-3 flex-1">
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
              <Ionicons
                name="water-outline"
                size={18}
                color={flaggedMarkersCount > 0 ? '#FCD34D' : '#A1A1AA'}
              />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-zinc-50">
                Blood Reports & Biomarkers
              </Text>
              <Text className="text-xs text-zinc-400">
                {flaggedMarkersCount > 0
                  ? `${flaggedMarkersCount} marker(s) flagged vs. reference — tap to review`
                  : 'Upload PDF/photo labs & track nutrient trends'}
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={16} color="#71717A" />
        </Pressable>

        {/* Deterministic Calorie Targets */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              Daily Energy Targets
            </Text>
            <Text className="text-[11px] font-medium text-zinc-500">Mifflin-St Jeor</Text>
          </View>

          {loadingData && !metrics && !metricsError ? (
            <View className="py-4 items-center gap-2">
              <ActivityIndicator color="#FAFAFA" />
              <Text className="text-xs text-zinc-400">Calculating deterministic targets...</Text>
            </View>
          ) : metricsError ? (
            <View className="rounded-xl border border-red-900/80 bg-red-950/50 p-4 gap-3">
              <Text className="text-sm text-red-200">{metricsError}</Text>
              <Pressable
                onPress={() => loadDashboard(false)}
                className="self-start rounded-lg bg-zinc-100 px-3.5 py-2 active:opacity-80">
                <Text className="text-xs font-semibold text-zinc-950">Retry Backend</Text>
              </Pressable>
            </View>
          ) : metrics ? (
            <View className="gap-3">
              {recommended ? (
                <View className="rounded-xl border border-zinc-700 bg-zinc-950 p-4 flex-row items-center justify-between">
                  <View className="gap-0.5">
                    <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Recommended ({recommended.label})
                    </Text>
                    <Text className="text-2xl font-bold text-zinc-50">
                      {recommended.kcal.toLocaleString()} kcal
                    </Text>
                  </View>
                  <Text className="text-xs font-medium text-zinc-400">per day</Text>
                </View>
              ) : null}

              <View className="flex-row gap-3">
                <MetricTile label="Maintenance (TDEE)" value={`${metrics.tdee.toLocaleString()}`} unit="kcal" />
                <MetricTile label="BMR" value={`${metrics.bmr.toLocaleString()}`} unit="kcal" />
              </View>
              <View className="flex-row gap-3">
                <MetricTile label="Cut (-500)" value={`${metrics.cut_calories.toLocaleString()}`} unit="kcal" />
                <MetricTile label="Lean Bulk (+250)" value={`${metrics.lean_bulk_calories.toLocaleString()}`} unit="kcal" />
              </View>
            </View>
          ) : (
            <Text className="text-sm text-zinc-400">
              Log your current weight to calculate BMR and daily targets.
            </Text>
          )}
        </View>

        {/* Consistency Heatmap (Last 5 Weeks) */}
        <ConsistencyHeatmapCard
          heatmap={heatmap}
          loading={loadingData}
          error={heatmapError}
        />

        {/* Deterministic + AI Vision Reality Check Card */}
        <RealityCheckCard
          reality={reality}
          vision={vision}
          targetWeek={targetWeek}
          unitSystem={profile.unit_system}
          loading={loadingData}
          runningVision={runningVision}
          error={realityError}
          visionError={visionError}
          onRetry={() => loadDashboard(false)}
          onRunVision={handleRunVisionCheck}
        />

        {/* Baseline Profile */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
          <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            Baseline Profile
          </Text>
          <Row
            label="Age / Sex"
            value={`${profile.age} · ${getOptionLabel(GENDER_OPTIONS, profile.gender)}`}
          />
          <Row label="Height" value={formatHeight(profile.height_cm, profile.unit_system)} />
          <Row label="Goal" value={getOptionLabel(GOAL_OPTIONS, profile.fitness_goal)} />
          <Row label="Activity" value={getOptionLabel(ACTIVITY_OPTIONS, profile.activity_level)} />
          <Row label="Environment" value={getOptionLabel(TRAINING_ENV_OPTIONS, profile.training_env)} />
          <Row label="Diet" value={getOptionLabel(DIET_PREF_OPTIONS, profile.diet_pref)} isLast />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function MetricTile({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit: string;
}) {
  return (
    <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 gap-1">
      <Text className="text-[11px] font-medium text-zinc-400">{label}</Text>
      <View className="flex-row items-baseline gap-1">
        <Text className="text-lg font-bold text-zinc-100">{value}</Text>
        <Text className="text-xs text-zinc-500">{unit}</Text>
      </View>
    </View>
  );
}

function Row({
  label,
  value,
  isLast = false,
}: {
  label: string;
  value: string;
  isLast?: boolean;
}) {
  return (
    <View
      className={`flex-row items-center justify-between ${
        isLast ? 'pt-0.5' : 'border-b border-zinc-800/70 pb-2.5'
      }`}>
      <Text className="text-sm text-zinc-400">{label}</Text>
      <Text className="text-sm font-medium text-zinc-100">{value}</Text>
    </View>
  );
}
