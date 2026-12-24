import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { GhostCameraModal } from '@/components/ghost-camera-modal';
import {
  POSE_OPTIONS,
  compressAndUploadPhoto,
  findPreviousPosePhoto,
  getSignedPhotoUrls,
  suggestNextWeekNumber,
} from '@/lib/photos';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import type { PhotoPose, WeeklyPhoto } from '@/types/database';

export function PhotosCheckInView() {
  const { user } = useAuth();

  const [photos, setPhotos] = useState<WeeklyPhoto[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const hasInitializedWeekRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadingPose, setUploadingPose] = useState<PhotoPose | null>(null);
  const [cameraPose, setCameraPose] = useState<PhotoPose | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadPhotos = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const { data, error } = await supabase
          .from('weekly_photos')
          .select('*')
          .eq('user_id', user.id)
          .order('week_number', { ascending: false })
          .returns<WeeklyPhoto[]>();

        if (error) {
          setErrorMessage(error.message);
          return;
        }

        const list = data ?? [];
        setPhotos(list);

        if (!hasInitializedWeekRef.current) {
          setSelectedWeek(suggestNextWeekNumber(list));
          hasInitializedWeekRef.current = true;
        }

        const urls = await getSignedPhotoUrls(list.map((item) => item.storage_path));
        setSignedUrls(urls);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load weekly photos.'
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
      loadPhotos(false);
    }, [loadPhotos])
  );

  async function processAndUpload(pose: PhotoPose, uri: string) {
    if (!user) return;
    setUploadingPose(pose);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const savedPhoto = await compressAndUploadPhoto({
        userId: user.id,
        weekNumber: selectedWeek,
        pose,
        uri,
      });

      const refreshedUrls = await getSignedPhotoUrls([savedPhoto.storage_path]);
      setSignedUrls((prev) => ({ ...prev, ...refreshedUrls }));
      setPhotos((prev) => {
        const filtered = prev.filter(
          (item) =>
            !(
              item.week_number === savedPhoto.week_number &&
              item.pose === savedPhoto.pose
            )
        );
        return [savedPhoto, ...filtered];
      });

      const poseTitle = pose.charAt(0).toUpperCase() + pose.slice(1);
      setStatusMessage(`Saved Week ${selectedWeek} ${poseTitle} photo.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Photo upload failed.'
      );
    } finally {
      setUploadingPose(null);
    }
  }

  async function handlePickFromGallery(pose: PhotoPose) {
    setErrorMessage(null);
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setErrorMessage(
        'Photo library permission is required to upload from your gallery.'
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
    });

    if (result.canceled || !result.assets?.[0]?.uri) {
      return;
    }

    await processAndUpload(pose, result.assets[0].uri);
  }

  const weekPhotosCount = POSE_OPTIONS.filter((opt) =>
    photos.some((p) => p.week_number === selectedWeek && p.pose === opt.pose)
  ).length;

  const activeGhostPhoto = cameraPose
    ? findPreviousPosePhoto(photos, selectedWeek, cameraPose)
    : null;
  const activeGhostUrl = activeGhostPhoto
    ? signedUrls[activeGhostPhoto.storage_path] ?? null
    : null;

  return (
    <>
      <ScrollView
        contentContainerClassName="px-6 py-4 pb-16 gap-6"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadPhotos(true)}
            tintColor="#FAFAFA"
          />
        }>
        <Text className="text-sm text-zinc-400">
          30% ghost overlay aligns posture and distance with your prior check-in.
        </Text>

        {/* Week Selector */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 flex-row items-center justify-between">
          <Pressable
            onPress={() => {
              setStatusMessage(null);
              setSelectedWeek((w) => Math.max(1, w - 1));
            }}
            disabled={selectedWeek <= 1}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 active:opacity-70 disabled:opacity-35">
            <Ionicons name="chevron-back" size={18} color="#FAFAFA" />
          </Pressable>

          <View className="items-center gap-0.5">
            <Text className="text-lg font-bold text-zinc-50">Week {selectedWeek}</Text>
            <Text className="text-xs text-zinc-400">
              {weekPhotosCount} / 3 poses uploaded
            </Text>
          </View>

          <Pressable
            onPress={() => {
              setStatusMessage(null);
              setSelectedWeek((w) => w + 1);
            }}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 active:opacity-70">
            <Ionicons name="chevron-forward" size={18} color="#FAFAFA" />
          </Pressable>
        </View>

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-sm text-red-300">{errorMessage}</Text>
          </View>
        ) : null}

        {statusMessage ? (
          <View className="rounded-xl border border-emerald-800/80 bg-emerald-950/50 px-4 py-3">
            <Text className="text-sm text-emerald-300">{statusMessage}</Text>
          </View>
        ) : null}

        {/* Pose Cards */}
        {loading && photos.length === 0 ? (
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 items-center">
            <ActivityIndicator color="#FAFAFA" />
          </View>
        ) : (
          <View className="gap-4">
            {POSE_OPTIONS.map((item) => {
              const currentPhoto = photos.find(
                (p) => p.week_number === selectedWeek && p.pose === item.pose
              );
              const currentUrl = currentPhoto
                ? signedUrls[currentPhoto.storage_path]
                : undefined;
              const prevGhost = findPreviousPosePhoto(
                photos,
                selectedWeek,
                item.pose
              );
              const isUploadingThis = uploadingPose === item.pose;
              const anyUploading = uploadingPose !== null;

              return (
                <View
                  key={item.pose}
                  className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-4">
                  <View className="flex-row items-center justify-between">
                    <View className="gap-0.5 flex-1 pr-3">
                      <Text className="text-base font-bold text-zinc-50">
                        {item.label} Pose
                      </Text>
                      <Text className="text-xs text-zinc-400">{item.guidance}</Text>
                    </View>
                    <View
                      className={`rounded-full border px-2.5 py-1 ${
                        currentPhoto
                          ? 'border-emerald-800 bg-emerald-950/60'
                          : 'border-zinc-700 bg-zinc-800'
                      }`}>
                      <Text
                        className={`text-[11px] font-semibold ${
                          currentPhoto ? 'text-emerald-300' : 'text-zinc-300'
                        }`}>
                        {currentPhoto ? 'Uploaded' : 'Pending'}
                      </Text>
                    </View>
                  </View>

                  {currentUrl ? (
                    <View className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                      <Image
                        source={{ uri: currentUrl }}
                        resizeMode="cover"
                        className="w-full"
                        style={{ aspectRatio: 3 / 4 }}
                      />
                      {currentPhoto ? (
                        <View className="px-3 py-2 border-t border-zinc-800 flex-row items-center justify-between">
                          <Text className="text-xs text-zinc-400">
                            Captured{' '}
                            {new Date(currentPhoto.taken_at).toLocaleDateString()}
                          </Text>
                          {prevGhost ? (
                            <Text className="text-xs text-zinc-500">
                              Ghost ref: Week {prevGhost.week_number}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : (
                    <View className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 py-8 px-4 items-center gap-1.5">
                      <Ionicons name="image-outline" size={24} color="#52525B" />
                      <Text className="text-xs font-medium text-zinc-400">
                        No {item.label.toLowerCase()} photo for Week {selectedWeek}
                      </Text>
                      {prevGhost ? (
                        <Text className="text-[11px] text-zinc-500">
                          Week {prevGhost.week_number} ghost overlay ready
                        </Text>
                      ) : null}
                    </View>
                  )}

                  {isUploadingThis ? (
                    <View className="flex-row items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 py-3">
                      <ActivityIndicator size="small" color="#FAFAFA" />
                      <Text className="text-xs font-medium text-zinc-300">
                        Compressing & uploading...
                      </Text>
                    </View>
                  ) : (
                    <View className="flex-row gap-3">
                      <Pressable
                        onPress={() => setCameraPose(item.pose)}
                        disabled={anyUploading}
                        className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3 px-3 active:opacity-80 disabled:opacity-40">
                        <Ionicons name="camera-outline" size={16} color="#09090B" />
                        <Text className="text-xs font-semibold text-zinc-950">
                          {currentPhoto ? 'Retake Camera' : 'Open Camera'}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => void handlePickFromGallery(item.pose)}
                        disabled={anyUploading}
                        className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 py-3 px-3 active:opacity-80 disabled:opacity-40">
                        <Ionicons name="images-outline" size={16} color="#FAFAFA" />
                        <Text className="text-xs font-semibold text-zinc-100">
                          Gallery
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {cameraPose ? (
        <GhostCameraModal
          visible={cameraPose !== null}
          pose={cameraPose}
          weekNumber={selectedWeek}
          ghostUrl={activeGhostUrl}
          ghostWeekNumber={activeGhostPhoto?.week_number ?? null}
          onClose={() => setCameraPose(null)}
          onCapture={(uri) => {
            const targetPose = cameraPose;
            setCameraPose(null);
            if (targetPose) {
              void processAndUpload(targetPose, uri);
            }
          }}
        />
      ) : null}
    </>
  );
}
