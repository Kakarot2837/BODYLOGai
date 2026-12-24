import { Link } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { supabase } from '@/lib/supabase';

interface AuthFormProps {
  mode: 'login' | 'signup';
}

export function AuthForm({ mode }: AuthFormProps) {
  const isSignup = mode === 'signup';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  async function handleSubmit() {
    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorMessage('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }
    if (isSignup && password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setErrorMessage(error.message);
          return;
        }
        if (data.user && !data.session) {
          setInfoMessage(
            'Account created. Check your inbox to confirm your email, then sign in.'
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setErrorMessage(error.message);
          return;
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to reach authentication service.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerClassName="flex-grow justify-center px-6 py-10"
          keyboardShouldPersistTaps="handled">
          <View className="mx-auto w-full max-w-md gap-8">
            <View className="gap-2">
              <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
                BODYLOG AI
              </Text>
              <Text className="text-3xl font-bold tracking-tight text-zinc-50">
                {isSignup ? 'Create your account' : 'Sign in'}
              </Text>
              <Text className="text-sm text-zinc-400">
                Reality-based body tracking. Zero noise, zero inflated numbers.
              </Text>
            </View>

            <View className="gap-4">
              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Email
                </Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor="#52525B"
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  editable={!submitting}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                />
              </View>

              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Password
                </Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Minimum 6 characters"
                  placeholderTextColor="#52525B"
                  secureTextEntry
                  autoCapitalize="none"
                  editable={!submitting}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                />
              </View>

              {isSignup ? (
                <View className="gap-2">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Confirm Password
                  </Text>
                  <TextInput
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder="Re-enter password"
                    placeholderTextColor="#52525B"
                    secureTextEntry
                    autoCapitalize="none"
                    editable={!submitting}
                    className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                  />
                </View>
              ) : null}

              {errorMessage ? (
                <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
                  <Text className="text-sm text-red-300">{errorMessage}</Text>
                </View>
              ) : null}

              {infoMessage ? (
                <View className="rounded-xl border border-emerald-800/80 bg-emerald-950/60 px-4 py-3">
                  <Text className="text-sm text-emerald-300">{infoMessage}</Text>
                </View>
              ) : null}

              <Pressable
                onPress={handleSubmit}
                disabled={submitting}
                className="mt-2 items-center justify-center rounded-xl bg-zinc-50 py-4 active:opacity-80 disabled:opacity-50">
                {submitting ? (
                  <ActivityIndicator color="#09090B" />
                ) : (
                  <Text className="text-base font-semibold text-zinc-950">
                    {isSignup ? 'Create Account' : 'Sign In'}
                  </Text>
                )}
              </Pressable>
            </View>

            <View className="flex-row items-center justify-center gap-1.5">
              <Text className="text-sm text-zinc-400">
                {isSignup ? 'Already have an account?' : 'New to BODYLOG AI?'}
              </Text>
              <Link
                href={isSignup ? '/(auth)/login' : '/(auth)/signup'}
                className="text-sm font-semibold text-zinc-100 underline">
                {isSignup ? 'Sign in' : 'Create one'}
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
