import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActiveWorkoutView } from '@/components/active-workout-view';
import { OptionGroup } from '@/components/option-group';
import type { SelectOption } from '@/constants/options';
import {
  type FilterWorkoutResponse,
  filterWorkoutForInjuries,
  generateWorkoutPlan,
} from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { formatWeight } from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type {
  ExperienceLevel,
  UnitSystem,
  UserInjury,
  WorkoutDayPlan,
  WorkoutEnvironment,
  WorkoutPlan,
  WorkoutSession,
  WorkoutSet,
} from '@/types/database';

const WORKOUT_ENV_OPTIONS: SelectOption<WorkoutEnvironment>[] = [
  { value: 'gym', label: 'Gym' },
  { value: 'home', label: 'Home' },
  { value: 'calisthenics', label: 'Calisthenics' },
  { value: 'dumbbell', label: 'Dumbbell' },
  { value: 'no_equipment', label: 'No Equipment' },
];

const LEVEL_OPTIONS: SelectOption<ExperienceLevel>[] = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
];

const DAY_COUNTS = [2, 3, 4, 5, 6];

function getIsoWeekKey(iso: string): string {
  const date = new Date(iso);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function computeWeeklyStreak(completedSessions: WorkoutSession[]): number {
  if (completedSessions.length === 0) return 0;
  const weekKeys = Array.from(
    new Set(completedSessions.map((s) => getIsoWeekKey(s.completed_at ?? s.started_at)))
  ).sort((a, b) => b.localeCompare(a));

  if (weekKeys.length === 0) return 0;

  let streak = 1;
  const toWeekIndex = (wk: string): number => {
    const [yr, w] = wk.split('-W').map(Number);
    return yr * 52 + w;
  };

  for (let i = 1; i < weekKeys.length; i += 1) {
    const prevIdx = toWeekIndex(weekKeys[i - 1]);
    const currIdx = toWeekIndex(weekKeys[i]);
    if (prevIdx - currIdx <= 1) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

export default function TrainScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const unitSystem: UnitSystem = profile?.unit_system ?? 'metric';

  const [activePlan, setActivePlan] = useState<WorkoutPlan | null>(null);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [allSets, setAllSets] = useState<WorkoutSet[]>([]);
  const [activeInjuries, setActiveInjuries] = useState<UserInjury[]>([]);
  const [planSafety, setPlanSafety] = useState<FilterWorkoutResponse | null>(null);

  const [showGenerator, setShowGenerator] = useState(false);
  const [environment, setEnvironment] = useState<WorkoutEnvironment>(
    profile?.training_env ?? 'gym'
  );
  const [level, setLevel] = useState<ExperienceLevel>('intermediate');
  const [daysPerWeek, setDaysPerWeek] = useState<number>(4);

  const [activeSession, setActiveSession] = useState<WorkoutSession | null>(null);
  const [activeDay, setActiveDay] = useState<WorkoutDayPlan | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [startingDay, setStartingDay] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadTrainingData = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const [planRes, sessionsRes, setsRes, injuriesRes] = await Promise.all([
          supabase
            .from('workout_plans')
            .select('*')
            .eq('user_id', user.id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle<WorkoutPlan>(),
          supabase
            .from('workout_sessions')
            .select('*')
            .eq('user_id', user.id)
            .order('started_at', { ascending: false })
            .limit(30)
            .returns<WorkoutSession[]>(),
          supabase
            .from('workout_sets')
            .select('*')
            .eq('user_id', user.id)
            .order('logged_at', { ascending: false })
            .limit(500)
            .returns<WorkoutSet[]>(),
          supabase
            .from('user_injuries')
            .select('*')
            .eq('user_id', user.id)
            .neq('status', 'resolved')
            .returns<UserInjury[]>(),
        ]);

        if (planRes.error) {
          setErrorMessage(planRes.error.message);
          return;
        }
        if (sessionsRes.error) {
          setErrorMessage(sessionsRes.error.message);
          return;
        }
        if (setsRes.error) {
          setErrorMessage(setsRes.error.message);
          return;
        }

        const plan = planRes.data ?? null;
        const sessionList = sessionsRes.data ?? [];
        const setList = setsRes.data ?? [];
        const injuriesList = injuriesRes.error ? [] : (injuriesRes.data ?? []);

        setActivePlan(plan);
        setSessions(sessionList);
        setAllSets(setList);
        setActiveInjuries(injuriesList);

        if (plan && injuriesList.length > 0) {
          try {
            const safety = await filterWorkoutForInjuries({
              active_injuries: injuriesList.map((i) => ({
                body_part: i.body_part,
                injury_label: i.injury_label,
                pain_level: i.pain_level,
                status: i.status,
                movement_limitations: i.movement_limitations,
              })),
              days: plan.plan_json.days.map((d) => ({
                day_number: d.day_number,
                day_name: d.day_name,
                exercises: d.exercises.map((e) => ({
                  exercise_name: e.exercise_name,
                  swap_alternative: e.swap_alternative,
                })),
              })),
            });
            setPlanSafety(safety);
          } catch {
            setPlanSafety(null);
          }
        } else {
          setPlanSafety(null);
        }

        if (!plan) {
          setShowGenerator(true);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load training data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useFocusEffect(
    useCallback(() => {
      if (!activeSession) {
        void loadTrainingData(false);
      }
    }, [activeSession, loadTrainingData])
  );

  async function handleGeneratePlan() {
    if (!user || !profile) return;
    setGenerating(true);
    setErrorMessage(null);

    try {
      const generated = await generateWorkoutPlan({
        environment,
        level,
        days_per_week: daysPerWeek,
        fitness_goal: profile.fitness_goal,
        active_injuries: activeInjuries.map((i) => ({
          body_part: i.body_part,
          injury_label: i.injury_label,
          pain_level: i.pain_level,
          status: i.status,
          movement_limitations: i.movement_limitations,
        })),
      });

      await supabase
        .from('workout_plans')
        .update({ is_active: false })
        .eq('user_id', user.id)
        .eq('is_active', true);

      const { data, error } = await supabase
        .from('workout_plans')
        .insert({
          user_id: user.id,
          name: generated.plan_name,
          environment: generated.environment,
          level: generated.level,
          days_per_week: generated.days_per_week,
          plan_json: {
            plan_name: generated.plan_name,
            split_summary: generated.split_summary,
            days: generated.days,
          },
          is_active: true,
        })
        .select('*')
        .single<WorkoutPlan>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Failed to save generated workout split.');
        return;
      }

      setActivePlan(data);
      setShowGenerator(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to generate workout split.'
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleStartDay(day: WorkoutDayPlan) {
    if (!user) return;
    setStartingDay(day.day_number);
    setErrorMessage(null);

    try {
      const { data, error } = await supabase
        .from('workout_sessions')
        .insert({
          user_id: user.id,
          plan_id: activePlan?.id ?? null,
          day_name: day.day_name,
          status: 'in_progress',
          total_volume_kg: 0,
        })
        .select('*')
        .single<WorkoutSession>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Could not start workout session.');
        return;
      }

      setActiveDay(day);
      setActiveSession(data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not start workout session.'
      );
    } finally {
      setStartingDay(null);
    }
  }

  function handleResumeSession(inProgress: WorkoutSession) {
    const matchedDay =
      activePlan?.plan_json.days.find(
        (d) => d.day_name.toLowerCase() === inProgress.day_name.toLowerCase()
      ) ?? activePlan?.plan_json.days[0];

    if (!matchedDay) {
      setErrorMessage('Generate or activate a workout split to resume this session.');
      return;
    }

    setActiveDay(matchedDay);
    setActiveSession(inProgress);
  }

  const completedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'completed'),
    [sessions]
  );

  const inProgressSession = useMemo(
    () => sessions.find((s) => s.status === 'in_progress') ?? null,
    [sessions]
  );

  const weeklyVolumeKg = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return completedSessions
      .filter((s) => new Date(s.completed_at ?? s.started_at).getTime() >= sevenDaysAgo)
      .reduce((acc, s) => acc + Number(s.total_volume_kg), 0);
  }, [completedSessions]);

  const weeklyStreak = useMemo(
    () => computeWeeklyStreak(completedSessions),
    [completedSessions]
  );

  if (activeSession && activeDay && user) {
    const initialSets = allSets
      .filter((s) => s.session_id === activeSession.id)
      .sort((a, b) => a.set_number - b.set_number);
    const pastSets = allSets.filter((s) => s.session_id !== activeSession.id);

    return (
      <SafeAreaView className="flex-1 bg-zinc-950">
        <ActiveWorkoutView
          userId={user.id}
          session={activeSession}
          day={activeDay}
          unitSystem={unitSystem}
          pastSets={pastSets}
          initialSessionSets={initialSets}
          activeInjuries={activeInjuries}
          onCompleteSession={() => {
            setActiveSession(null);
            setActiveDay(null);
            void loadTrainingData(false);
          }}
          onDiscardSession={async () => {
            await supabase
              .from('workout_sessions')
              .delete()
              .eq('id', activeSession.id);
            setActiveSession(null);
            setActiveDay(null);
            void loadTrainingData(false);
          }}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <ScrollView
        contentContainerClassName="px-6 py-8 pb-16 gap-6"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadTrainingData(true)}
            tintColor="#FAFAFA"
          />
        }>
        {/* Header */}
        <View className="flex-row items-start justify-between gap-4">
          <View className="gap-1 flex-1">
            <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
              TRAINING
            </Text>
            <Text className="text-2xl font-bold tracking-tight text-zinc-50">
              Workout Split
            </Text>
          </View>
          {activePlan ? (
            <Pressable
              onPress={() => setShowGenerator((prev) => !prev)}
              className="rounded-xl border border-zinc-800 px-3.5 py-2 active:opacity-70">
              <Text className="text-xs font-semibold text-zinc-300">
                {showGenerator ? 'Close Setup' : 'Regenerate'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-sm text-red-200">{errorMessage}</Text>
          </View>
        ) : null}

        {activeInjuries.length > 0 ? (
          <Pressable
            onPress={() => router.push('/health/injuries')}
            className="rounded-2xl border border-amber-800/80 bg-amber-950/40 p-4 flex-row items-center justify-between gap-3 active:opacity-80">
            <View className="flex-1 gap-0.5">
              <Text className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Injury Safeguard Active ({activeInjuries.length})
              </Text>
              <Text className="text-xs text-amber-200">
                {planSafety && planSafety.locked_count > 0
                  ? `${planSafety.locked_count} lift(s) locked due to pain ≥5/10 — safe swaps ready inside session.`
                  : 'Generated splits and active workouts are guarded against your logged injuries.'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#FCD34D" />
          </Pressable>
        ) : null}

        {inProgressSession ? (
          <View className="rounded-2xl border border-emerald-800/80 bg-emerald-950/40 p-4 flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-0.5">
              <Text className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                In-Progress Workout
              </Text>
              <Text className="text-sm font-bold text-zinc-50">
                {inProgressSession.day_name}
              </Text>
            </View>
            <Pressable
              onPress={() => handleResumeSession(inProgressSession)}
              className="rounded-xl bg-zinc-50 px-4 py-2.5 active:opacity-80">
              <Text className="text-xs font-semibold text-zinc-950">Resume</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Setup / AI Split Generator */}
        {showGenerator || !activePlan ? (
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-5">
            <View className="gap-1">
              <Text className="text-base font-bold text-zinc-50">
                Generate Weekly Split
              </Text>
              <Text className="text-xs text-zinc-400">
                Tailored to your equipment, level, and fitness goal via Gemini.
              </Text>
            </View>

            <OptionGroup
              label="Equipment / Environment"
              options={WORKOUT_ENV_OPTIONS}
              value={environment}
              onChange={setEnvironment}
            />

            <OptionGroup
              label="Experience Level"
              options={LEVEL_OPTIONS}
              value={level}
              onChange={setLevel}
            />

            <View className="gap-2">
              <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                Training Days / Week
              </Text>
              <View className="flex-row gap-2">
                {DAY_COUNTS.map((count) => {
                  const active = count === daysPerWeek;
                  return (
                    <Pressable
                      key={count}
                      onPress={() => setDaysPerWeek(count)}
                      className={`flex-1 rounded-xl border py-3 items-center ${
                        active
                          ? 'border-zinc-100 bg-zinc-100'
                          : 'border-zinc-800 bg-zinc-950'
                      }`}>
                      <Text
                        className={`text-sm font-bold ${
                          active ? 'text-zinc-950' : 'text-zinc-300'
                        }`}>
                        {count}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <Pressable
              onPress={handleGeneratePlan}
              disabled={generating}
              className="flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3.5 px-4 active:opacity-80 disabled:opacity-50">
              {generating ? (
                <>
                  <ActivityIndicator size="small" color="#09090B" />
                  <Text className="text-sm font-semibold text-zinc-950">
                    Generating Split...
                  </Text>
                </>
              ) : (
                <>
                  <Ionicons name="sparkles-outline" size={16} color="#09090B" />
                  <Text className="text-sm font-semibold text-zinc-950">
                    Generate AI Split
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* Active Split Days */}
        {loading && !activePlan ? (
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 items-center">
            <ActivityIndicator color="#FAFAFA" />
          </View>
        ) : activePlan ? (
          <View className="gap-4">
            <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-lg font-bold text-zinc-50 flex-1">
                  {activePlan.name}
                </Text>
                <View className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-1">
                  <Text className="text-[11px] font-semibold text-zinc-200">
                    {activePlan.days_per_week}d/wk · {activePlan.level}
                  </Text>
                </View>
              </View>
              <Text className="text-xs leading-5 text-zinc-400">
                {activePlan.plan_json.split_summary}
              </Text>
            </View>

            {activePlan.plan_json.days.map((day) => (
              <View
                key={day.day_number}
                className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-3">
                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-1 gap-0.5">
                    <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                      Day {day.day_number}
                    </Text>
                    <Text className="text-base font-bold text-zinc-50">
                      {day.day_name}
                    </Text>
                    <Text className="text-xs text-zinc-400">{day.focus}</Text>
                  </View>

                  <Pressable
                    onPress={() => void handleStartDay(day)}
                    disabled={startingDay !== null}
                    className="rounded-xl bg-zinc-50 px-4 py-2.5 active:opacity-80 disabled:opacity-50">
                    {startingDay === day.day_number ? (
                      <ActivityIndicator size="small" color="#09090B" />
                    ) : (
                      <Text className="text-xs font-semibold text-zinc-950">
                        Start Session
                      </Text>
                    )}
                  </Pressable>
                </View>

                <View className="gap-1.5 border-t border-zinc-800/80 pt-3">
                  {day.exercises.map((ex, idx) => (
                    <View
                      key={idx}
                      className="flex-row items-center justify-between gap-2">
                      <Text className="text-xs text-zinc-200 flex-1" numberOfLines={1}>
                        • {ex.exercise_name}
                      </Text>
                      <Text className="text-xs text-zinc-400">
                        {ex.target_sets}×{ex.rep_range_min}-{ex.rep_range_max}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {/* Workout History & Consistency */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
          <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            History & Consistency
          </Text>

          <View className="flex-row gap-2.5">
            <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 p-3 gap-1">
              <Text className="text-[11px] text-zinc-400">Completed</Text>
              <Text className="text-lg font-bold text-zinc-50">
                {completedSessions.length}
              </Text>
            </View>
            <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 p-3 gap-1">
              <Text className="text-[11px] text-zinc-400">7d Volume</Text>
              <Text className="text-lg font-bold text-zinc-50">
                {formatWeight(weeklyVolumeKg, unitSystem)}
              </Text>
            </View>
            <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 p-3 gap-1">
              <Text className="text-[11px] text-zinc-400">Wk Streak</Text>
              <Text className="text-lg font-bold text-zinc-50">
                {weeklyStreak} {weeklyStreak === 1 ? 'wk' : 'wks'}
              </Text>
            </View>
          </View>

          {completedSessions.length === 0 ? (
            <Text className="text-xs text-zinc-500">
              No completed sessions yet. Start a day above to log sets and track PRs.
            </Text>
          ) : (
            <View className="gap-2">
              {completedSessions.slice(0, 8).map((item) => (
                <View
                  key={item.id}
                  className="flex-row items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5">
                  <View className="gap-0.5">
                    <Text className="text-sm font-semibold text-zinc-100">
                      {item.day_name}
                    </Text>
                    <Text className="text-[11px] text-zinc-500">
                      {new Date(
                        item.completed_at ?? item.started_at
                      ).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text className="text-xs font-semibold text-zinc-300">
                    {formatWeight(Number(item.total_volume_kg), unitSystem)} vol
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
