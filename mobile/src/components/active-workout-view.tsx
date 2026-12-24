import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  type ActiveInjuryInput,
  type ExerciseSafetyResult,
  type OverloadStatus,
  type ProgressiveOverloadResponse,
  evaluateProgressiveOverload,
  filterWorkoutForInjuries,
} from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { formatWeight, kgToLbs, lbsToKg } from '@/lib/units';
import type {
  UnitSystem,
  UserInjury,
  WorkoutDayPlan,
  WorkoutExercisePlan,
  WorkoutSession,
  WorkoutSet,
} from '@/types/database';

interface ActiveWorkoutViewProps {
  userId: string;
  session: WorkoutSession;
  day: WorkoutDayPlan;
  unitSystem: UnitSystem;
  pastSets: WorkoutSet[];
  initialSessionSets: WorkoutSet[];
  activeInjuries: UserInjury[];
  onCompleteSession: (completed: WorkoutSession, finalSets: WorkoutSet[]) => void;
  onDiscardSession: () => void;
}

const OVERLOAD_BADGE: Record<
  OverloadStatus,
  { label: string; badgeClass: string; textClass: string }
> = {
  baseline: {
    label: 'Baseline',
    badgeClass: 'border-zinc-700 bg-zinc-800',
    textClass: 'text-zinc-300',
  },
  increase_weight: {
    label: 'Bump Weight',
    badgeClass: 'border-emerald-800 bg-emerald-950/60',
    textClass: 'text-emerald-300',
  },
  increase_reps: {
    label: 'Add Reps',
    badgeClass: 'border-sky-800 bg-sky-950/60',
    textClass: 'text-sky-300',
  },
  hold_weight: {
    label: 'Hold Weight',
    badgeClass: 'border-amber-800 bg-amber-950/60',
    textClass: 'text-amber-300',
  },
};

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ActiveWorkoutView({
  userId,
  session,
  day,
  unitSystem,
  pastSets,
  initialSessionSets,
  activeInjuries,
  onCompleteSession,
  onDiscardSession,
}: ActiveWorkoutViewProps) {
  const weightUnit = unitSystem === 'imperial' ? 'lbs' : 'kg';

  const [sessionSets, setSessionSets] = useState<WorkoutSet[]>(initialSessionSets);
  const [swappedMap, setSwappedMap] = useState<Record<number, string | null>>({});
  const [safetyMap, setSafetyMap] = useState<Record<number, ExerciseSafetyResult>>({});
  const [redFlagMsg, setRedFlagMsg] = useState<string | null>(null);
  const [overloadMap, setOverloadMap] = useState<
    Record<string, ProgressiveOverloadResponse>
  >({});

  const [weightInputs, setWeightInputs] = useState<Record<string, string>>({});
  const [repInputs, setRepInputs] = useState<Record<string, string>>({});
  const [rpeInputs, setRpeInputs] = useState<Record<string, string>>({});

  const [restSecondsLeft, setRestSecondsLeft] = useState<number>(0);
  const [loggingExercise, setLoggingExercise] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (restSecondsLeft <= 0) return;
    const id = setInterval(() => {
      setRestSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [restSecondsLeft]);

  const getActiveName = useCallback(
    (ex: WorkoutExercisePlan, idx: number) =>
      swappedMap[idx] ?? ex.exercise_name,
    [swappedMap]
  );

  // Deterministic Injury Safety Guard
  useEffect(() => {
    const nonResolved = activeInjuries.filter((i) => i.status !== 'resolved');
    if (nonResolved.length === 0) {
      setSafetyMap({});
      setRedFlagMsg(null);
      return;
    }

    const injuryInputs: ActiveInjuryInput[] = nonResolved.map((i) => ({
      body_part: i.body_part,
      injury_label: i.injury_label,
      pain_level: i.pain_level,
      status: i.status,
      movement_limitations: i.movement_limitations,
    }));

    void filterWorkoutForInjuries({
      active_injuries: injuryInputs,
      days: [
        {
          day_number: day.day_number,
          day_name: day.day_name,
          exercises: day.exercises.map((ex, idx) => ({
            exercise_name: getActiveName(ex, idx),
            swap_alternative: ex.swap_alternative,
          })),
        },
      ],
    })
      .then((res) => {
        const nextMap: Record<number, ExerciseSafetyResult> = {};
        res.results.forEach((item, idx) => {
          nextMap[idx] = item;
        });
        setSafetyMap(nextMap);
        setRedFlagMsg(res.red_flag_triggered ? res.red_flag_message : null);
      })
      .catch(() => {
        // Non-blocking fallback
      });
  }, [activeInjuries, day, getActiveName]);

  const refreshOverloadForExercise = useCallback(
    async (exerciseName: string, ex: WorkoutExercisePlan, currentSets: WorkoutSet[]) => {
      const pastForEx = pastSets
        .filter((s) => s.exercise_name.toLowerCase() === exerciseName.toLowerCase())
        .map((s) => ({
          session_id: s.session_id,
          set_number: s.set_number,
          reps: s.reps,
          weight_kg: Number(s.weight_kg),
          logged_at: s.logged_at,
        }));

      const currentForEx = currentSets
        .filter((s) => s.exercise_name.toLowerCase() === exerciseName.toLowerCase())
        .map((s) => ({
          session_id: s.session_id,
          set_number: s.set_number,
          reps: s.reps,
          weight_kg: Number(s.weight_kg),
          logged_at: s.logged_at,
        }));

      try {
        const res = await evaluateProgressiveOverload({
          exercise_name: exerciseName,
          target_sets: ex.target_sets,
          rep_range_min: ex.rep_range_min,
          rep_range_max: ex.rep_range_max,
          past_sets: pastForEx,
          current_session_sets: currentForEx,
        });

        setOverloadMap((prev) => ({ ...prev, [exerciseName]: res }));

        setWeightInputs((prev) => {
          if (prev[exerciseName] !== undefined) return prev;
          if (res.recommended_weight_kg !== null) {
            const displayVal =
              unitSystem === 'imperial'
                ? kgToLbs(res.recommended_weight_kg).toFixed(1)
                : res.recommended_weight_kg.toFixed(1);
            return { ...prev, [exerciseName]: displayVal };
          }
          return prev;
        });

        setRepInputs((prev) => {
          if (prev[exerciseName] !== undefined) return prev;
          return { ...prev, [exerciseName]: String(res.recommended_reps) };
        });
      } catch {
        // Non-blocking
      }
    },
    [pastSets, unitSystem]
  );

  useEffect(() => {
    day.exercises.forEach((ex, idx) => {
      const activeName = getActiveName(ex, idx);
      void refreshOverloadForExercise(activeName, ex, sessionSets);
    });
  }, [day.exercises, getActiveName, refreshOverloadForExercise, sessionSets]);

  const totalVolumeKg = useMemo(
    () =>
      sessionSets.reduce(
        (acc, s) => acc + Number(s.weight_kg) * Number(s.reps),
        0
      ),
    [sessionSets]
  );

  async function handleLogSet(ex: WorkoutExercisePlan, idx: number) {
    const safety = safetyMap[idx];
    if (safety?.locked) {
      setErrorMessage(
        `Exercise locked due to ${safety.matched_injury_label} (${safety.pain_level}/10). Tap "Swap to Safe Alternative" first.`
      );
      return;
    }

    const activeName = getActiveName(ex, idx);
    setErrorMessage(null);

    const rawWeight = (weightInputs[activeName] ?? '0').trim();
    const parsedWeight = rawWeight === '' ? 0 : Number.parseFloat(rawWeight);
    if (!Number.isFinite(parsedWeight) || parsedWeight < 0 || parsedWeight > 1200) {
      setErrorMessage(`Enter a valid weight in ${weightUnit} (0 or higher).`);
      return;
    }

    const parsedReps = Number.parseInt((repInputs[activeName] ?? '').trim(), 10);
    if (!Number.isFinite(parsedReps) || parsedReps < 1 || parsedReps > 200) {
      setErrorMessage('Enter valid reps (1 - 200).');
      return;
    }

    const rawRpe = (rpeInputs[activeName] ?? '').trim();
    let parsedRpe: number | null = null;
    if (rawRpe !== '') {
      parsedRpe = Number.parseFloat(rawRpe);
      if (!Number.isFinite(parsedRpe) || parsedRpe < 1 || parsedRpe > 10) {
        setErrorMessage('RPE must be between 1 and 10 (or leave blank).');
        return;
      }
    }

    const weightKg =
      unitSystem === 'imperial' ? lbsToKg(parsedWeight) : Number(parsedWeight.toFixed(2));

    const existingForEx = sessionSets.filter(
      (s) => s.exercise_name.toLowerCase() === activeName.toLowerCase()
    );
    const nextSetNumber = existingForEx.length + 1;
    const nowIso = new Date().toISOString();

    setLoggingExercise(activeName);
    try {
      let isPr = false;
      try {
        const pastForEx = pastSets
          .filter((s) => s.exercise_name.toLowerCase() === activeName.toLowerCase())
          .map((s) => ({
            session_id: s.session_id,
            set_number: s.set_number,
            reps: s.reps,
            weight_kg: Number(s.weight_kg),
            logged_at: s.logged_at,
          }));
        const candidateCurrent = [
          ...existingForEx.map((s) => ({
            session_id: s.session_id,
            set_number: s.set_number,
            reps: s.reps,
            weight_kg: Number(s.weight_kg),
            logged_at: s.logged_at,
          })),
          {
            session_id: session.id,
            set_number: nextSetNumber,
            reps: parsedReps,
            weight_kg: weightKg,
            logged_at: nowIso,
          },
        ];

        const overloadRes = await evaluateProgressiveOverload({
          exercise_name: activeName,
          target_sets: ex.target_sets,
          rep_range_min: ex.rep_range_min,
          rep_range_max: ex.rep_range_max,
          past_sets: pastForEx,
          current_session_sets: candidateCurrent,
        });
        isPr =
          overloadRes.current_set_pr_flags[
            overloadRes.current_set_pr_flags.length - 1
          ] ?? false;
      } catch {
        isPr = false;
      }

      const { data, error } = await supabase
        .from('workout_sets')
        .insert({
          session_id: session.id,
          user_id: userId,
          exercise_name: activeName,
          set_number: nextSetNumber,
          reps: parsedReps,
          weight_kg: weightKg,
          rpe: parsedRpe,
          is_pr: isPr,
          logged_at: nowIso,
        })
        .select('*')
        .single<WorkoutSet>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Failed to save set.');
        return;
      }

      const updatedSets = [...sessionSets, data];
      setSessionSets(updatedSets);

      const newVol = updatedSets.reduce(
        (acc, s) => acc + Number(s.weight_kg) * Number(s.reps),
        0
      );
      await supabase
        .from('workout_sessions')
        .update({ total_volume_kg: Number(newVol.toFixed(2)) })
        .eq('id', session.id);

      setRestSecondsLeft(ex.rest_seconds);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save set.');
    } finally {
      setLoggingExercise(null);
    }
  }

  async function handleDeleteSet(setId: string) {
    const { error } = await supabase.from('workout_sets').delete().eq('id', setId);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    const updatedSets = sessionSets.filter((s) => s.id !== setId);
    setSessionSets(updatedSets);
    const newVol = updatedSets.reduce(
      (acc, s) => acc + Number(s.weight_kg) * Number(s.reps),
      0
    );
    await supabase
      .from('workout_sessions')
      .update({ total_volume_kg: Number(newVol.toFixed(2)) })
      .eq('id', session.id);
  }

  async function handleFinishWorkout() {
    setFinishing(true);
    setErrorMessage(null);
    try {
      const completedAt = new Date().toISOString();
      const { data, error } = await supabase
        .from('workout_sessions')
        .update({
          status: 'completed',
          completed_at: completedAt,
          total_volume_kg: Number(totalVolumeKg.toFixed(2)),
        })
        .eq('id', session.id)
        .select('*')
        .single<WorkoutSession>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Unable to complete workout session.');
        return;
      }
      onCompleteSession(data, sessionSets);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete workout.'
      );
    } finally {
      setFinishing(false);
    }
  }

  function confirmDiscard() {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm('Discard this active session?')) {
        onDiscardSession();
      }
      return;
    }
    Alert.alert('Discard Session', 'Delete this in-progress workout and its sets?', [
      { text: 'Keep Training', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onDiscardSession },
    ]);
  }

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Sticky Session Header + Rest Timer */}
      <View className="px-6 pt-6 pb-4 border-b border-zinc-900 bg-zinc-950 gap-3">
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1">
            <Text className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
              ACTIVE SESSION
            </Text>
            <Text className="text-xl font-bold text-zinc-50" numberOfLines={1}>
              {day.day_name}
            </Text>
            <Text className="text-xs text-zinc-400">
              {sessionSets.length} sets · Volume{' '}
              {formatWeight(totalVolumeKg, unitSystem)}
            </Text>
          </View>

          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={confirmDiscard}
              className="rounded-xl border border-zinc-800 px-3 py-2.5 active:opacity-70">
              <Text className="text-xs font-semibold text-zinc-400">Discard</Text>
            </Pressable>
            <Pressable
              onPress={handleFinishWorkout}
              disabled={finishing}
              className="rounded-xl bg-zinc-50 px-4 py-2.5 active:opacity-80 disabled:opacity-50">
              {finishing ? (
                <ActivityIndicator size="small" color="#09090B" />
              ) : (
                <Text className="text-xs font-semibold text-zinc-950">Finish</Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Inline Rest Timer */}
        <View className="flex-row items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5">
          <View className="flex-row items-center gap-2">
            <Ionicons
              name="timer-outline"
              size={16}
              color={restSecondsLeft > 0 ? '#10B981' : '#71717A'}
            />
            <Text className="text-xs font-semibold text-zinc-300">
              Rest:{' '}
              <Text className="font-bold text-zinc-50">
                {restSecondsLeft > 0 ? formatTimer(restSecondsLeft) : 'Ready'}
              </Text>
            </Text>
          </View>

          <View className="flex-row items-center gap-1.5">
            {[60, 90, 120].map((sec) => (
              <Pressable
                key={sec}
                onPress={() => setRestSecondsLeft(sec)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 active:opacity-75">
                <Text className="text-[11px] font-semibold text-zinc-300">
                  {sec}s
                </Text>
              </Pressable>
            ))}
            {restSecondsLeft > 0 ? (
              <Pressable
                onPress={() => setRestSecondsLeft(0)}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1">
                <Text className="text-[11px] font-semibold text-zinc-200">Stop</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerClassName="px-6 py-5 pb-16 gap-5"
        keyboardShouldPersistTaps="handled">
        {redFlagMsg ? (
          <View className="rounded-xl border border-red-800 bg-red-950/60 px-4 py-3 flex-row items-start gap-2.5">
            <Ionicons name="warning-outline" size={18} color="#FCA5A5" />
            <Text className="flex-1 text-xs leading-5 text-red-200">{redFlagMsg}</Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-xs text-red-200">{errorMessage}</Text>
          </View>
        ) : null}

        {day.exercises.map((ex, idx) => {
          const activeName = getActiveName(ex, idx);
          const isSwapped = swappedMap[idx] != null;
          const safety = safetyMap[idx];
          const isLocked = Boolean(safety?.locked);
          const isCaution = safety?.risk_level === 'caution';
          const overload = overloadMap[activeName];
          const badge = overload ? OVERLOAD_BADGE[overload.status] : null;
          const loggedForEx = sessionSets.filter(
            (s) => s.exercise_name.toLowerCase() === activeName.toLowerCase()
          );
          const isLoggingThis = loggingExercise === activeName;

          return (
            <View
              key={`${idx}-${ex.exercise_name}`}
              className={`rounded-2xl border p-4 gap-3.5 ${
                isLocked
                  ? 'border-amber-800/80 bg-zinc-900'
                  : 'border-zinc-800 bg-zinc-900'
              }`}>
              {/* Exercise Header + Swap Button */}
              <View className="flex-row items-start justify-between gap-3">
                <View className="flex-1 gap-1">
                  <Text className="text-base font-bold text-zinc-50">
                    {activeName}
                  </Text>
                  <Text className="text-xs text-zinc-400">
                    Target: {ex.target_sets} × {ex.rep_range_min}-{ex.rep_range_max} reps ·{' '}
                    {ex.rest_seconds}s rest
                  </Text>
                </View>
                <Pressable
                  onPress={() =>
                    setSwappedMap((prev) => ({
                      ...prev,
                      [idx]: isSwapped ? null : ex.swap_alternative,
                    }))
                  }
                  className="flex-row items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 active:opacity-75">
                  <Ionicons name="swap-horizontal" size={13} color="#D4D4D8" />
                  <Text className="text-[11px] font-semibold text-zinc-300">
                    {isSwapped ? 'Original' : 'Swap'}
                  </Text>
                </Pressable>
              </View>

              {/* Injury Safeguard Lock / Caution Banner */}
              {isLocked && safety ? (
                <View className="rounded-xl border border-amber-800 bg-amber-950/50 p-3.5 gap-2.5">
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="lock-closed-outline" size={14} color="#FCD34D" />
                      <Text className="text-xs font-bold text-amber-300">
                        LOCKED · {safety.matched_injury_label} ({safety.pain_level}/10)
                      </Text>
                    </View>
                  </View>
                  <Text className="text-xs leading-5 text-amber-200">
                    {safety.reason}
                  </Text>
                  {safety.safe_alternative ? (
                    <Pressable
                      onPress={() =>
                        setSwappedMap((prev) => ({
                          ...prev,
                          [idx]: safety.safe_alternative,
                        }))
                      }
                      className="rounded-xl bg-amber-400 py-2.5 px-3 items-center active:opacity-80">
                      <Text className="text-xs font-bold text-zinc-950">
                        Swap to Safe Alternative: {safety.safe_alternative}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : isCaution && safety ? (
                <View className="rounded-xl border border-zinc-700 bg-zinc-950 p-3 gap-2">
                  <Text className="text-[11px] font-semibold text-amber-300">
                    Caution ({safety.matched_injury_label} · {safety.pain_level}/10)
                  </Text>
                  <Text className="text-xs text-zinc-400">{safety.reason}</Text>
                  {safety.safe_alternative ? (
                    <Pressable
                      onPress={() =>
                        setSwappedMap((prev) => ({
                          ...prev,
                          [idx]: safety.safe_alternative,
                        }))
                      }
                      className="self-start rounded-lg border border-zinc-700 px-2.5 py-1.5 active:opacity-75">
                      <Text className="text-[11px] font-semibold text-zinc-200">
                        Swap to: {safety.safe_alternative}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {/* Deterministic Progressive Overload Hint */}
              {overload && badge ? (
                <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 gap-1.5">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Overload Target
                    </Text>
                    <View className={`rounded-full border px-2 py-0.5 ${badge.badgeClass}`}>
                      <Text className={`text-[10px] font-semibold ${badge.textClass}`}>
                        {badge.label}
                      </Text>
                    </View>
                  </View>
                  <Text className="text-xs text-zinc-300">
                    {overload.recommendation}
                  </Text>
                </View>
              ) : null}

              {/* Logged Sets */}
              {loggedForEx.length > 0 ? (
                <View className="gap-2">
                  {loggedForEx.map((setRow) => (
                    <View
                      key={setRow.id}
                      className="flex-row items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                      <View className="flex-row items-center gap-2.5">
                        <Text className="text-xs font-semibold text-zinc-500">
                          Set {setRow.set_number}
                        </Text>
                        <Text className="text-sm font-semibold text-zinc-100">
                          {formatWeight(Number(setRow.weight_kg), unitSystem)} ×{' '}
                          {setRow.reps}
                        </Text>
                        {setRow.rpe !== null ? (
                          <Text className="text-xs text-zinc-400">
                            @{setRow.rpe}
                          </Text>
                        ) : null}
                        {setRow.is_pr ? (
                          <View className="rounded-full border border-emerald-700 bg-emerald-950 px-2 py-0.5">
                            <Text className="text-[10px] font-bold text-emerald-300">
                              PR
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Pressable
                        onPress={() => void handleDeleteSet(setRow.id)}
                        className="px-2 py-1 active:opacity-60">
                        <Ionicons name="trash-outline" size={14} color="#71717A" />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              {/* Fast Set Input Row */}
              <View className="flex-row items-end gap-2 pt-1">
                <View className="flex-1 gap-1">
                  <Text className="text-[10px] font-semibold uppercase text-zinc-400">
                    Weight ({weightUnit})
                  </Text>
                  <TextInput
                    value={weightInputs[activeName] ?? ''}
                    onChangeText={(val) =>
                      setWeightInputs((prev) => ({ ...prev, [activeName]: val }))
                    }
                    placeholder="0"
                    placeholderTextColor="#52525B"
                    keyboardType="decimal-pad"
                    editable={!isLoggingThis && !isLocked}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm font-semibold text-zinc-50"
                  />
                </View>

                <View className="w-20 gap-1">
                  <Text className="text-[10px] font-semibold uppercase text-zinc-400">
                    Reps
                  </Text>
                  <TextInput
                    value={repInputs[activeName] ?? String(ex.rep_range_min)}
                    onChangeText={(val) =>
                      setRepInputs((prev) => ({ ...prev, [activeName]: val }))
                    }
                    placeholder={String(ex.rep_range_min)}
                    placeholderTextColor="#52525B"
                    keyboardType="number-pad"
                    editable={!isLoggingThis && !isLocked}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm font-semibold text-zinc-50"
                  />
                </View>

                <View className="w-16 gap-1">
                  <Text className="text-[10px] font-semibold uppercase text-zinc-400">
                    RPE
                  </Text>
                  <TextInput
                    value={rpeInputs[activeName] ?? ''}
                    onChangeText={(val) =>
                      setRpeInputs((prev) => ({ ...prev, [activeName]: val }))
                    }
                    placeholder="8"
                    placeholderTextColor="#52525B"
                    keyboardType="decimal-pad"
                    editable={!isLoggingThis && !isLocked}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-50"
                  />
                </View>

                <Pressable
                  onPress={() => void handleLogSet(ex, idx)}
                  disabled={isLoggingThis || isLocked}
                  className="rounded-xl bg-zinc-50 px-3.5 py-2.5 items-center justify-center active:opacity-80 disabled:opacity-35"
                  style={{ height: 42 }}>
                  {isLoggingThis ? (
                    <ActivityIndicator size="small" color="#09090B" />
                  ) : (
                    <Text className="text-xs font-bold text-zinc-950">
                      {isLocked ? 'Locked' : '+ Set'}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
