import '../global.css';

import { DarkTheme, Slot, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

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

export default function RootLayout() {
  return (
    <ThemeProvider value={DarkTheme}>
      <AuthProvider>
        <StatusBar style="light" />
        <RootNavigator />
      </AuthProvider>
    </ThemeProvider>
  );
}
