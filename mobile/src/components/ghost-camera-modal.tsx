import { Ionicons } from '@expo/vector-icons';
import { type CameraType, CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { PhotoPose } from '@/types/database';

interface GhostCameraModalProps {
  visible: boolean;
  pose: PhotoPose;
  weekNumber: number;
  ghostUrl: string | null;
  ghostWeekNumber: number | null;
  onCapture: (uri: string) => void;
  onClose: () => void;
}

type TimerSeconds = 0 | 3 | 5;

const TIMER_CYCLE: TimerSeconds[] = [0, 3, 5];

export function GhostCameraModal({
  visible,
  pose,
  weekNumber,
  ghostUrl,
  ghostWeekNumber,
  onCapture,
  onClose,
}: GhostCameraModalProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [facing, setFacing] = useState<CameraType>('back');
  const [ghostEnabled, setGhostEnabled] = useState(true);
  const [timerSeconds, setTimerSeconds] = useState<TimerSeconds>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function clearActiveTimer() {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    setCountdown(null);
  }

  useEffect(() => {
    if (!visible) {
      clearActiveTimer();
      setCameraReady(false);
      setCapturing(false);
      setErrorMessage(null);
    }
    return () => {
      clearActiveTimer();
    };
  }, [visible]);

  async function takePictureNow() {
    if (!cameraRef.current || capturing) return;
    setCapturing(true);
    setErrorMessage(null);
    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 0.9,
      });
      if (!picture?.uri) {
        setErrorMessage('Camera returned an empty image. Please try again.');
        return;
      }
      onCapture(picture.uri);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to capture photo.'
      );
    } finally {
      setCapturing(false);
    }
  }

  function handleShutterPress() {
    if (!cameraReady || capturing) return;

    if (countdown !== null) {
      clearActiveTimer();
      return;
    }

    if (timerSeconds === 0) {
      void takePictureNow();
      return;
    }

    let remaining = timerSeconds;
    setCountdown(remaining);
    timerIntervalRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearActiveTimer();
        void takePictureNow();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  }

  function cycleTimer() {
    if (countdown !== null) return;
    const nextIndex = (TIMER_CYCLE.indexOf(timerSeconds) + 1) % TIMER_CYCLE.length;
    setTimerSeconds(TIMER_CYCLE[nextIndex]);
  }

  const poseLabel = pose.charAt(0).toUpperCase() + pose.slice(1);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-zinc-950">
        {!permission ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color="#FAFAFA" />
          </View>
        ) : !permission.granted ? (
          <View className="flex-1 justify-between px-6 py-8">
            <Pressable
              onPress={onClose}
              className="self-start rounded-xl border border-zinc-800 px-3.5 py-2">
              <Text className="text-xs font-semibold text-zinc-300">Close</Text>
            </Pressable>

            <View className="gap-4 items-center px-4">
              <Ionicons name="camera-outline" size={40} color="#FAFAFA" />
              <Text className="text-xl font-bold text-zinc-50 text-center">
                Camera Permission Required
              </Text>
              <Text className="text-sm text-zinc-400 text-center">
                Allow camera access to capture Week {weekNumber} ({poseLabel}) with the 30% ghost alignment overlay.
              </Text>
              <Pressable
                onPress={requestPermission}
                className="mt-2 rounded-xl bg-zinc-50 px-6 py-3.5 active:opacity-80">
                <Text className="text-sm font-semibold text-zinc-950">
                  Grant Camera Access
                </Text>
              </Pressable>
            </View>

            <View />
          </View>
        ) : (
          <View className="flex-1">
            {/* Top Bar */}
            <View className="flex-row items-center justify-between px-4 py-3 bg-zinc-950 border-b border-zinc-900">
              <Pressable
                onPress={onClose}
                className="rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
                <Text className="text-xs font-semibold text-zinc-300">Cancel</Text>
              </Pressable>

              <View className="items-center">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Week {weekNumber} · {poseLabel}
                </Text>
                {ghostUrl && ghostWeekNumber ? (
                  <Text className="text-[11px] text-zinc-500">
                    Ghost from Week {ghostWeekNumber} (30%)
                  </Text>
                ) : (
                  <Text className="text-[11px] text-zinc-500">
                    Baseline pose (no prior photo)
                  </Text>
                )}
              </View>

              <Pressable
                onPress={() =>
                  setFacing((prev) => (prev === 'back' ? 'front' : 'back'))
                }
                className="rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
                <Ionicons name="camera-reverse-outline" size={18} color="#FAFAFA" />
              </Pressable>
            </View>

            {/* Camera Viewfinder + 30% Ghost Overlay */}
            <View className="flex-1 bg-black relative overflow-hidden">
              <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing={facing}
                onCameraReady={() => setCameraReady(true)}
              />

              {ghostUrl && ghostEnabled ? (
                <Image
                  source={{ uri: ghostUrl }}
                  resizeMode="cover"
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { opacity: 0.3 }]}
                />
              ) : null}

              {countdown !== null ? (
                <View
                  pointerEvents="none"
                  className="absolute inset-0 items-center justify-center bg-black/35">
                  <Text className="text-8xl font-bold text-zinc-50">{countdown}</Text>
                  <Text className="mt-2 text-xs font-semibold uppercase tracking-widest text-zinc-300">
                    Tap shutter to cancel
                  </Text>
                </View>
              ) : null}

              {errorMessage ? (
                <View className="absolute bottom-4 left-4 right-4 rounded-xl border border-red-900 bg-red-950/90 px-4 py-3">
                  <Text className="text-xs text-red-200">{errorMessage}</Text>
                </View>
              ) : null}
            </View>

            {/* Bottom Controls */}
            <View className="flex-row items-center justify-between px-6 py-5 bg-zinc-950 border-t border-zinc-900">
              <Pressable
                onPress={() => setGhostEnabled((prev) => !prev)}
                disabled={!ghostUrl}
                className={`rounded-xl border px-3.5 py-2.5 min-w-[96px] items-center ${
                  !ghostUrl
                    ? 'border-zinc-900 bg-zinc-950 opacity-40'
                    : ghostEnabled
                      ? 'border-zinc-100 bg-zinc-100'
                      : 'border-zinc-800 bg-zinc-900'
                }`}>
                <Text
                  className={`text-xs font-semibold ${
                    ghostUrl && ghostEnabled ? 'text-zinc-950' : 'text-zinc-300'
                  }`}>
                  {!ghostUrl
                    ? 'No Ghost'
                    : ghostEnabled
                      ? 'Ghost: ON'
                      : 'Ghost: OFF'}
                </Text>
              </Pressable>

              <Pressable
                onPress={handleShutterPress}
                disabled={!cameraReady || capturing}
                className="h-18 w-18 rounded-full border-4 border-zinc-200 items-center justify-center p-1 active:opacity-75 disabled:opacity-40"
                style={{ width: 72, height: 72 }}>
                <View
                  className={`w-full h-full rounded-full items-center justify-center ${
                    countdown !== null ? 'bg-red-500' : 'bg-zinc-50'
                  }`}>
                  {capturing ? (
                    <ActivityIndicator color="#09090B" />
                  ) : countdown !== null ? (
                    <Ionicons name="close" size={24} color="#FAFAFA" />
                  ) : null}
                </View>
              </Pressable>

              <Pressable
                onPress={cycleTimer}
                disabled={countdown !== null}
                className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 min-w-[96px] items-center active:opacity-75 disabled:opacity-40">
                <Text className="text-xs font-semibold text-zinc-200">
                  Timer: {timerSeconds === 0 ? 'Off' : `${timerSeconds}s`}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}
