import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { BeforeAfterSlider } from '@/components/before-after-slider';
import { VisionReportSection } from '@/components/vision-report-section';
import { type VisionReportDisplay, mapDbReportToVisionDisplay } from '@/lib/api';
import { POSE_OPTIONS, getSignedPhotoUrls } from '@/lib/photos';
import { runWeeklyRealityAnalysis } from '@/lib/reality-runner';
import { supabase } from '@/lib/supabase';
import {
  formatMeasurement,
  formatMeasurementDelta,
  formatWeight,
  formatWeightDelta,
} from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type {
  BodyLog,
  PhotoPose,
  UnitSystem,
  WeeklyPhoto,
  WeeklyRealityReport,
} from '@/types/database';

type CompareMode = 'slider' | 'side_by_side';

const MAX_LOG_DISTANCE_MS = 7 * 24 * 60 * 60 * 1000;

function findClosestBodyLog(
  logs: BodyLog[],
  targetIso: string | undefined
): BodyLog | null {
  if (!targetIso || logs.length === 0) return null;
  const targetMs = new Date(targetIso).getTime();
  let best: BodyLog | null = null;
  let bestDiff = Infinity;

  for (const log of logs) {
    const diff = Math.abs(new Date(log.logged_at).getTime() - targetMs);
    if (diff <= MAX_LOG_DISTANCE_MS && diff < bestDiff) {
      best = log;
      bestDiff = diff;
    }
  }
  return best;
}

export function PhotosCompareView({
  onGoToCheckIn,
}: {
  onGoToCheckIn: () => void;
}) {
  const { user, session, profile } = useAuth();
  const unitSystem: UnitSystem = profile?.unit_system ?? 'metric';

  const [photos, setPhotos] = useState<WeeklyPhoto[]>([]);
  const [logs, setLogs] = useState<BodyLog[]>([]);
  const [reports, setReports] = useState<WeeklyRealityReport[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});

  const [pose, setPose] = useState<PhotoPose>('front');
  const [mode, setMode] = useState<CompareMode>('slider');
  const [beforeWeek, setBeforeWeek] = useState<number | null>(null);
  const [afterWeek, setAfterWeek] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [runningVision, setRunningVision] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);

  const loadComparisonData = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);
      setVisionError(null);

      try {
        const [photosRes, logsRes, reportsRes] = await Promise.all([
          supabase
            .from('weekly_photos')
            .select('*')
            .eq('user_id', user.id)
            .order('week_number', { ascending: true })
            .returns<WeeklyPhoto[]>(),
          supabase
            .from('body_logs')
            .select('*')
            .eq('user_id', user.id)
            .order('logged_at', { ascending: false })
            .returns<BodyLog[]>(),
          supabase
            .from('weekly_reality_reports')
            .select('*')
            .eq('user_id', user.id)
            .order('week_number', { ascending: false })
            .returns<WeeklyRealityReport[]>(),
        ]);

        if (photosRes.error) {
          setErrorMessage(photosRes.error.message);
          return;
        }
        if (logsRes.error) {
          setErrorMessage(logsRes.error.message);
          return;
        }

        const photoList = photosRes.data ?? [];
        setPhotos(photoList);
        setLogs(logsRes.data ?? []);
        setReports(reportsRes.error ? [] : (reportsRes.data ?? []));

        const weeks = Array.from(
          new Set(photoList.map((p) => p.week_number))
        ).sort((a, b) => a - b);

        if (weeks.length > 0) {
          setBeforeWeek((prev) =>
            prev !== null && weeks.includes(prev) ? prev : weeks[0]
          );
          setAfterWeek((prev) =>
            prev !== null && weeks.includes(prev)
              ? prev
              : weeks[weeks.length - 1]
          );
        } else {
          setBeforeWeek(null);
          setAfterWeek(null);
        }

        const urls = await getSignedPhotoUrls(
          photoList.map((item) => item.storage_path)
        );
        setSignedUrls(urls);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load comparison data.'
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
      loadComparisonData(false);
    }, [loadComparisonData])
  );

  const availableWeeks = useMemo(
    () =>
      Array.from(new Set(photos.map((p) => p.week_number))).sort((a, b) => a - b),
    [photos]
  );

  const beforePhoto = photos.find(
    (p) => p.week_number === beforeWeek && p.pose === pose
  );
  const afterPhoto = photos.find(
    (p) => p.week_number === afterWeek && p.pose === pose
  );

  const beforeUrl = beforePhoto ? signedUrls[beforePhoto.storage_path] : undefined;
  const afterUrl = afterPhoto ? signedUrls[afterPhoto.storage_path] : undefined;

  const beforeLog = findClosestBodyLog(logs, beforePhoto?.taken_at);
  const afterLog = findClosestBodyLog(logs, afterPhoto?.taken_at);

  const weightDelta =
    beforeLog && afterLog
      ? formatWeightDelta(afterLog.weight_kg, beforeLog.weight_kg, unitSystem)
      : null;

  const waistDelta =
    beforeLog?.waist_cm != null && afterLog?.waist_cm != null
      ? formatMeasurementDelta(afterLog.waist_cm, beforeLog.waist_cm, unitSystem)
      : null;

  const activeTargetWeek =
    afterWeek ?? availableWeeks[availableWeeks.length - 1] ?? null;
  const savedAfterReport =
    activeTargetWeek !== null
      ? reports.find((r) => r.week_number === activeTargetWeek) ?? null
      : null;
  const activeVision: VisionReportDisplay | null =
    mapDbReportToVisionDisplay(savedAfterReport);

  async function handleRunVisionForWeek() {
    if (!user || !profile || activeTargetWeek === null) return;
    setRunningVision(true);
    setVisionError(null);
    try {
      const { deterministic, vision } = await runWeeklyRealityAnalysis({
        userId: user.id,
        accessToken: session?.access_token ?? null,
        profile,
        bodyLogs: logs,
        weeklyPhotos: photos,
        targetWeek: activeTargetWeek,
      });

      const syntheticRow: WeeklyRealityReport = {
        id: savedAfterReport?.id ?? `local-${activeTargetWeek}`,
        user_id: user.id,
        week_number: activeTargetWeek,
        created_at: new Date().toISOString(),
        actual_weight_kg: deterministic.actual_weight_kg,
        expected_weight_kg: deterministic.expected_weight_kg,
        weight_delta_kg: deterministic.weight_delta_kg,
        variance_kg: deterministic.variance_kg,
        reality_score: deterministic.reality_score,
        data_reliability: deterministic.data_reliability,
        fluctuation_flag: deterministic.fluctuation_flag,
        fluctuation_explanation: deterministic.fluctuation_explanation,
        bf_min_pct: vision.bf_min_pct,
        bf_max_pct: vision.bf_max_pct,
        bf_confidence: vision.bf_confidence,
        photo_consistency_status: vision.photo_consistency_status,
        photo_consistency_notes: vision.photo_consistency_notes,
        honest_feedback: vision.honest_feedback,
        action_items: {
          next_week_actions: vision.next_week_actions,
          bf_visual_cues: vision.bf_visual_cues,
        },
      };

      setReports((prev) => [
        syntheticRow,
        ...prev.filter((r) => r.week_number !== activeTargetWeek),
      ]);
    } catch (err) {
      setVisionError(
        err instanceof Error ? err.message : 'Unable to complete Gemini Reality Check.'
      );
    } finally {
      setRunningVision(false);
    }
  }

  return (
    <ScrollView
      contentContainerClassName="px-6 py-4 pb-16 gap-6"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadComparisonData(true)}
          tintColor="#FAFAFA"
        />
      }>
      {errorMessage ? (
        <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
          <Text className="text-sm text-red-300">{errorMessage}</Text>
        </View>
      ) : null}

      {loading && photos.length === 0 ? (
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 items-center">
          <ActivityIndicator color="#FAFAFA" />
        </View>
      ) : availableWeeks.length === 0 ? (
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 gap-4 items-start">
          <Text className="text-base font-semibold text-zinc-100">
            No weekly photos yet
          </Text>
          <Text className="text-sm text-zinc-400">
            Capture at least two weeks of Front, Side, or Back check-in photos to compare real visual changes.
          </Text>
          <Pressable
            onPress={onGoToCheckIn}
            className="flex-row items-center gap-2 rounded-xl bg-zinc-50 px-4 py-3 active:opacity-80">
            <Ionicons name="camera-outline" size={16} color="#09090B" />
            <Text className="text-xs font-semibold text-zinc-950">
              Go to Check-In
            </Text>
          </Pressable>
        </View>
      ) : (
        <View className="gap-5">
          {/* Pose Switcher */}
          <View className="flex-row gap-2">
            {POSE_OPTIONS.map((item) => {
              const active = pose === item.pose;
              return (
                <Pressable
                  key={item.pose}
                  onPress={() => setPose(item.pose)}
                  className={`flex-1 rounded-xl border py-2.5 items-center ${
                    active
                      ? 'border-zinc-100 bg-zinc-100'
                      : 'border-zinc-800 bg-zinc-900'
                  }`}>
                  <Text
                    className={`text-xs font-semibold ${
                      active ? 'text-zinc-950' : 'text-zinc-300'
                    }`}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Week Pickers */}
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-3.5">
            <WeekSelectorRow
              label="Before"
              weeks={availableWeeks}
              selectedWeek={beforeWeek}
              onSelect={setBeforeWeek}
            />
            <WeekSelectorRow
              label="After"
              weeks={availableWeeks}
              selectedWeek={afterWeek}
              onSelect={setAfterWeek}
            />
          </View>

          {/* Mode Toggle */}
          <View className="flex-row rounded-xl border border-zinc-800 bg-zinc-900 p-1">
            <Pressable
              onPress={() => setMode('slider')}
              className={`flex-1 rounded-lg py-2 items-center ${
                mode === 'slider' ? 'bg-zinc-100' : ''
              }`}>
              <Text
                className={`text-xs font-semibold ${
                  mode === 'slider' ? 'text-zinc-950' : 'text-zinc-400'
                }`}>
                Drag Slider
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setMode('side_by_side')}
              className={`flex-1 rounded-lg py-2 items-center ${
                mode === 'side_by_side' ? 'bg-zinc-100' : ''
              }`}>
              <Text
                className={`text-xs font-semibold ${
                  mode === 'side_by_side' ? 'text-zinc-950' : 'text-zinc-400'
                }`}>
                Side-by-Side
              </Text>
            </Pressable>
          </View>

          {/* Visual Comparison */}
          {beforeUrl && afterUrl ? (
            mode === 'slider' ? (
              <BeforeAfterSlider
                beforeUri={beforeUrl}
                afterUri={afterUrl}
                beforeLabel={`Week ${beforeWeek}`}
                afterLabel={`Week ${afterWeek}`}
              />
            ) : (
              <View className="flex-row gap-3">
                <View className="flex-1 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
                  <Image
                    source={{ uri: beforeUrl }}
                    resizeMode="cover"
                    className="w-full"
                    style={{ aspectRatio: 3 / 4 }}
                  />
                  <View className="px-3 py-2 border-t border-zinc-800">
                    <Text className="text-xs font-semibold text-zinc-200">
                      Week {beforeWeek}
                    </Text>
                  </View>
                </View>

                <View className="flex-1 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
                  <Image
                    source={{ uri: afterUrl }}
                    resizeMode="cover"
                    className="w-full"
                    style={{ aspectRatio: 3 / 4 }}
                  />
                  <View className="px-3 py-2 border-t border-zinc-800">
                    <Text className="text-xs font-semibold text-zinc-200">
                      Week {afterWeek}
                    </Text>
                  </View>
                </View>
              </View>
            )
          ) : (
            <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-2">
              <Text className="text-sm font-semibold text-zinc-200">
                Missing {pose} photo for comparison
              </Text>
              <Text className="text-xs text-zinc-400">
                {!beforeUrl
                  ? `No ${pose} photo uploaded for Week ${beforeWeek}. `
                  : ''}
                {!afterUrl
                  ? `No ${pose} photo uploaded for Week ${afterWeek}.`
                  : ''}
              </Text>
            </View>
          )}

          {/* Honest Metric Delta Strip */}
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-3">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              Metric Delta Strip (±7d of photo)
            </Text>

            <View className="flex-row gap-3">
              <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 gap-1">
                <Text className="text-[11px] font-medium text-zinc-400">
                  Weight Change
                </Text>
                <Text className="text-base font-bold text-zinc-50">
                  {weightDelta ?? 'No measurement logged'}
                </Text>
                <Text className="text-[11px] text-zinc-500">
                  {beforeLog
                    ? formatWeight(beforeLog.weight_kg, unitSystem)
                    : '—'}{' '}
                  →{' '}
                  {afterLog
                    ? formatWeight(afterLog.weight_kg, unitSystem)
                    : '—'}
                </Text>
              </View>

              <View className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 gap-1">
                <Text className="text-[11px] font-medium text-zinc-400">
                  Waist Change
                </Text>
                <Text className="text-base font-bold text-zinc-50">
                  {waistDelta ?? 'No measurement logged'}
                </Text>
                <Text className="text-[11px] text-zinc-500">
                  {beforeLog?.waist_cm != null
                    ? formatMeasurement(beforeLog.waist_cm, unitSystem)
                    : '—'}{' '}
                  →{' '}
                  {afterLog?.waist_cm != null
                    ? formatMeasurement(afterLog.waist_cm, unitSystem)
                    : '—'}
                </Text>
              </View>
            </View>
          </View>

          {/* AI Vision Reality Check for After Week */}
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-3">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              AI Vision Assessment · Week {activeTargetWeek ?? '—'}
            </Text>
            <VisionReportSection
              vision={activeVision}
              targetWeek={activeTargetWeek}
              running={runningVision}
              error={visionError}
              onRun={handleRunVisionForWeek}
            />
          </View>
        </View>
      )}
    </ScrollView>
  );
}

function WeekSelectorRow({
  label,
  weeks,
  selectedWeek,
  onSelect,
}: {
  label: string;
  weeks: number[];
  selectedWeek: number | null;
  onSelect: (week: number) => void;
}) {
  return (
    <View className="flex-row items-center gap-3">
      <Text className="w-12 text-xs font-semibold uppercase tracking-wider text-zinc-400">
        {label}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-2">
          {weeks.map((week) => {
            const active = week === selectedWeek;
            return (
              <Pressable
                key={week}
                onPress={() => onSelect(week)}
                className={`rounded-lg border px-3 py-1.5 ${
                  active
                    ? 'border-zinc-100 bg-zinc-100'
                    : 'border-zinc-800 bg-zinc-950'
                }`}>
                <Text
                  className={`text-xs font-semibold ${
                    active ? 'text-zinc-950' : 'text-zinc-300'
                  }`}>
                  Wk {week}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
