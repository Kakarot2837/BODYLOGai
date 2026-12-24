import '../global.css';

import { DarkTheme, Slot, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { subscribeServerWakeStatus } from '@/lib/api';
import { AuthProvider, useAuth } from '@/providers/auth-provider';

SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { session, profile, loading, profileLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  const isReady = !loading && !profileLoading;

  useEffect(() => {
    if (isReady) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [isReady]);

  useEffect(() => {
    if (!isReady) return;

    const firstSegment = segments[0];
    const inAuthGroup = firstSegment === '(auth)';
    const onOnboarding = firstSegment === 'onboarding';

    if (!session) {
      if (!inAuthGroup) {
        router.replace('/(auth)/login');
      }
      return;
    }

    if (!profile) {
      if (!onOnboarding) {
        router.replace('/onboarding');
      }
      return;
    }

    if (inAuthGroup || onOnboarding) {
      router.replace('/(tabs)');
    }
  }, [isReady, session, profile, segments, router]);

  if (!isReady) {
    return (
      <View className="flex-1 items-center justify-center bg-zinc-950 gap-3">
        <Text className="text-xs font-semibold uppercase tracking-[0.3em] text-zinc-400">
          BODYLOG AI
        </Text>
        <ActivityIndicator color="#FAFAFA" />
      </View>
    );
  }

  return <Slot />;
}

function ServerWakeBanner() {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    return subscribeServerWakeStatus(setWaking);
  }, []);

  if (!waking) return null;

  return (
    <View
      pointerEvents="none"
      className="absolute top-12 left-0 right-0 z-50 items-center px-4">
      <View className="flex-row items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900/95 px-4 py-2">
        <ActivityIndicator size="small" color="#FBBF24" />
        <Text className="text-xs font-semibold text-zinc-100">
          Waking up server...
        </Text>
      </View>
    </View>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider value={DarkTheme}>
      <AuthProvider>
        <StatusBar style="light" />
        <RootNavigator />
        <ServerWakeBanner />
      </AuthProvider>
    </ThemeProvider>
  );
}
