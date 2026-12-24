import { Ionicons } from '@expo/vector-icons';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BarcodeScannerModal } from '@/components/barcode-scanner-modal';
import { FoodSearchModal } from '@/components/food-search-modal';
import {
  type IndianFoodItem,
  analyzeFoodPhoto,
  calculateMetrics,
  generateDietPlan,
  lookupBarcode,
} from '@/lib/api';
import { getLabFocusForDiet } from '@/lib/blood-foods';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import type {
  BloodMarker,
  BloodReport,
  BodyLog,
  DietPlan,
  DietPref,
  FoodLog,
  FoodSource,
  MealOption,
  MealType,
  WaterLog,
} from '@/types/database';

const WATER_TARGET_ML = 2500;

const MEAL_TYPE_OPTIONS: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'snack', label: 'Snack' },
  { value: 'dinner', label: 'Dinner' },
];

interface DraftFoodEntry {
  food_name: string;
  quantity_desc: string;
  meal_type: MealType;
  calories: string;
  protein_g: string;
  carbs_g: string;
  fat_g: string;
  fibre_g: string;
  source: FoodSource;
  banner?: string;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function DietScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const todayIso = getLocalTodayIso();

  const [activeDietPlan, setActiveDietPlan] = useState<DietPlan | null>(null);
  const [foodLogs, setFoodLogs] = useState<FoodLog[]>([]);
  const [waterLogs, setWaterLogs] = useState<WaterLog[]>([]);
  const [latestLabMarkers, setLatestLabMarkers] = useState<
    Pick<BloodMarker, 'marker_key' | 'display_name' | 'value' | 'unit' | 'status'>[]
  >([]);
  const [labReportDate, setLabReportDate] = useState<string | null>(null);
  const [fallbackTargets, setFallbackTargets] = useState({
    calories: 2000,
    protein_g: 140,
    carbs_g: 220,
    fat_g: 60,
    fibre_g: 28,
  });
  const [latestWeightKg, setLatestWeightKg] = useState<number>(75);

  const [dietPref, setDietPref] = useState<DietPref>(profile?.diet_pref ?? 'non_veg');
  const [budgetMode, setBudgetMode] = useState<boolean>(true);
  const [planExpanded, setPlanExpanded] = useState<boolean>(false);
  const [swappedMeals, setSwappedMeals] = useState<Record<string, boolean>>({});

  const [searchOpen, setSearchOpen] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [draftEntry, setDraftEntry] = useState<DraftFoodEntry | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const [savingFood, setSavingFood] = useState(false);
  const [addingWater, setAddingWater] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadDietData = useCallback(
    async (isPullRefresh = false) => {
      if (!user || !profile) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const [planRes, foodRes, waterRes, logRes, latestReportRes] = await Promise.all([
          supabase
            .from('diet_plans')
            .select('*')
            .eq('user_id', user.id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle<DietPlan>(),
          supabase
            .from('food_logs')
            .select('*')
            .eq('user_id', user.id)
            .eq('logged_date', todayIso)
            .order('created_at', { ascending: false })
            .returns<FoodLog[]>(),
          supabase
            .from('water_logs')
            .select('*')
            .eq('user_id', user.id)
            .eq('logged_date', todayIso)
            .returns<WaterLog[]>(),
          supabase
            .from('body_logs')
            .select('weight_kg')
            .eq('user_id', user.id)
            .order('logged_at', { ascending: false })
            .limit(1)
            .maybeSingle<Pick<BodyLog, 'weight_kg'>>(),
          supabase
            .from('blood_reports')
            .select('id, report_date')
            .eq('user_id', user.id)
            .order('report_date', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle<Pick<BloodReport, 'id' | 'report_date'>>(),
        ]);

        if (planRes.error) setErrorMessage(planRes.error.message);
        if (foodRes.error) setErrorMessage(foodRes.error.message);
        if (waterRes.error) setErrorMessage(waterRes.error.message);

        const weightKg = logRes.data?.weight_kg ?? 75;
        setLatestWeightKg(weightKg);
        setActiveDietPlan(planRes.data ?? null);
        setFoodLogs(foodRes.data ?? []);
        setWaterLogs(waterRes.data ?? []);

        if (latestReportRes.data?.id) {
          const { data: markerRows } = await supabase
            .from('blood_markers')
            .select('marker_key, display_name, value, unit, status')
            .eq('report_id', latestReportRes.data.id)
            .neq('status', 'normal')
            .returns<
              Pick<BloodMarker, 'marker_key' | 'display_name' | 'value' | 'unit' | 'status'>[]
            >();
          setLatestLabMarkers(markerRows ?? []);
          setLabReportDate(latestReportRes.data.report_date);
        } else {
          setLatestLabMarkers([]);
          setLabReportDate(null);
        }

        if (!planRes.data) {
          setPlanExpanded(true);
          try {
            const m = await calculateMetrics({
              weight_kg: weightKg,
              height_cm: profile.height_cm,
              age: profile.age,
              gender: profile.gender,
              activity_level: profile.activity_level,
            });
            const kcal =
              profile.fitness_goal === 'lose_fat'
                ? m.cut_calories
                : profile.fitness_goal === 'lean_bulk'
                  ? m.lean_bulk_calories
                  : m.tdee;
            const p = Math.round(
              weightKg * (profile.fitness_goal === 'lose_fat' ? 2.0 : 1.8)
            );
            const f = Math.max(35, Math.round((kcal * 0.25) / 9));
            const c = Math.max(40, Math.round((kcal - p * 4 - f * 9) / 4));
            setFallbackTargets({
              calories: kcal,
              protein_g: p,
              carbs_g: c,
              fat_g: f,
              fibre_g: Math.max(22, Math.round((kcal / 1000) * 14)),
            });
          } catch {
            // Keep default fallback targets if backend temporarily unreachable
          }
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load nutrition data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, profile, todayIso]
  );

  useFocusEffect(
    useCallback(() => {
      void loadDietData(false);
    }, [loadDietData])
  );

  const { summary: labFocusSummary, priorities: labPriorities } = useMemo(
    () => getLabFocusForDiet(latestLabMarkers, dietPref),
    [latestLabMarkers, dietPref]
  );

  const plannedTargets = useMemo(() => {
    if (activeDietPlan) {
      return {
        calories: activeDietPlan.target_calories,
        protein_g: activeDietPlan.target_protein_g,
        carbs_g: activeDietPlan.target_carbs_g,
        fat_g: activeDietPlan.target_fat_g,
        fibre_g: activeDietPlan.plan_json.target_fibre_g ?? fallbackTargets.fibre_g,
      };
    }
    return fallbackTargets;
  }, [activeDietPlan, fallbackTargets]);

  const actualTotals = useMemo(
    () =>
      foodLogs.reduce(
        (acc, item) => ({
          calories: acc.calories + Number(item.calories),
          protein_g: acc.protein_g + Number(item.protein_g),
          carbs_g: acc.carbs_g + Number(item.carbs_g),
          fat_g: acc.fat_g + Number(item.fat_g),
          fibre_g: acc.fibre_g + Number(item.fibre_g),
        }),
        { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 }
      ),
    [foodLogs]
  );

  const todayWaterMl = useMemo(
    () => waterLogs.reduce((acc, w) => acc + Number(w.amount_ml), 0),
    [waterLogs]
  );

  async function handleAddWater(amountMl = 250) {
    if (!user || addingWater) return;
    setAddingWater(true);
    try {
      const { data, error } = await supabase
        .from('water_logs')
        .insert({
          user_id: user.id,
          logged_date: todayIso,
          amount_ml: amountMl,
        })
        .select('*')
        .single<WaterLog>();
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      if (data) setWaterLogs((prev) => [...prev, data]);
    } finally {
      setAddingWater(false);
    }
  }

  async function insertFoodLog(entry: {
    meal_type: MealType;
    food_name: string;
    quantity_desc: string;
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fibre_g: number;
    source: FoodSource;
  }) {
    if (!user) return;
    const { data, error } = await supabase
      .from('food_logs')
      .insert({
        user_id: user.id,
        logged_date: todayIso,
        ...entry,
      })
      .select('*')
      .single<FoodLog>();

    if (error) {
      throw new Error(error.message);
    }
    if (data) {
      setFoodLogs((prev) => [data, ...prev]);
    }
  }

  async function handleSelectDatabaseFood(
    item: IndianFoodItem,
    multiplier: number,
    mealType: MealType
  ) {
    setSearchOpen(false);
    setErrorMessage(null);
    try {
      await insertFoodLog({
        meal_type: mealType,
        food_name: item.name,
        quantity_desc: `${multiplier}x (${item.serving_desc})`,
        calories: Number((item.calories * multiplier).toFixed(1)),
        protein_g: Number((item.protein_g * multiplier).toFixed(1)),
        carbs_g: Number((item.carbs_g * multiplier).toFixed(1)),
        fat_g: Number((item.fat_g * multiplier).toFixed(1)),
        fibre_g: Number((item.fibre_g * multiplier).toFixed(1)),
        source: 'database',
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to log food.');
    }
  }

  async function processMealPhotoUri(uri: string) {
    setAnalyzingPhoto(true);
    setErrorMessage(null);
    try {
      const rendered = await ImageManipulator.manipulate(uri, {
        maxWidth: 1080,
      }).renderAsync();
      const saved = await rendered.saveAsync({
        compress: 0.75,
        format: SaveFormat.JPEG,
        base64: true,
      });

      if (!saved.base64) {
        throw new Error('Could not read base64 image for meal analysis.');
      }

      const estimate = await analyzeFoodPhoto(saved.base64, 'lunch');
      setDraftEntry({
        food_name: estimate.meal_summary,
        quantity_desc: estimate.quantity_desc,
        meal_type: 'lunch',
        calories: String(Math.round(estimate.calories)),
        protein_g: estimate.protein_g.toFixed(1),
        carbs_g: estimate.carbs_g.toFixed(1),
        fat_g: estimate.fat_g.toFixed(1),
        fibre_g: estimate.fibre_g.toFixed(1),
        source: 'ai_photo',
        banner: estimate.disclaimer,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to analyze meal photo.'
      );
    } finally {
      setAnalyzingPhoto(false);
    }
  }

  function handleSnapMealPhoto() {
    const launchCamera = async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setErrorMessage('Camera permission is required to snap a meal photo.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ quality: 0.9 });
      if (!res.canceled && res.assets?.[0]?.uri) {
        await processMealPhotoUri(res.assets[0].uri);
      }
    };

    const launchGallery = async () => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setErrorMessage('Photo library permission is required.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        await processMealPhotoUri(res.assets[0].uri);
      }
    };

    if (Platform.OS === 'web') {
      void launchGallery();
      return;
    }

    Alert.alert('Snap Meal Photo', 'Choose photo source for rough AI estimation:', [
      { text: 'Camera', onPress: () => void launchCamera() },
      { text: 'Gallery', onPress: () => void launchGallery() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function handleScannedBarcode(code: string) {
    setBarcodeOpen(false);
    setLookingUpBarcode(true);
    setErrorMessage(null);
    try {
      const result = await lookupBarcode(code);
      if (result.found) {
        setDraftEntry({
          food_name: result.product_name ?? `Product ${result.code}`,
          quantity_desc: result.serving_desc ?? '100g',
          meal_type: 'snack',
          calories: String(Math.round(result.calories ?? 0)),
          protein_g: (result.protein_g ?? 0).toFixed(1),
          carbs_g: (result.carbs_g ?? 0).toFixed(1),
          fat_g: (result.fat_g ?? 0).toFixed(1),
          fibre_g: (result.fibre_g ?? 0).toFixed(1),
          source: 'barcode',
          banner: result.message,
        });
      } else {
        setDraftEntry({
          food_name: result.product_name ?? '',
          quantity_desc: '1 serving',
          meal_type: 'snack',
          calories: '',
          protein_g: '0',
          carbs_g: '0',
          fat_g: '0',
          fibre_g: '0',
          source: 'custom',
          banner: result.message,
        });
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Barcode lookup failed.'
      );
    } finally {
      setLookingUpBarcode(false);
    }
  }

  async function handleSaveDraftFood() {
    if (!draftEntry) return;
    const cal = Number.parseFloat(draftEntry.calories);
    const p = Number.parseFloat(draftEntry.protein_g || '0');
    const c = Number.parseFloat(draftEntry.carbs_g || '0');
    const f = Number.parseFloat(draftEntry.fat_g || '0');
    const fib = Number.parseFloat(draftEntry.fibre_g || '0');

    if (!draftEntry.food_name.trim() || !Number.isFinite(cal) || cal < 0) {
      setErrorMessage('Enter a food name and valid calorie amount.');
      return;
    }

    setSavingFood(true);
    setErrorMessage(null);
    try {
      await insertFoodLog({
        meal_type: draftEntry.meal_type,
        food_name: draftEntry.food_name.trim(),
        quantity_desc: draftEntry.quantity_desc.trim() || '1 serving',
        calories: Number(cal.toFixed(1)),
        protein_g: Number.isFinite(p) && p >= 0 ? Number(p.toFixed(1)) : 0,
        carbs_g: Number.isFinite(c) && c >= 0 ? Number(c.toFixed(1)) : 0,
        fat_g: Number.isFinite(f) && f >= 0 ? Number(f.toFixed(1)) : 0,
        fibre_g: Number.isFinite(fib) && fib >= 0 ? Number(fib.toFixed(1)) : 0,
        source: draftEntry.source,
      });
      setDraftEntry(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save food log.');
    } finally {
      setSavingFood(false);
    }
  }

  async function handleGenerateDietPlan() {
    if (!user || !profile) return;
    setGeneratingPlan(true);
    setErrorMessage(null);
    try {
      const targetCalories = plannedTargets.calories;
      const generated = await generateDietPlan({
        diet_pref: dietPref,
        budget_mode: budgetMode,
        target_calories: targetCalories,
        weight_kg: latestWeightKg,
        fitness_goal: profile.fitness_goal,
        lab_priorities: labPriorities,
      });

      await supabase
        .from('diet_plans')
        .update({ is_active: false })
        .eq('user_id', user.id)
        .eq('is_active', true);

      const { data, error } = await supabase
        .from('diet_plans')
        .insert({
          user_id: user.id,
          diet_pref: generated.diet_pref,
          budget_mode: generated.budget_mode,
          target_calories: generated.target_calories,
          target_protein_g: generated.target_protein_g,
          target_carbs_g: generated.target_carbs_g,
          target_fat_g: generated.target_fat_g,
          plan_json: {
            plan_title: generated.plan_title,
            target_fibre_g: generated.target_fibre_g,
            meals: generated.meals,
            planned_totals: generated.planned_totals,
          },
          is_active: true,
        })
        .select('*')
        .single<DietPlan>();

      if (error || !data) {
        setErrorMessage(error?.message ?? 'Unable to save diet plan.');
        return;
      }
      setActiveDietPlan(data);
      setSwappedMeals({});
      setPlanExpanded(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate Indian meal plan.'
      );
    } finally {
      setGeneratingPlan(false);
    }
  }

  async function handleLogPlannedMeal(mealType: MealType, option: MealOption) {
    setErrorMessage(null);
    try {
      await insertFoodLog({
        meal_type: mealType,
        food_name: option.food_name,
        quantity_desc: option.quantity_desc,
        calories: option.calories,
        protein_g: option.protein_g,
        carbs_g: option.carbs_g,
        fat_g: option.fat_g,
        fibre_g: option.fibre_g,
        source: 'database',
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to log meal.');
    }
  }

  async function handleDeleteFoodLog(id: string) {
    const { error } = await supabase.from('food_logs').delete().eq('id', id);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setFoodLogs((prev) => prev.filter((item) => item.id !== id));
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <ScrollView
        contentContainerClassName="px-6 py-8 pb-16 gap-6"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadDietData(true)}
            tintColor="#FAFAFA"
          />
        }>
        {/* Header */}
        <View className="flex-row items-start justify-between gap-3">
          <View className="gap-1 flex-1">
            <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
              NUTRITION
            </Text>
            <Text className="text-2xl font-bold tracking-tight text-zinc-50">
              Diet & Macros
            </Text>
          </View>
          <Pressable
            onPress={() => router.push('/health/blood-reports')}
            className="rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
            <Text className="text-xs font-semibold text-zinc-300">Labs</Text>
          </Pressable>
        </View>

        {labFocusSummary ? (
          <Pressable
            onPress={() => router.push('/health/blood-reports')}
            className="rounded-2xl border border-amber-800/80 bg-amber-950/40 p-3.5 flex-row items-center justify-between gap-3 active:opacity-80">
            <View className="flex-1 gap-0.5">
              <Text className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Lab Focus Active{labReportDate ? ` · ${labReportDate}` : ''}
              </Text>
              <Text className="text-xs text-amber-100" numberOfLines={2}>
                {labFocusSummary}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#FCD34D" />
          </Pressable>
        ) : null}

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-xs text-red-200">{errorMessage}</Text>
          </View>
        ) : null}

        {/* Actual vs. Planned Card + Water */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              Actual vs. Planned (Today)
            </Text>
            <Text className="text-xs font-semibold text-zinc-300">
              {Math.round(actualTotals.calories)} / {plannedTargets.calories} kcal
            </Text>
          </View>

          {loading && foodLogs.length === 0 ? (
            <ActivityIndicator color="#FAFAFA" className="py-3" />
          ) : (
            <View className="gap-3">
              <MacroProgressBar
                label="Calories"
                actual={actualTotals.calories}
                target={plannedTargets.calories}
                unit="kcal"
              />
              <MacroProgressBar
                label="Protein"
                actual={actualTotals.protein_g}
                target={plannedTargets.protein_g}
                unit="g"
              />
              <MacroProgressBar
                label="Carbs"
                actual={actualTotals.carbs_g}
                target={plannedTargets.carbs_g}
                unit="g"
              />
              <MacroProgressBar
                label="Fat"
                actual={actualTotals.fat_g}
                target={plannedTargets.fat_g}
                unit="g"
              />
              <MacroProgressBar
                label="Fibre"
                actual={actualTotals.fibre_g}
                target={plannedTargets.fibre_g}
                unit="g"
              />
            </View>
          )}

          {/* Water Counter */}
          <View className="flex-row items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 mt-1">
            <View className="gap-0.5">
              <Text className="text-xs font-semibold text-zinc-200">
                Water: {todayWaterMl} / {WATER_TARGET_ML} ml
              </Text>
              <Text className="text-[11px] text-zinc-500">
                {todayWaterMl >= WATER_TARGET_ML
                  ? 'Daily hydration target met'
                  : `${WATER_TARGET_ML - todayWaterMl} ml remaining`}
              </Text>
            </View>
            <Pressable
              onPress={() => void handleAddWater(250)}
              disabled={addingWater}
              className="rounded-xl bg-zinc-50 px-3.5 py-2 active:opacity-80 disabled:opacity-50">
              <Text className="text-xs font-bold text-zinc-950">+250 ml</Text>
            </Pressable>
          </View>
        </View>

        {/* 3 Fast Logging Buttons */}
        <View className="gap-2.5">
          <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            Quick Log Food
          </Text>
          <View className="flex-row gap-2.5">
            <Pressable
              onPress={() => setSearchOpen(true)}
              className="flex-1 rounded-xl bg-zinc-50 py-3 px-2 items-center gap-1.5 active:opacity-80">
              <Ionicons name="search-outline" size={18} color="#09090B" />
              <Text className="text-[11px] font-bold text-zinc-950 text-center">
                Indian Foods
              </Text>
            </Pressable>

            <Pressable
              onPress={handleSnapMealPhoto}
              disabled={analyzingPhoto}
              className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 py-3 px-2 items-center gap-1.5 active:opacity-80 disabled:opacity-50">
              {analyzingPhoto ? (
                <ActivityIndicator size="small" color="#FAFAFA" />
              ) : (
                <Ionicons name="camera-outline" size={18} color="#FAFAFA" />
              )}
              <Text className="text-[11px] font-semibold text-zinc-100 text-center">
                {analyzingPhoto ? 'Analyzing...' : 'Meal Photo'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setBarcodeOpen(true)}
              disabled={lookingUpBarcode}
              className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 py-3 px-2 items-center gap-1.5 active:opacity-80 disabled:opacity-50">
              {lookingUpBarcode ? (
                <ActivityIndicator size="small" color="#FAFAFA" />
              ) : (
                <Ionicons name="barcode-outline" size={18} color="#FAFAFA" />
              )}
              <Text className="text-[11px] font-semibold text-zinc-100 text-center">
                {lookingUpBarcode ? 'Lookup...' : 'Barcode'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Today's Food Logs */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
              Today's Food Log
            </Text>
            <Text className="text-xs text-zinc-500">{foodLogs.length} items</Text>
          </View>

          {foodLogs.length === 0 ? (
            <Text className="text-xs text-zinc-500">
              Nothing logged today yet. Use Indian Foods, Meal Photo, or Barcode above.
            </Text>
          ) : (
            <View className="gap-2">
              {foodLogs.map((log) => (
                <View
                  key={log.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 flex-row items-center justify-between gap-2">
                  <View className="flex-1 gap-0.5">
                    <Text className="text-sm font-semibold text-zinc-100">
                      {log.food_name}
                    </Text>
                    <Text className="text-[11px] text-zinc-400">
                      {log.meal_type.toUpperCase()} · {log.quantity_desc}
                    </Text>
                    <Text className="text-[11px] text-zinc-500">
                      {Math.round(Number(log.calories))} kcal · P {Number(log.protein_g).toFixed(0)}g · C{' '}
                      {Number(log.carbs_g).toFixed(0)}g · F {Number(log.fat_g).toFixed(0)}g
                    </Text>
                  </View>

                  <Pressable
                    onPress={() => void handleDeleteFoodLog(log.id)}
                    className="p-2 active:opacity-60">
                    <Ionicons name="trash-outline" size={15} color="#71717A" />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Collapsible AI Indian Meal Plan */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
          <Pressable
            onPress={() => setPlanExpanded((prev) => !prev)}
            className="flex-row items-center justify-between">
            <View className="gap-0.5">
              <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                AI Indian Meal Plan
              </Text>
              <Text className="text-sm font-bold text-zinc-100">
                {activeDietPlan ? activeDietPlan.plan_json.plan_title : 'Generate Daily Plan'}
              </Text>
            </View>
            <Ionicons
              name={planExpanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color="#A1A1AA"
            />
          </Pressable>

          {planExpanded ? (
            <View className="gap-4 border-t border-zinc-800 pt-4">
              {/* Controls: Veg / Non-Veg + Budget-Friendly */}
              <View className="flex-row gap-2">
                {(['veg', 'non_veg'] as DietPref[]).map((pref) => (
                  <Pressable
                    key={pref}
                    onPress={() => setDietPref(pref)}
                    className={`flex-1 rounded-xl border py-2.5 items-center ${
                      dietPref === pref
                        ? 'border-zinc-100 bg-zinc-100'
                        : 'border-zinc-800 bg-zinc-950'
                    }`}>
                    <Text
                      className={`text-xs font-semibold ${
                        dietPref === pref ? 'text-zinc-950' : 'text-zinc-300'
                      }`}>
                      {pref === 'veg' ? 'Veg' : 'Non-Veg'}
                    </Text>
                  </Pressable>
                ))}

                <Pressable
                  onPress={() => setBudgetMode((prev) => !prev)}
                  className={`flex-1 rounded-xl border py-2.5 items-center ${
                    budgetMode
                      ? 'border-emerald-700 bg-emerald-950/60'
                      : 'border-zinc-800 bg-zinc-950'
                  }`}>
                  <Text
                    className={`text-xs font-semibold ${
                      budgetMode ? 'text-emerald-300' : 'text-zinc-300'
                    }`}>
                    Budget: {budgetMode ? 'ON' : 'OFF'}
                  </Text>
                </Pressable>
              </View>

              <Pressable
                onPress={handleGenerateDietPlan}
                disabled={generatingPlan}
                className="flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3 px-4 active:opacity-80 disabled:opacity-50">
                {generatingPlan ? (
                  <>
                    <ActivityIndicator size="small" color="#09090B" />
                    <Text className="text-xs font-semibold text-zinc-950">
                      Generating Indian Plan...
                    </Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="sparkles-outline" size={15} color="#09090B" />
                    <Text className="text-xs font-semibold text-zinc-950">
                      {activeDietPlan ? 'Regenerate Indian Meal Plan' : 'Generate Indian Meal Plan'}
                    </Text>
                  </>
                )}
              </Pressable>

              {activeDietPlan?.plan_json.meals.map((meal) => {
                const isSwapped = Boolean(swappedMeals[meal.meal_type]);
                const shown = isSwapped ? meal.swap_option : meal.primary;

                return (
                  <View
                    key={meal.meal_type}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 gap-2.5">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        {meal.meal_type}
                      </Text>
                      <View className="flex-row gap-2">
                        <Pressable
                          onPress={() =>
                            setSwappedMeals((prev) => ({
                              ...prev,
                              [meal.meal_type]: !prev[meal.meal_type],
                            }))
                          }
                          className="rounded-lg border border-zinc-700 px-2.5 py-1 active:opacity-70">
                          <Text className="text-[11px] font-semibold text-zinc-300">
                            {isSwapped ? 'Original' : 'Swap'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleLogPlannedMeal(meal.meal_type, shown)}
                          className="rounded-lg bg-zinc-100 px-2.5 py-1 active:opacity-75">
                          <Text className="text-[11px] font-semibold text-zinc-950">
                            + Log
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <Text className="text-sm font-bold text-zinc-50">
                      {shown.food_name}
                    </Text>
                    <Text className="text-xs text-zinc-400">{shown.quantity_desc}</Text>
                    <Text className="text-[11px] text-zinc-400">
                      {shown.calories} kcal · P {shown.protein_g}g · C {shown.carbs_g}g · F{' '}
                      {shown.fat_g}g · Fib {shown.fibre_g}g
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <FoodSearchModal
        visible={searchOpen}
        initialMealType="lunch"
        onSelectFood={(item, mult, meal) => void handleSelectDatabaseFood(item, mult, meal)}
        onClose={() => setSearchOpen(false)}
      />

      <BarcodeScannerModal
        visible={barcodeOpen}
        onScanCode={(code) => void handleScannedBarcode(code)}
        onClose={() => setBarcodeOpen(false)}
      />

      {/* Editable Review Modal for Photo AI Estimate / Barcode / Custom */}
      <Modal
        visible={draftEntry !== null}
        animationType="slide"
        onRequestClose={() => setDraftEntry(null)}>
        <SafeAreaView className="flex-1 bg-zinc-950">
          <ScrollView
            contentContainerClassName="px-6 py-6 gap-4"
            keyboardShouldPersistTaps="handled">
            <View className="flex-row items-center justify-between">
              <Text className="text-xl font-bold text-zinc-50">Review & Save Food</Text>
              <Pressable
                onPress={() => setDraftEntry(null)}
                className="rounded-xl border border-zinc-800 px-3 py-1.5">
                <Text className="text-xs font-semibold text-zinc-300">Cancel</Text>
              </Pressable>
            </View>

            {draftEntry?.banner ? (
              <View className="rounded-xl border border-amber-800/80 bg-amber-950/40 px-4 py-3">
                <Text className="text-xs font-semibold text-amber-300">
                  {draftEntry.banner}
                </Text>
              </View>
            ) : null}

            {draftEntry ? (
              <View className="gap-3.5">
                <View className="flex-row gap-1.5">
                  {MEAL_TYPE_OPTIONS.map((m) => (
                    <Pressable
                      key={m.value}
                      onPress={() =>
                        setDraftEntry((prev) =>
                          prev ? { ...prev, meal_type: m.value } : prev
                        )
                      }
                      className={`flex-1 rounded-lg border py-2 items-center ${
                        draftEntry.meal_type === m.value
                          ? 'border-zinc-100 bg-zinc-100'
                          : 'border-zinc-800 bg-zinc-900'
                      }`}>
                      <Text
                        className={`text-xs font-semibold ${
                          draftEntry.meal_type === m.value
                            ? 'text-zinc-950'
                            : 'text-zinc-300'
                        }`}>
                        {m.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <DraftInput
                  label="Food Name"
                  value={draftEntry.food_name}
                  onChangeText={(v) =>
                    setDraftEntry((prev) => (prev ? { ...prev, food_name: v } : prev))
                  }
                />
                <DraftInput
                  label="Serving / Quantity"
                  value={draftEntry.quantity_desc}
                  onChangeText={(v) =>
                    setDraftEntry((prev) => (prev ? { ...prev, quantity_desc: v } : prev))
                  }
                />

                <View className="flex-row gap-3">
                  <View className="flex-1">
                    <DraftInput
                      label="Calories (kcal)"
                      value={draftEntry.calories}
                      numeric
                      onChangeText={(v) =>
                        setDraftEntry((prev) => (prev ? { ...prev, calories: v } : prev))
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <DraftInput
                      label="Protein (g)"
                      value={draftEntry.protein_g}
                      numeric
                      onChangeText={(v) =>
                        setDraftEntry((prev) => (prev ? { ...prev, protein_g: v } : prev))
                      }
                    />
                  </View>
                </View>

                <View className="flex-row gap-3">
                  <View className="flex-1">
                    <DraftInput
                      label="Carbs (g)"
                      value={draftEntry.carbs_g}
                      numeric
                      onChangeText={(v) =>
                        setDraftEntry((prev) => (prev ? { ...prev, carbs_g: v } : prev))
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <DraftInput
                      label="Fat (g)"
                      value={draftEntry.fat_g}
                      numeric
                      onChangeText={(v) =>
                        setDraftEntry((prev) => (prev ? { ...prev, fat_g: v } : prev))
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <DraftInput
                      label="Fibre (g)"
                      value={draftEntry.fibre_g}
                      numeric
                      onChangeText={(v) =>
                        setDraftEntry((prev) => (prev ? { ...prev, fibre_g: v } : prev))
                      }
                    />
                  </View>
                </View>

                <Pressable
                  onPress={handleSaveDraftFood}
                  disabled={savingFood}
                  className="mt-2 rounded-xl bg-zinc-50 py-4 items-center active:opacity-80 disabled:opacity-50">
                  {savingFood ? (
                    <ActivityIndicator color="#09090B" />
                  ) : (
                    <Text className="text-sm font-bold text-zinc-950">
                      Save to Food Log
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

function MacroProgressBar({
  label,
  actual,
  target,
  unit,
}: {
  label: string;
  actual: number;
  target: number;
  unit: string;
}) {
  const pct = target > 0 ? Math.min(100, Math.round((actual / target) * 100)) : 0;
  return (
    <View className="gap-1">
      <View className="flex-row justify-between">
        <Text className="text-xs text-zinc-300">{label}</Text>
        <Text className="text-xs font-semibold text-zinc-200">
          {Math.round(actual)} / {Math.round(target)} {unit} ({pct}%)
        </Text>
      </View>
      <View className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
        <View
          className="h-full rounded-full bg-zinc-100"
          style={{ width: `${pct}%` }}
        />
      </View>
    </View>
  );
}

function DraftInput({
  label,
  value,
  onChangeText,
  numeric = false,
}: {
  label: string;
  value: string;
  onChangeText: (val: string) => void;
  numeric?: boolean;
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-3 text-sm text-zinc-50"
      />
    </View>
  );
}
