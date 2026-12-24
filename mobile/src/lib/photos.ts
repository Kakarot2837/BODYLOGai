import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { supabase } from '@/lib/supabase';
import type { PhotoPose, WeeklyPhoto } from '@/types/database';

export const PROGRESS_BUCKET = 'progress-photos';
export const SIGNED_URL_TTL_SECONDS = 3600;

export interface PoseMeta {
  pose: PhotoPose;
  label: string;
  guidance: string;
}

export const POSE_OPTIONS: PoseMeta[] = [
  {
    pose: 'front',
    label: 'Front',
    guidance: 'Face camera squarely, arms relaxed at sides.',
  },
  {
    pose: 'side',
    label: 'Side',
    guidance: '90-degree profile view, natural upright posture.',
  },
  {
    pose: 'back',
    label: 'Back',
    guidance: 'Rear view, feet shoulder-width apart, even lighting.',
  },
];

export function buildPhotoStoragePath(
  userId: string,
  weekNumber: number,
  pose: PhotoPose
): string {
  return `${userId}/week_${weekNumber}/${pose}.jpg`;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function compressAndUploadPhoto(params: {
  userId: string;
  weekNumber: number;
  pose: PhotoPose;
  uri: string;
}): Promise<WeeklyPhoto> {
  const { userId, weekNumber, pose, uri } = params;

  const rendered = await ImageManipulator.manipulate(uri, {
    maxWidth: 1080,
  }).renderAsync();

  const saved = await rendered.saveAsync({
    compress: 0.75,
    format: SaveFormat.JPEG,
    base64: true,
  });

  let arrayBuffer: ArrayBuffer;
  if (saved.base64) {
    arrayBuffer = base64ToArrayBuffer(saved.base64);
  } else {
    const response = await fetch(saved.uri);
    arrayBuffer = await response.arrayBuffer();
  }

  if (arrayBuffer.byteLength === 0) {
    throw new Error('Processed image is empty (0 bytes). Please try capturing again.');
  }

  const storagePath = buildPhotoStoragePath(userId, weekNumber, pose);

  const { error: uploadError } = await supabase.storage
    .from(PROGRESS_BUCKET)
    .upload(storagePath, arrayBuffer, {
      contentType: 'image/jpeg',
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const takenAt = new Date().toISOString();
  const { data, error: dbError } = await supabase
    .from('weekly_photos')
    .upsert(
      {
        user_id: userId,
        week_number: weekNumber,
        pose,
        storage_path: storagePath,
        taken_at: takenAt,
      },
      { onConflict: 'user_id,week_number,pose' }
    )
    .select('*')
    .single<WeeklyPhoto>();

  if (dbError || !data) {
    throw new Error(dbError?.message ?? 'Failed to record weekly photo metadata.');
  }

  return data;
}

export async function getSignedPhotoUrls(
  paths: string[],
  expiresInSeconds = SIGNED_URL_TTL_SECONDS
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0) {
    return {};
  }

  const { data, error } = await supabase.storage
    .from(PROGRESS_BUCKET)
    .createSignedUrls(uniquePaths, expiresInSeconds);

  if (error || !data) {
    throw new Error(error?.message ?? 'Unable to generate signed photo URLs.');
  }

  const urlMap: Record<string, string> = {};
  for (const item of data) {
    if (item.path && item.signedUrl) {
      urlMap[item.path] = item.signedUrl;
    }
  }
  return urlMap;
}

export function suggestNextWeekNumber(photos: WeeklyPhoto[]): number {
  if (photos.length === 0) return 1;
  const maxWeek = Math.max(...photos.map((p) => p.week_number));
  const posesInMaxWeek = new Set(
    photos.filter((p) => p.week_number === maxWeek).map((p) => p.pose)
  );
  return posesInMaxWeek.size >= 3 ? maxWeek + 1 : maxWeek;
}

export function findPreviousPosePhoto(
  photos: WeeklyPhoto[],
  currentWeek: number,
  pose: PhotoPose
): WeeklyPhoto | null {
  const candidates = photos
    .filter((p) => p.pose === pose && p.week_number < currentWeek)
    .sort((a, b) => b.week_number - a.week_number);
  return candidates[0] ?? null;
}
