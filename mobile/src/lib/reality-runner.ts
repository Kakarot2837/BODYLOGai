import {
  type AnalyzePhotoInput,
  type RealityEvaluateResponse,
  type VisionReportDisplay,
  analyzeWeekReality,
  evaluateRealityMetrics,
} from '@/lib/api';
import { getSignedPhotoUrls } from '@/lib/photos';
import { supabase } from '@/lib/supabase';
import type { BodyLog, Profile, WeeklyPhoto } from '@/types/database';

export async function runWeeklyRealityAnalysis(params: {
  userId: string;
  accessToken: string | null;
  profile: Profile;
  bodyLogs: BodyLog[];
  weeklyPhotos: WeeklyPhoto[];
  targetWeek: number;
}): Promise<{
  deterministic: RealityEvaluateResponse;
  vision: VisionReportDisplay;
}> {
  const { userId, accessToken, profile, bodyLogs, weeklyPhotos, targetWeek } = params;

  if (bodyLogs.length === 0) {
    throw new Error('Log at least one weight entry before running the Reality Check.');
  }

  const currentWeekPhotos = weeklyPhotos.filter((p) => p.week_number === targetWeek);
  if (currentWeekPhotos.length === 0) {
    throw new Error(
      `Upload at least one photo for Week ${targetWeek} on the Photos tab first.`
    );
  }

  const priorWeeks = Array.from(
    new Set(
      weeklyPhotos
        .filter((p) => p.week_number < targetWeek)
        .map((p) => p.week_number)
    )
  ).sort((a, b) => b - a);
  const previousWeek = priorWeeks[0] ?? null;
  const previousWeekPhotos =
    previousWeek !== null
      ? weeklyPhotos.filter((p) => p.week_number === previousWeek)
      : [];

  const deterministic = await evaluateRealityMetrics({
    fitness_goal: profile.fitness_goal,
    body_logs: bodyLogs.map((log) => ({
      logged_at: log.logged_at,
      weight_kg: log.weight_kg,
      waist_cm: log.waist_cm,
      chest_cm: log.chest_cm,
      arms_cm: log.arms_cm,
      shoulders_cm: log.shoulders_cm,
      thighs_cm: log.thighs_cm,
      hips_cm: log.hips_cm,
    })),
    weekly_photos: weeklyPhotos.map((photo) => ({
      week_number: photo.week_number,
      pose: photo.pose,
      taken_at: photo.taken_at,
    })),
    current_week_number: targetWeek,
  });

  const paths = [
    ...currentWeekPhotos.map((p) => p.storage_path),
    ...previousWeekPhotos.map((p) => p.storage_path),
  ];
  const signedMap = await getSignedPhotoUrls(paths, 600);

  const toPhotoInputs = (items: WeeklyPhoto[]): AnalyzePhotoInput[] =>
    items
      .map((p) => ({
        pose: p.pose,
        week_number: p.week_number,
        signed_url: signedMap[p.storage_path] ?? '',
      }))
      .filter((p) => p.signed_url.length > 0);

  const currentInputs = toPhotoInputs(currentWeekPhotos);
  if (currentInputs.length === 0) {
    throw new Error('Could not generate signed URLs for your current week photos.');
  }
  const previousInputs = toPhotoInputs(previousWeekPhotos);

  const visionResult = await analyzeWeekReality(
    {
      week_number: targetWeek,
      fitness_goal: profile.fitness_goal,
      gender: profile.gender,
      age: profile.age,
      height_cm: profile.height_cm,
      actual_weight_kg: deterministic.actual_weight_kg,
      expected_weight_kg: deterministic.expected_weight_kg,
      weight_delta_kg: deterministic.weight_delta_kg,
      variance_kg: deterministic.variance_kg,
      reality_score: deterministic.reality_score,
      data_reliability: deterministic.data_reliability,
      fluctuation_flag: deterministic.fluctuation_flag,
      fluctuation_explanation: deterministic.fluctuation_explanation,
      current_photos: currentInputs,
      previous_photos: previousInputs,
    },
    accessToken
  );

  if (!visionResult.saved_to_db) {
    await supabase.from('weekly_reality_reports').upsert(
      {
        user_id: userId,
        week_number: targetWeek,
        actual_weight_kg: deterministic.actual_weight_kg,
        expected_weight_kg: deterministic.expected_weight_kg,
        weight_delta_kg: deterministic.weight_delta_kg,
        variance_kg: deterministic.variance_kg,
        reality_score: deterministic.reality_score,
        data_reliability: deterministic.data_reliability,
        fluctuation_flag: deterministic.fluctuation_flag,
        fluctuation_explanation: deterministic.fluctuation_explanation,
        bf_min_pct: visionResult.bf_min_pct,
        bf_max_pct: visionResult.bf_max_pct,
        bf_confidence: visionResult.bf_confidence,
        photo_consistency_status: visionResult.photo_consistency_status,
        photo_consistency_notes: visionResult.photo_consistency_notes,
        honest_feedback: visionResult.honest_feedback,
        action_items: {
          next_week_actions: visionResult.next_week_actions,
          bf_visual_cues: visionResult.bf_visual_cues,
        },
      },
      { onConflict: 'user_id,week_number' }
    );
  }

  return { deterministic, vision: visionResult };
}
