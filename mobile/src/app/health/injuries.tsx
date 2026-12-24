import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  type InjuryProtocol,
  fetchInjuryProtocols,
} from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import type { InjuryLog, UserInjury } from '@/types/database';

type ScreenSegment = 'injuries' | 'rehab';

const PAIN_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function painBadgeMeta(pain: number): {
  label: string;
  badgeClass: string;
  textClass: string;
} {
  if (pain >= 8) {
    return {
      label: `${pain}/10 · Red Flag`,
      badgeClass: 'border-red-800 bg-red-950/70',
      textClass: 'text-red-300',
    };
  }
  if (pain >= 5) {
    return {
      label: `${pain}/10 · Locked`,
      badgeClass: 'border-amber-800 bg-amber-950/60',
      textClass: 'text-amber-300',
    };
  }
  return {
    label: `${pain}/10 · Caution`,
    badgeClass: 'border-zinc-700 bg-zinc-800',
    textClass: 'text-zinc-200',
  };
}

export default function InjuriesScreen() {
  const router = useRouter();
  const { user } = useAuth();

  const [segment, setSegment] = useState<ScreenSegment>('injuries');
  const [protocols, setProtocols] = useState<InjuryProtocol[]>([]);
  const [disclaimer, setDisclaimer] = useState(
    'Informational tracking & general mobility reference only—not a medical diagnosis or physiotherapy prescription. Consult a qualified clinician for persistent or sharp pain.'
  );
  const [injuries, setInjuries] = useState<UserInjury[]>([]);
  const [injuryLogs, setInjuryLogs] = useState<InjuryLog[]>([]);

  const [showNewForm, setShowNewForm] = useState(false);
  const [selectedProtocolId, setSelectedProtocolId] = useState<string>(
    'shoulder_impingement'
  );
  const [newPainLevel, setNewPainLevel] = useState<number>(5);
  const [newLimitations, setNewLimitations] = useState('');

  // Per-injury check-in state
  const [checkInInjuryId, setCheckInInjuryId] = useState<string | null>(null);
  const [checkInPain, setCheckInPain] = useState<number>(4);
  const [checkInMobility, setCheckInMobility] = useState<number>(6);
  const [checkInNotes, setCheckInNotes] = useState('');

  // Return-to-training checklist state: map of injuryId -> boolean[]
  const [checklistOpenId, setChecklistOpenId] = useState<string | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean[]>>({});

  // Rehab protocol browse state
  const [rehabProtocolId, setRehabProtocolId] = useState<string>(
    'shoulder_impingement'
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadData = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const [protoRes, injRes, logsRes] = await Promise.all([
          fetchInjuryProtocols().catch(() => null),
          supabase
            .from('user_injuries')
            .select('*')
            .eq('user_id', user.id)
            .order('updated_at', { ascending: false })
            .returns<UserInjury[]>(),
          supabase
            .from('injury_logs')
            .select('*')
            .eq('user_id', user.id)
            .order('logged_at', { ascending: false })
            .limit(100)
            .returns<InjuryLog[]>(),
        ]);

        if (protoRes) {
          setProtocols(protoRes.protocols);
          setDisclaimer(protoRes.disclaimer);
          if (protoRes.protocols.length > 0) {
            setSelectedProtocolId((prev) =>
              protoRes.protocols.some((p) => p.id === prev)
                ? prev
                : protoRes.protocols[0].id
            );
          }
        }

        if (injRes.error) {
          setErrorMessage(injRes.error.message);
          return;
        }
        if (logsRes.error) {
          setErrorMessage(logsRes.error.message);
          return;
        }

        const injList = injRes.data ?? [];
        setInjuries(injList);
        setInjuryLogs(logsRes.data ?? []);

        const firstActive = injList.find((i) => i.status !== 'resolved');
        if (firstActive && protoRes) {
          const matched = protoRes.protocols.find(
            (p) => p.body_part === firstActive.body_part
          );
          if (matched) setRehabProtocolId(matched.id);
        } else if (injList.length === 0) {
          setShowNewForm(true);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load injury tracking data.'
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
      void loadData(false);
    }, [loadData])
  );

  const selectedProtocol = useMemo(
    () => protocols.find((p) => p.id === selectedProtocolId) ?? protocols[0] ?? null,
    [protocols, selectedProtocolId]
  );

  const activeInjuries = useMemo(
    () => injuries.filter((i) => i.status !== 'resolved'),
    [injuries]
  );
  const resolvedInjuries = useMemo(
    () => injuries.filter((i) => i.status === 'resolved'),
    [injuries]
  );

  const redFlagInjuries = useMemo(
    () => activeInjuries.filter((i) => i.pain_level >= 8),
    [activeInjuries]
  );

  function matchProtocol(injury: UserInjury): InjuryProtocol | undefined {
    return (
      protocols.find(
        (p) =>
          p.body_part === injury.body_part &&
          injury.injury_label.toLowerCase().includes(p.injury_label.toLowerCase())
      ) ?? protocols.find((p) => p.body_part === injury.body_part)
    );
  }

  async function handleSaveNewInjury() {
    if (!user || !selectedProtocol) return;
    setSaving(true);
    setErrorMessage(null);

    try {
      const status = newPainLevel >= 5 ? 'active' : 'recovering';
      const { data: created, error } = await supabase
        .from('user_injuries')
        .insert({
          user_id: user.id,
          body_part: selectedProtocol.body_part,
          injury_label: selectedProtocol.injury_label,
          pain_level: newPainLevel,
          status,
          movement_limitations: newLimitations.trim(),
        })
        .select('*')
        .single<UserInjury>();

      if (error || !created) {
        setErrorMessage(error?.message ?? 'Unable to save injury.');
        return;
      }

      const { data: logRow } = await supabase
        .from('injury_logs')
        .insert({
          injury_id: created.id,
          user_id: user.id,
          pain_level: newPainLevel,
          mobility_score: Math.max(1, 11 - newPainLevel),
          notes: newLimitations.trim() || 'Initial injury log',
        })
        .select('*')
        .single<InjuryLog>();

      setInjuries((prev) => [created, ...prev]);
      if (logRow) setInjuryLogs((prev) => [logRow, ...prev]);
      setShowNewForm(false);
      setNewLimitations('');
      setRehabProtocolId(selectedProtocol.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save injury.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCheckIn(injury: UserInjury) {
    if (!user) return;
    setSaving(true);
    setErrorMessage(null);

    try {
      const nextStatus = checkInPain >= 5 ? 'active' : 'recovering';
      const nowIso = new Date().toISOString();

      const [logRes, injUpdateRes] = await Promise.all([
        supabase
          .from('injury_logs')
          .insert({
            injury_id: injury.id,
            user_id: user.id,
            pain_level: checkInPain,
            mobility_score: checkInMobility,
            notes: checkInNotes.trim(),
          })
          .select('*')
          .single<InjuryLog>(),
        supabase
          .from('user_injuries')
          .update({
            pain_level: checkInPain,
            status: nextStatus,
            updated_at: nowIso,
          })
          .eq('id', injury.id)
          .select('*')
          .single<UserInjury>(),
      ]);

      if (logRes.error) {
        setErrorMessage(logRes.error.message);
        return;
      }
      if (injUpdateRes.error) {
        setErrorMessage(injUpdateRes.error.message);
        return;
      }

      if (logRes.data) setInjuryLogs((prev) => [logRes.data, ...prev]);
      if (injUpdateRes.data) {
        setInjuries((prev) =>
          prev.map((item) => (item.id === injury.id ? injUpdateRes.data : item))
        );
      }

      setCheckInInjuryId(null);
      setCheckInNotes('');
    } finally {
      setSaving(false);
    }
  }

  async function handleMarkResolved(injury: UserInjury) {
    setSaving(true);
    setErrorMessage(null);
    try {
      const { data, error } = await supabase
        .from('user_injuries')
        .update({
          status: 'resolved',
          pain_level: 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', injury.id)
        .select('*')
        .single<UserInjury>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Failed to resolve injury.');
        return;
      }

      setInjuries((prev) => prev.map((i) => (i.id === injury.id ? data : i)));
      setChecklistOpenId(null);
    } finally {
      setSaving(false);
    }
  }

  function confirmDeleteInjury(injury: UserInjury) {
    const runDelete = async () => {
      const { error } = await supabase
        .from('user_injuries')
        .delete()
        .eq('id', injury.id);
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      setInjuries((prev) => prev.filter((i) => i.id !== injury.id));
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`Remove ${injury.injury_label}?`)) {
        void runDelete();
      }
      return;
    }

    Alert.alert('Delete Injury Entry', `Remove ${injury.injury_label}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void runDelete() },
    ]);
  }

  const activeRehabProtocol =
    protocols.find((p) => p.id === rehabProtocolId) ?? protocols[0] ?? null;

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 border-b border-zinc-900 gap-3">
        <View className="flex-row items-center justify-between">
          <Pressable
            onPress={() => router.back()}
            className="flex-row items-center gap-1.5 rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
            <Ionicons name="chevron-back" size={16} color="#D4D4D8" />
            <Text className="text-xs font-semibold text-zinc-300">Home</Text>
          </Pressable>

          <Text className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
            HEALTH & REHAB
          </Text>

          <Pressable
            onPress={() => setShowNewForm((prev) => !prev)}
            className="rounded-xl bg-zinc-50 px-3 py-2 active:opacity-80">
            <Text className="text-xs font-semibold text-zinc-950">
              {showNewForm ? 'Close' : '+ Log Injury'}
            </Text>
          </Pressable>
        </View>

        <View className="flex-row rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          <Pressable
            onPress={() => setSegment('injuries')}
            className={`flex-1 rounded-lg py-2 items-center ${
              segment === 'injuries' ? 'bg-zinc-100' : ''
            }`}>
            <Text
              className={`text-xs font-semibold ${
                segment === 'injuries' ? 'text-zinc-950' : 'text-zinc-400'
              }`}>
              Injuries ({activeInjuries.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setSegment('rehab')}
            className={`flex-1 rounded-lg py-2 items-center ${
              segment === 'rehab' ? 'bg-zinc-100' : ''
            }`}>
            <Text
              className={`text-xs font-semibold ${
                segment === 'rehab' ? 'text-zinc-950' : 'text-zinc-400'
              }`}>
              Rehab & Mobility
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerClassName="px-6 py-5 pb-16 gap-5"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(true)}
            tintColor="#FAFAFA"
          />
        }>
        {/* Permanent Medical Disclaimer Banner */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 flex-row items-start gap-3">
          <Ionicons name="shield-checkmark-outline" size={18} color="#A1A1AA" />
          <Text className="flex-1 text-xs leading-5 text-zinc-400">{disclaimer}</Text>
        </View>

        {/* Red-Flag Warning Banner */}
        {redFlagInjuries.length > 0 ? (
          <View className="rounded-2xl border border-red-800 bg-red-950/60 p-4 gap-2">
            <View className="flex-row items-center gap-2">
              <Ionicons name="warning-outline" size={18} color="#FCA5A5" />
              <Text className="text-xs font-bold uppercase tracking-wider text-red-200">
                Red Flag Pain ({redFlagInjuries[0].pain_level}/10) — See a Doctor / Physio
              </Text>
            </View>
            <Text className="text-xs leading-5 text-red-200">
              Pain at 8+/10 should not be trained through. Pause loading the affected area and seek assessment from a doctor or licensed physiotherapist.
            </Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-xs text-red-200">{errorMessage}</Text>
          </View>
        ) : null}

        {segment === 'injuries' ? (
          <View className="gap-5">
            {/* New Injury Logger Form */}
            {showNewForm ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
                <Text className="text-base font-bold text-zinc-50">
                  Log Active Issue
                </Text>

                <View className="gap-2">
                  <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Area / Protocol
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {protocols.map((proto) => {
                      const active = proto.id === selectedProtocolId;
                      return (
                        <Pressable
                          key={proto.id}
                          onPress={() => setSelectedProtocolId(proto.id)}
                          className={`rounded-xl border px-3 py-2 ${
                            active
                              ? 'border-zinc-100 bg-zinc-100'
                              : 'border-zinc-800 bg-zinc-950'
                          }`}>
                          <Text
                            className={`text-xs font-semibold ${
                              active ? 'text-zinc-950' : 'text-zinc-300'
                            }`}>
                            {proto.body_part.replace('_', ' ')}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {selectedProtocol ? (
                    <Text className="text-xs text-zinc-400 pt-1">
                      {selectedProtocol.injury_label} — {selectedProtocol.summary}
                    </Text>
                  ) : null}
                </View>

                <PainScaleSelector
                  label="Current Pain Level (1–10)"
                  value={newPainLevel}
                  onChange={setNewPainLevel}
                />

                <View className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5">
                  <Text className="text-[11px] text-zinc-400">
                    {newPainLevel >= 8
                      ? '8–10/10: Triggers Red Flag clinical banner & locks risky lifts.'
                      : newPainLevel >= 5
                        ? '5–7/10: Auto-locks restricted lifts on Train tab with 1-tap safe swaps.'
                        : '1–4/10: Marks as Recovering with caution flags on restricted lifts.'}
                  </Text>
                </View>

                <View className="gap-1.5">
                  <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Extra Movement Limitations (Optional)
                  </Text>
                  <TextInput
                    value={newLimitations}
                    onChangeText={setNewLimitations}
                    placeholder="e.g. overhead press, deep squats"
                    placeholderTextColor="#52525B"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-sm text-zinc-50"
                  />
                </View>

                <Pressable
                  onPress={handleSaveNewInjury}
                  disabled={saving || !selectedProtocol}
                  className="rounded-xl bg-zinc-50 py-3.5 items-center active:opacity-80 disabled:opacity-50">
                  {saving ? (
                    <ActivityIndicator color="#09090B" />
                  ) : (
                    <Text className="text-sm font-bold text-zinc-950">
                      Save Injury Guard
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {/* Active & Recovering Injuries */}
            {loading && injuries.length === 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 items-center">
                <ActivityIndicator color="#FAFAFA" />
              </View>
            ) : activeInjuries.length === 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-1">
                <Text className="text-sm font-bold text-zinc-100">
                  No active injuries logged
                </Text>
                <Text className="text-xs text-zinc-400">
                  Your workouts are currently unrestricted. Log an issue above anytime to enable automatic movement locks and safe swaps.
                </Text>
              </View>
            ) : (
              activeInjuries.map((injury) => {
                const proto = matchProtocol(injury);
                const badge = painBadgeMeta(injury.pain_level);
                const logsForInjury = injuryLogs
                  .filter((l) => l.injury_id === injury.id)
                  .slice(0, 4);
                const isCheckInOpen = checkInInjuryId === injury.id;
                const isChecklistOpen = checklistOpenId === injury.id;
                const checklist = proto?.return_to_training_checklist ?? [];
                const currentChecks =
                  checkedItems[injury.id] ?? checklist.map(() => false);
                const allChecked =
                  checklist.length > 0 && currentChecks.every(Boolean);

                return (
                  <View
                    key={injury.id}
                    className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="flex-1 gap-1">
                        <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          {injury.body_part.replace('_', ' ')} · {injury.status}
                        </Text>
                        <Text className="text-base font-bold text-zinc-50">
                          {injury.injury_label}
                        </Text>
                      </View>
                      <View className={`rounded-full border px-2.5 py-1 ${badge.badgeClass}`}>
                        <Text className={`text-[11px] font-semibold ${badge.textClass}`}>
                          {badge.label}
                        </Text>
                      </View>
                    </View>

                    {proto ? (
                      <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 gap-1.5">
                        <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                          {injury.pain_level >= 5 ? 'Auto-Locked Patterns' : 'Caution Patterns'}
                        </Text>
                        <Text className="text-xs text-zinc-300">
                          {proto.restricted_movements
                            .slice(0, 5)
                            .map((r) => r.pattern)
                            .join(' · ')}
                        </Text>
                      </View>
                    ) : null}

                    {/* Recent Pain & Mobility Logs */}
                    {logsForInjury.length > 0 ? (
                      <View className="gap-1.5">
                        <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                          Recent Recovery Check-Ins
                        </Text>
                        {logsForInjury.map((log) => (
                          <View
                            key={log.id}
                            className="flex-row items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-2">
                            <Text className="text-xs text-zinc-300">
                              Pain {log.pain_level}/10 · Mobility {log.mobility_score}/10
                            </Text>
                            <Text className="text-[11px] text-zinc-500">
                              {new Date(log.logged_at).toLocaleDateString()}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {/* Action Row */}
                    <View className="flex-row flex-wrap gap-2">
                      <Pressable
                        onPress={() => {
                          if (isCheckInOpen) {
                            setCheckInInjuryId(null);
                          } else {
                            setCheckInInjuryId(injury.id);
                            setCheckInPain(injury.pain_level);
                            setCheckInMobility(Math.max(1, 11 - injury.pain_level));
                          }
                        }}
                        className="flex-1 min-w-[110px] rounded-xl bg-zinc-50 py-2.5 px-3 items-center active:opacity-80">
                        <Text className="text-xs font-semibold text-zinc-950">
                          {isCheckInOpen ? 'Cancel Check-In' : 'Update Pain'}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() =>
                          setChecklistOpenId((prev) =>
                            prev === injury.id ? null : injury.id
                          )
                        }
                        className="flex-1 min-w-[130px] rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 px-3 items-center active:opacity-80">
                        <Text className="text-xs font-semibold text-zinc-200">
                          Resolve Checklist
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => confirmDeleteInjury(injury)}
                        className="rounded-xl border border-zinc-800 px-3 py-2.5 items-center justify-center active:opacity-70">
                        <Ionicons name="trash-outline" size={14} color="#71717A" />
                      </Pressable>
                    </View>

                    {/* Check-In Form */}
                    {isCheckInOpen ? (
                      <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-3">
                        <PainScaleSelector
                          label="Pain Today (1–10)"
                          value={checkInPain}
                          onChange={setCheckInPain}
                        />
                        <PainScaleSelector
                          label="Mobility Score (1 = stiff, 10 = full ROM)"
                          value={checkInMobility}
                          onChange={setCheckInMobility}
                        />
                        <TextInput
                          value={checkInNotes}
                          onChangeText={setCheckInNotes}
                          placeholder="Notes (morning stiffness, warm-up tolerance...)"
                          placeholderTextColor="#52525B"
                          className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-zinc-50"
                        />
                        <Pressable
                          onPress={() => void handleSaveCheckIn(injury)}
                          disabled={saving}
                          className="rounded-xl bg-zinc-50 py-3 items-center active:opacity-80">
                          <Text className="text-xs font-bold text-zinc-950">
                            Save Recovery Check-In
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}

                    {/* Return-to-Training Checklist */}
                    {isChecklistOpen && checklist.length > 0 ? (
                      <View className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-3">
                        <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                          Return-to-Training Checklist
                        </Text>
                        {checklist.map((criterion, idx) => {
                          const checked = currentChecks[idx] ?? false;
                          return (
                            <Pressable
                              key={idx}
                              onPress={() => {
                                const next = [...currentChecks];
                                next[idx] = !checked;
                                setCheckedItems((prev) => ({
                                  ...prev,
                                  [injury.id]: next,
                                }));
                              }}
                              className="flex-row items-start gap-2.5 py-1">
                              <Ionicons
                                name={checked ? 'checkbox' : 'square-outline'}
                                size={18}
                                color={checked ? '#10B981' : '#71717A'}
                              />
                              <Text className="flex-1 text-xs leading-5 text-zinc-200">
                                {criterion}
                              </Text>
                            </Pressable>
                          );
                        })}

                        <Pressable
                          onPress={() => void handleMarkResolved(injury)}
                          disabled={!allChecked || saving}
                          className="rounded-xl bg-emerald-500 py-3 items-center active:opacity-80 disabled:opacity-35">
                          <Text className="text-xs font-bold text-zinc-950">
                            {allChecked
                              ? 'Mark Injury Resolved'
                              : 'Confirm All Criteria Above to Resolve'}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}

            {resolvedInjuries.length > 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 gap-2">
                <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Resolved History ({resolvedInjuries.length})
                </Text>
                {resolvedInjuries.map((resInj) => (
                  <View
                    key={resInj.id}
                    className="flex-row items-center justify-between py-1.5 border-t border-zinc-800/60">
                    <Text className="text-xs text-zinc-300 flex-1">
                      {resInj.injury_label}
                    </Text>
                    <Text className="text-[11px] font-semibold text-emerald-400">
                      Resolved
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : (
          /* Core & Mobility Rehab Tab */
          <View className="gap-4">
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {protocols.map((p) => {
                  const active = p.id === activeRehabProtocol?.id;
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => setRehabProtocolId(p.id)}
                      className={`rounded-xl border px-3.5 py-2 ${
                        active
                          ? 'border-zinc-100 bg-zinc-100'
                          : 'border-zinc-800 bg-zinc-900'
                      }`}>
                      <Text
                        className={`text-xs font-semibold ${
                          active ? 'text-zinc-950' : 'text-zinc-300'
                        }`}>
                        {p.body_part.replace('_', ' ')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            {activeRehabProtocol ? (
              <View className="gap-4">
                <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-2">
                  <Text className="text-base font-bold text-zinc-50">
                    {activeRehabProtocol.injury_label}
                  </Text>
                  <Text className="text-xs leading-5 text-zinc-400">
                    {activeRehabProtocol.summary}
                  </Text>
                </View>

                <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Core & Mobility Drills
                  </Text>
                  {activeRehabProtocol.rehab_and_core_mobility.map((drill, idx) => (
                    <View
                      key={idx}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 gap-1">
                      <Text className="text-sm font-bold text-zinc-100">
                        {drill.name}
                      </Text>
                      <Text className="text-xs font-semibold text-emerald-400">
                        {drill.dosage}
                      </Text>
                      <Text className="text-xs text-zinc-400">{drill.focus}</Text>
                    </View>
                  ))}
                </View>

                <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-2">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Safe Gym / Calisthenics Alternatives
                  </Text>
                  {activeRehabProtocol.safe_alternatives.map((alt, idx) => (
                    <Text key={idx} className="text-xs text-zinc-200">
                      • {alt}
                    </Text>
                  ))}
                </View>

                <View className="rounded-2xl border border-red-900/70 bg-red-950/30 p-5 gap-2">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-red-300">
                    Red Flags — Seek Clinical Evaluation
                  </Text>
                  {activeRehabProtocol.red_flags.map((rf, idx) => (
                    <Text key={idx} className="text-xs leading-5 text-red-200">
                      • {rf}
                    </Text>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function PainScaleSelector({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          {label}
        </Text>
        <Text className="text-xs font-bold text-zinc-100">{value} / 10</Text>
      </View>
      <View className="flex-row gap-1">
        {PAIN_SCALE.map((num) => {
          const active = num === value;
          return (
            <Pressable
              key={num}
              onPress={() => onChange(num)}
              className={`flex-1 rounded-lg border py-2 items-center ${
                active
                  ? num >= 8
                    ? 'border-red-500 bg-red-500'
                    : num >= 5
                      ? 'border-amber-400 bg-amber-400'
                      : 'border-zinc-100 bg-zinc-100'
                  : 'border-zinc-800 bg-zinc-950'
              }`}>
              <Text
                className={`text-xs font-bold ${
                  active ? 'text-zinc-950' : 'text-zinc-300'
                }`}>
                {num}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
