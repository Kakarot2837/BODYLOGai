import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type IndianFoodItem, searchIndianFoods } from '@/lib/api';
import type { MealType } from '@/types/database';

interface FoodSearchModalProps {
  visible: boolean;
  initialMealType: MealType;
  onSelectFood: (item: IndianFoodItem, multiplier: number, mealType: MealType) => void;
  onClose: () => void;
}

const MEAL_TYPES: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'snack', label: 'Snack' },
  { value: 'dinner', label: 'Dinner' },
];

const MULTIPLIERS = [0.5, 1, 1.5, 2];

export function FoodSearchModal({
  visible,
  initialMealType,
  onSelectFood,
  onClose,
}: FoodSearchModalProps) {
  const [query, setQuery] = useState('');
  const [mealType, setMealType] = useState<MealType>(initialMealType);
  const [multiplier, setMultiplier] = useState<number>(1);
  const [results, setResults] = useState<IndianFoodItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setMealType(initialMealType);
      setMultiplier(1);
    }
  }, [visible, initialMealType]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const list = await searchIndianFoods(query);
        if (active) setResults(list);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to search Indian foods.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [visible, query]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-zinc-950">
        <View className="px-5 pt-4 pb-3 border-b border-zinc-900 gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-lg font-bold text-zinc-50">
              Search Indian Foods
            </Text>
            <Pressable
              onPress={onClose}
              className="rounded-xl border border-zinc-800 px-3 py-1.5">
              <Text className="text-xs font-semibold text-zinc-300">Close</Text>
            </Pressable>
          </View>

          <View className="flex-row items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5">
            <Ionicons name="search-outline" size={16} color="#71717A" />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search roti, dal, soya, paneer, eggs, oats..."
              placeholderTextColor="#52525B"
              className="flex-1 text-sm text-zinc-50"
              autoFocus
            />
          </View>

          <View className="flex-row gap-1.5">
            {MEAL_TYPES.map((m) => (
              <Pressable
                key={m.value}
                onPress={() => setMealType(m.value)}
                className={`flex-1 rounded-lg border py-1.5 items-center ${
                  mealType === m.value
                    ? 'border-zinc-100 bg-zinc-100'
                    : 'border-zinc-800 bg-zinc-900'
                }`}>
                <Text
                  className={`text-[11px] font-semibold ${
                    mealType === m.value ? 'text-zinc-950' : 'text-zinc-300'
                  }`}>
                  {m.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View className="flex-row items-center gap-2">
            <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Servings:
            </Text>
            {MULTIPLIERS.map((m) => (
              <Pressable
                key={m}
                onPress={() => setMultiplier(m)}
                className={`rounded-lg border px-2.5 py-1 ${
                  multiplier === m
                    ? 'border-zinc-100 bg-zinc-100'
                    : 'border-zinc-800 bg-zinc-900'
                }`}>
                <Text
                  className={`text-xs font-semibold ${
                    multiplier === m ? 'text-zinc-950' : 'text-zinc-300'
                  }`}>
                  {m}x
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <ScrollView contentContainerClassName="px-5 py-4 pb-12 gap-2.5">
          {error ? (
            <View className="rounded-xl border border-red-900/80 bg-red-950/60 p-3">
              <Text className="text-xs text-red-200">{error}</Text>
            </View>
          ) : null}

          {loading ? (
            <ActivityIndicator color="#FAFAFA" className="py-6" />
          ) : results.length === 0 ? (
            <Text className="text-sm text-zinc-400 py-4">
              No staples found for "{query}".
            </Text>
          ) : (
            results.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onSelectFood(item, multiplier, mealType)}
                className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 flex-row items-center justify-between gap-3 active:opacity-75">
                <View className="flex-1 gap-1">
                  <Text className="text-sm font-bold text-zinc-50">
                    {item.name}
                  </Text>
                  <Text className="text-xs text-zinc-400">
                    {multiplier}x · {item.serving_desc}
                  </Text>
                  <Text className="text-[11px] text-zinc-400">
                    P {(item.protein_g * multiplier).toFixed(1)}g · C{' '}
                    {(item.carbs_g * multiplier).toFixed(1)}g · F{' '}
                    {(item.fat_g * multiplier).toFixed(1)}g · Fib{' '}
                    {(item.fibre_g * multiplier).toFixed(1)}g
                  </Text>
                </View>

                <View className="items-end gap-1">
                  <Text className="text-base font-bold text-zinc-50">
                    {Math.round(item.calories * multiplier)} kcal
                  </Text>
                  <Text className="text-[11px] font-semibold text-emerald-400">
                    + Add
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
