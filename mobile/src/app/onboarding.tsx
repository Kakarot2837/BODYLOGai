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

import { OptionGroup } from '@/components/option-group';
import {
  ACTIVITY_OPTIONS,
  DIET_PREF_OPTIONS,
  GENDER_OPTIONS,
  GOAL_OPTIONS,
  TRAINING_ENV_OPTIONS,
  UNIT_OPTIONS,
} from '@/constants/options';
import { supabase } from '@/lib/supabase';
import { ftInToCm, lbsToKg } from '@/lib/units';
import { useAuth } from '@/providers/auth-provider';
import type {
  ActivityLevel,
  DietPref,
  FitnessGoal,
  Gender,
  TrainingEnv,
  UnitSystem,
} from '@/types/database';

export default function OnboardingScreen() {
  const { user, refreshProfile, signOut } = useAuth();

  const [unitSystem, setUnitSystem] = useState<UnitSystem>('metric');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<Gender>('male');
  const [heightCm, setHeightCm] = useState('');
  const [heightFeet, setHeightFeet] = useState('');
  const [heightInches, setHeightInches] = useState('');
  const [weight, setWeight] = useState('');
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>('moderate');
  const [fitnessGoal, setFitnessGoal] = useState<FitnessGoal>('lose_fat');
  const [trainingEnv, setTrainingEnv] = useState<TrainingEnv>('gym');
  const [dietPref, setDietPref] = useState<DietPref>('non_veg');

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSaveProfile() {
    setErrorMessage(null);
    if (!user) {
      setErrorMessage('You must be signed in to complete onboarding.');
      return;
    }

    const parsedAge = Number.parseInt(age.trim(), 10);
    if (!Number.isFinite(parsedAge) || parsedAge < 13 || parsedAge > 120) {
      setErrorMessage('Enter a valid age between 13 and 120.');
      return;
    }

    let finalHeightCm: number;
    if (unitSystem === 'metric') {
      finalHeightCm = Number.parseFloat(heightCm.trim());
      if (!Number.isFinite(finalHeightCm) || finalHeightCm < 100 || finalHeightCm > 250) {
        setErrorMessage('Enter a valid height in cm (100 - 250).');
        return;
      }
    } else {
      const feet = Number.parseInt(heightFeet.trim(), 10);
      const inches = heightInches.trim() === '' ? 0 : Number.parseFloat(heightInches.trim());
      if (
        !Number.isFinite(feet) ||
        feet < 3 ||
        feet > 8 ||
        !Number.isFinite(inches) ||
        inches < 0 ||
        inches >= 12
      ) {
        setErrorMessage('Enter a valid height in feet (3 - 8) and inches (0 - 11.9).');
        return;
      }
      finalHeightCm = ftInToCm(feet, inches);
    }

    const parsedWeight = Number.parseFloat(weight.trim());
    let finalWeightKg: number;
    if (unitSystem === 'metric') {
      if (!Number.isFinite(parsedWeight) || parsedWeight < 25 || parsedWeight > 350) {
        setErrorMessage('Enter a valid starting weight in kg (25 - 350).');
        return;
      }
      finalWeightKg = Number(parsedWeight.toFixed(2));
    } else {
      if (!Number.isFinite(parsedWeight) || parsedWeight < 55 || parsedWeight > 770) {
        setErrorMessage('Enter a valid starting weight in lbs (55 - 770).');
        return;
      }
      finalWeightKg = lbsToKg(parsedWeight);
    }

    setSaving(true);
    try {
      const { error: profileError } = await supabase.from('profiles').upsert({
        id: user.id,
        age: parsedAge,
        gender,
        height_cm: Number(finalHeightCm.toFixed(2)),
        activity_level: activityLevel,
        fitness_goal: fitnessGoal,
        unit_system: unitSystem,
        training_env: trainingEnv,
        diet_pref: dietPref,
      });

      if (profileError) {
        setErrorMessage(profileError.message);
        return;
      }

      const { count, error: countError } = await supabase
        .from('body_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id);

      if (countError) {
        setErrorMessage(countError.message);
        return;
      }

      if (!count || count === 0) {
        const { error: logError } = await supabase.from('body_logs').insert({
          user_id: user.id,
          weight_kg: finalWeightKg,
        });
        if (logError) {
          setErrorMessage(logError.message);
          return;
        }
      }

      await refreshProfile();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to save your baseline profile.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerClassName="px-6 py-8 pb-16"
          keyboardShouldPersistTaps="handled">
          <View className="mx-auto w-full max-w-lg gap-7">
            <View className="flex-row items-start justify-between gap-4">
              <View className="flex-1 gap-1.5">
                <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
                  BASELINE SETUP
                </Text>
                <Text className="text-2xl font-bold tracking-tight text-zinc-50">
                  Your starting numbers
                </Text>
                <Text className="text-sm text-zinc-400">
                  Stored in metric for exact BMR/TDEE math and unbiased tracking.
                </Text>
              </View>
              <Pressable
                onPress={signOut}
                className="rounded-lg border border-zinc-800 px-3 py-1.5">
                <Text className="text-xs font-medium text-zinc-400">Sign out</Text>
              </Pressable>
            </View>

            <OptionGroup
              label="Unit Preference"
              options={UNIT_OPTIONS}
              value={unitSystem}
              onChange={setUnitSystem}
            />

            <View className="flex-row gap-3">
              <View className="flex-1 gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Age
                </Text>
                <TextInput
                  value={age}
                  onChangeText={setAge}
                  placeholder="26"
                  placeholderTextColor="#52525B"
                  keyboardType="number-pad"
                  editable={!saving}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                />
              </View>

              <View className="flex-1 gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  {unitSystem === 'metric' ? 'Starting Weight (kg)' : 'Starting Weight (lbs)'}
                </Text>
                <TextInput
                  value={weight}
                  onChangeText={setWeight}
                  placeholder={unitSystem === 'metric' ? '78.5' : '173.0'}
                  placeholderTextColor="#52525B"
                  keyboardType="decimal-pad"
                  editable={!saving}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                />
              </View>
            </View>

            <OptionGroup
              label="Sex (for Mifflin-St Jeor BMR)"
              options={GENDER_OPTIONS}
              value={gender}
              onChange={setGender}
            />

            {unitSystem === 'metric' ? (
              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Height (cm)
                </Text>
                <TextInput
                  value={heightCm}
                  onChangeText={setHeightCm}
                  placeholder="178"
                  placeholderTextColor="#52525B"
                  keyboardType="decimal-pad"
                  editable={!saving}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                />
              </View>
            ) : (
              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Height (ft / in)
                </Text>
                <View className="flex-row gap-3">
                  <TextInput
                    value={heightFeet}
                    onChangeText={setHeightFeet}
                    placeholder="5 ft"
                    placeholderTextColor="#52525B"
                    keyboardType="number-pad"
                    editable={!saving}
                    className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                  />
                  <TextInput
                    value={heightInches}
                    onChangeText={setHeightInches}
                    placeholder="10 in"
                    placeholderTextColor="#52525B"
                    keyboardType="decimal-pad"
                    editable={!saving}
                    className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 text-base text-zinc-50"
                  />
                </View>
              </View>
            )}

            <OptionGroup
              label="Activity Level"
              options={ACTIVITY_OPTIONS}
              value={activityLevel}
              onChange={setActivityLevel}
              vertical
            />

            <OptionGroup
              label="Fitness Goal"
              options={GOAL_OPTIONS}
              value={fitnessGoal}
              onChange={setFitnessGoal}
            />

            <OptionGroup
              label="Training Environment"
              options={TRAINING_ENV_OPTIONS}
              value={trainingEnv}
              onChange={setTrainingEnv}
            />

            <OptionGroup
              label="Diet Preference"
              options={DIET_PREF_OPTIONS}
              value={dietPref}
              onChange={setDietPref}
            />

            {errorMessage ? (
              <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
                <Text className="text-sm text-red-300">{errorMessage}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleSaveProfile}
              disabled={saving}
              className="mt-2 items-center justify-center rounded-xl bg-zinc-50 py-4 active:opacity-80 disabled:opacity-50">
              {saving ? (
                <ActivityIndicator color="#09090B" />
              ) : (
                <Text className="text-base font-semibold text-zinc-950">
                  Save Baseline & Continue
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
