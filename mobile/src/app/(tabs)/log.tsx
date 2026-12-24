import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { supabase } from '@/lib/supabase';
import {
  formatMeasurement,
  formatMeasurementDelta,
  formatWeight,
  formatWeightDelta,
  parseMeasurementInputToCm,
  parseWeightInputToKg,
} from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type { BodyLog, UnitSystem } from '@/types/database';

type TapeFieldKey =
  | 'waist_cm'
  | 'chest_cm'
  | 'arms_cm'
  | 'shoulders_cm'
  | 'thighs_cm'
  | 'hips_cm';

interface TapeFieldMeta {
  key: TapeFieldKey;
  label: string;
  metricPlaceholder: string;
  imperialPlaceholder: string;
}

const TAPE_FIELDS: TapeFieldMeta[] = [
  { key: 'waist_cm', label: 'Waist', metricPlaceholder: '81.0', imperialPlaceholder: '31.9' },
  { key: 'chest_cm', label: 'Chest', metricPlaceholder: '102.0', imperialPlaceholder: '40.2' },
  { key: 'arms_cm', label: 'Arms', metricPlaceholder: '36.5', imperialPlaceholder: '14.4' },
  { key: 'shoulders_cm', label: 'Shoulders', metricPlaceholder: '118.0', imperialPlaceholder: '46.5' },
  { key: 'thighs_cm', label: 'Thighs', metricPlaceholder: '58.0', imperialPlaceholder: '22.8' },
  { key: 'hips_cm', label: 'Hips', metricPlaceholder: '96.0', imperialPlaceholder: '37.8' },
];

type TapeInputState = Record<TapeFieldKey, string>;

const EMPTY_TAPE_INPUTS: TapeInputState = {
  waist_cm: '',
  chest_cm: '',
  arms_cm: '',
  shoulders_cm: '',
  thighs_cm: '',
  hips_cm: '',
};

export default function LogScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const unitSystem: UnitSystem = profile?.unit_system ?? 'metric';
  const weightUnit = unitSystem === 'imperial' ? 'lbs' : 'kg';
  const tapeUnit = unitSystem === 'imperial' ? 'in' : 'cm';

  const [weightInput, setWeightInput] = useState('');
  const [showTapeInputs, setShowTapeInputs] = useState(false);
  const [tapeInputs, setTapeInputs] = useState<TapeInputState>(EMPTY_TAPE_INPUTS);

  const [logs, setLogs] = useState<BodyLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const fetchLogs = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoadingLogs(true);
      }
      setHistoryError(null);

      try {
        const { data, error } = await supabase
          .from('body_logs')
          .select('*')
          .eq('user_id', user.id)
          .order('logged_at', { ascending: false })
          .returns<BodyLog[]>();

        if (error) {
          setHistoryError(error.message);
        } else {
          setLogs(data ?? []);
        }
      } catch (err) {
        setHistoryError(err instanceof Error ? err.message : 'Unable to load body logs.');
      } finally {
        setLoadingLogs(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useFocusEffect(
    useCallback(() => {
      fetchLogs(false);
    }, [fetchLogs])
  );

  function updateTapeField(key: TapeFieldKey, value: string) {
    setTapeInputs((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSaveLog() {
    setFormError(null);
    setFormSuccess(null);

    if (!user) {
      setFormError('You must be signed in to log measurements.');
      return;
    }

    const weightResult = parseWeightInputToKg(weightInput, unitSystem);
    if (!weightResult.ok) {
      setFormError(weightResult.error);
      return;
    }

    const parsedTape: Record<TapeFieldKey, number | null> = {
      waist_cm: null,
      chest_cm: null,
      arms_cm: null,
      shoulders_cm: null,
      thighs_cm: null,
      hips_cm: null,
    };

    for (const field of TAPE_FIELDS) {
      const parsed = parseMeasurementInputToCm(
        tapeInputs[field.key],
        field.label,
        unitSystem
      );
      if (!parsed.ok) {
        setFormError(parsed.error);
        return;
      }
      parsedTape[field.key] = parsed.valueCm;
    }

    setSaving(true);
    try {
      const { data, error } = await supabase
        .from('body_logs')
        .insert({
          user_id: user.id,
          weight_kg: weightResult.valueKg,
          waist_cm: parsedTape.waist_cm,
          chest_cm: parsedTape.chest_cm,
          arms_cm: parsedTape.arms_cm,
          shoulders_cm: parsedTape.shoulders_cm,
          thighs_cm: parsedTape.thighs_cm,
          hips_cm: parsedTape.hips_cm,
        })
        .select('*')
        .single<BodyLog>();

      if (error) {
        setFormError(error.message);
        return;
      }

      if (data) {
        setLogs((prev) => [data, ...prev]);
      } else {
        await fetchLogs(false);
      }

      setWeightInput('');
      setTapeInputs(EMPTY_TAPE_INPUTS);
      setFormSuccess(`Logged ${formatWeight(weightResult.valueKg, unitSystem)}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save log entry.');
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete(logId: string) {
    if (!user) return;
    setDeletingId(logId);
    setHistoryError(null);
    try {
      const { error } = await supabase
        .from('body_logs')
        .delete()
        .eq('id', logId)
        .eq('user_id', user.id);

      if (error) {
        setHistoryError(error.message);
        return;
      }

      setLogs((prev) => prev.filter((item) => item.id !== logId));
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to delete log entry.');
    } finally {
      setDeletingId(null);
    }
  }

  function confirmDelete(log: BodyLog) {
    const label = `${formatWeight(log.weight_kg, unitSystem)} on ${new Date(
      log.logged_at
    ).toLocaleDateString()}`;

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`Delete log (${label})?`)) {
        void executeDelete(log.id);
      }
      return;
    }

    Alert.alert('Delete Log Entry', `Remove ${label}? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void executeDelete(log.id);
        },
      },
    ]);
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerClassName="px-6 py-8 pb-16 gap-6"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchLogs(true)}
              tintColor="#FAFAFA"
            />
          }>
          {/* Header */}
          <View className="flex-row items-start justify-between gap-4">
            <View className="gap-1">
              <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
                BODY LOG
              </Text>
              <Text className="text-2xl font-bold tracking-tight text-zinc-50">
                Weight & Tape
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Pressable
                onPress={() => router.push('/analytics')}
                accessibilityLabel="Open Progress Analytics"
                className="rounded-full border border-zinc-800 bg-zinc-900 p-2 active:opacity-75">
                <Ionicons name="stats-chart-outline" size={16} color="#34D399" />
              </Pressable>
              <View className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5">
                <Text className="text-xs font-semibold text-zinc-300">
                  {weightUnit} / {tapeUnit}
                </Text>
              </View>
            </View>
          </View>

          {/* Quick Log Form */}
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
            <View className="gap-2">
              <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                Weight ({weightUnit}) *
              </Text>
              <TextInput
                value={weightInput}
                onChangeText={(text) => {
                  setWeightInput(text);
                  if (formSuccess) setFormSuccess(null);
                }}
                placeholder={unitSystem === 'imperial' ? '172.4' : '78.2'}
                placeholderTextColor="#52525B"
                keyboardType="decimal-pad"
                editable={!saving}
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3.5 text-lg font-semibold text-zinc-50"
              />
            </View>

            <Pressable
              onPress={() => setShowTapeInputs((prev) => !prev)}
              className="flex-row items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 active:opacity-80">
              <Text className="text-sm font-medium text-zinc-200">
                Tape Measurements (Optional · {tapeUnit})
              </Text>
              <Ionicons
                name={showTapeInputs ? 'chevron-up' : 'chevron-down'}
                size={16}
                color="#A1A1AA"
              />
            </Pressable>

            {showTapeInputs ? (
              <View className="flex-row flex-wrap gap-3">
                {TAPE_FIELDS.map((field) => (
                  <View key={field.key} className="w-[48%] gap-1.5">
                    <Text className="text-xs font-medium text-zinc-400">
                      {field.label} ({tapeUnit})
                    </Text>
                    <TextInput
                      value={tapeInputs[field.key]}
                      onChangeText={(val) => updateTapeField(field.key, val)}
                      placeholder={
                        unitSystem === 'imperial'
                          ? field.imperialPlaceholder
                          : field.metricPlaceholder
                      }
                      placeholderTextColor="#52525B"
                      keyboardType="decimal-pad"
                      editable={!saving}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-50"
                    />
                  </View>
                ))}
              </View>
            ) : null}

            {formError ? (
              <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
                <Text className="text-sm text-red-300">{formError}</Text>
              </View>
            ) : null}

            {formSuccess ? (
              <View className="rounded-xl border border-emerald-800/80 bg-emerald-950/50 px-4 py-3">
                <Text className="text-sm text-emerald-300">{formSuccess}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleSaveLog}
              disabled={saving}
              className="items-center justify-center rounded-xl bg-zinc-50 py-3.5 active:opacity-80 disabled:opacity-50">
              {saving ? (
                <ActivityIndicator color="#09090B" />
              ) : (
                <Text className="text-sm font-semibold text-zinc-950">Save Log Entry</Text>
              )}
            </Pressable>
          </View>

          {/* History List */}
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                History
              </Text>
              <Text className="text-xs text-zinc-500">
                {logs.length} {logs.length === 1 ? 'entry' : 'entries'}
              </Text>
            </View>

            {historyError ? (
              <View className="rounded-2xl border border-red-900/80 bg-red-950/60 p-4">
                <Text className="text-sm text-red-300">{historyError}</Text>
              </View>
            ) : null}

            {loadingLogs && logs.length === 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 items-center">
                <ActivityIndicator color="#FAFAFA" />
              </View>
            ) : logs.length === 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
                <Text className="text-sm text-zinc-400">
                  No logs recorded yet. Add your weight above to start tracking reality.
                </Text>
              </View>
            ) : (
              logs.map((entry, index) => {
                const previous = logs[index + 1] ?? null;
                const weightDelta = previous
                  ? formatWeightDelta(entry.weight_kg, previous.weight_kg, unitSystem)
                  : null;

                const recordedTapes = TAPE_FIELDS.filter(
                  (field) => entry[field.key] !== null
                );

                return (
                  <View
                    key={entry.id}
                    className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-3">
                    <View className="flex-row items-start justify-between gap-3">
                      <View className="gap-0.5">
                        <View className="flex-row items-baseline gap-2.5">
                          <Text className="text-xl font-bold text-zinc-50">
                            {formatWeight(entry.weight_kg, unitSystem)}
                          </Text>
                          {weightDelta ? (
                            <Text className="text-xs font-semibold text-zinc-400">
                              {weightDelta}
                            </Text>
                          ) : (
                            <Text className="text-xs text-zinc-500">Baseline</Text>
                          )}
                        </View>
                        <Text className="text-xs text-zinc-500">
                          {new Date(entry.logged_at).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => confirmDelete(entry)}
                        disabled={deletingId === entry.id}
                        className="rounded-lg border border-zinc-800 px-3 py-1.5 active:opacity-70 disabled:opacity-40">
                        {deletingId === entry.id ? (
                          <ActivityIndicator size="small" color="#A1A1AA" />
                        ) : (
                          <Text className="text-xs font-medium text-zinc-400">Delete</Text>
                        )}
                      </Pressable>
                    </View>

                    {recordedTapes.length > 0 ? (
                      <View className="flex-row flex-wrap gap-2 border-t border-zinc-800/80 pt-3">
                        {recordedTapes.map((field) => {
                          const currentVal = entry[field.key];
                          if (currentVal === null) return null;
                          const prevVal = previous ? previous[field.key] : null;
                          const deltaText =
                            prevVal !== null
                              ? formatMeasurementDelta(currentVal, prevVal, unitSystem)
                              : null;

                          return (
                            <View
                              key={field.key}
                              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                              <Text className="text-xs text-zinc-300">
                                {field.label}:{' '}
                                <Text className="font-semibold text-zinc-100">
                                  {formatMeasurement(currentVal, unitSystem)}
                                </Text>
                                {deltaText ? (
                                  <Text className="text-zinc-400"> ({deltaText})</Text>
                                ) : null}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
