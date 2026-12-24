import '../global.css';

import { DarkTheme, Slot, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { getMissingPublicEnvVars, subscribeServerWakeStatus } from '@/lib/api';
import { AuthProvider, useAuth } from '@/providers/auth-provider';

SplashScreen.preventAutoHideAsync().catch(() => {});

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    SplashScreen.hideAsync().catch(() => {});
    console.error('RootErrorBoundary caught:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <View className="flex-1 bg-zinc-950 px-6 py-12 justify-center gap-4">
          <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-red-400">
            BODYLOG AI · STARTUP ERROR
          </Text>
          <Text className="text-xl font-bold text-zinc-50">
            Something went wrong while rendering the app.
          </Text>
          <ScrollView className="max-h-56 rounded-2xl border border-red-900/70 bg-red-950/40 p-4">
            <Text className="text-xs leading-5 text-red-200">
              {this.state.error.name}: {this.state.error.message}
            </Text>
          </ScrollView>
          <Pressable
            onPress={() => this.setState({ error: null })}
            className="items-center rounded-xl bg-zinc-50 py-3.5 active:opacity-80">
            <Text className="text-sm font-bold text-zinc-950">Try Again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

function MissingConfigScreen({ missingVars }: { missingVars: string[] }) {
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <View className="flex-1 bg-zinc-950 px-6 py-12 justify-center gap-4">
      <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-400">
        BODYLOG AI · CONFIGURATION ERROR
      </Text>
      <Text className="text-xl font-bold text-zinc-50">
        Missing Build Environment Variables
      </Text>
      <Text className="text-sm leading-6 text-zinc-300">
        This build did not receive required public configuration variables during bundling:
      </Text>
      <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 gap-2">
        {missingVars.map((name) => (
          <Text key={name} className="text-xs font-semibold text-amber-300">
            • {name}
          </Text>
        ))}
      </View>
      <Text className="text-xs leading-5 text-zinc-400">
        Set these under EAS preview environment variables (Plain text visibility) or eas.json build.preview.env and rebuild the APK.
      </Text>
    </View>
  );
}

function RootNavigator() {
  const { session, profile, loading, profileLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  const isReady = !loading && !profileLoading;

  useEffect(() => {
    const hideFailsafe = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 5000);
    return () => clearTimeout(hideFailsafe);
  }, []);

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
  const missingVars = getMissingPublicEnvVars();

  return (
    <ThemeProvider value={DarkTheme}>
      <StatusBar style="light" />
      <RootErrorBoundary>
        {missingVars.length > 0 ? (
          <MissingConfigScreen missingVars={missingVars} />
        ) : (
          <AuthProvider>
            <RootNavigator />
            <ServerWakeBanner />
          </AuthProvider>
        )}
      </RootErrorBoundary>
    </ThemeProvider>
  );
}
