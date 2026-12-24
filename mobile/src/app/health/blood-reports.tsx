import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  type BloodNutritionRecommendation,
  type MarkerTrendSeries,
  analyzeBloodReport,
  fetchBloodTrends,
} from '@/lib/api';
import { buildNutritionRecommendations } from '@/lib/blood-foods';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import type {
  BloodMarker,
  BloodMarkerStatus,
  BloodReport,
  DietPref,
} from '@/types/database';

const BLOOD_BUCKET = 'blood-reports';

const STATUS_STYLE: Record<
  BloodMarkerStatus,
  { label: string; badgeClass: string; textClass: string }
> = {
  normal: {
    label: 'Normal',
    badgeClass: 'border-emerald-800 bg-emerald-950/60',
    textClass: 'text-emerald-300',
  },
  low: {
    label: 'Low',
    badgeClass: 'border-amber-800 bg-amber-950/60',
    textClass: 'text-amber-300',
  },
  borderline: {
    label: 'Borderline',
    badgeClass: 'border-amber-800 bg-amber-950/50',
    textClass: 'text-amber-200',
  },
  high: {
    label: 'High',
    badgeClass: 'border-red-800 bg-red-950/60',
    textClass: 'text-red-300',
  },
};

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export default function BloodReportsScreen() {
  const router = useRouter();
  const { user, session, profile } = useAuth();
  const dietPref: DietPref = profile?.diet_pref ?? 'non_veg';

  const [reports, setReports] = useState<BloodReport[]>([]);
  const [markers, setMarkers] = useState<BloodMarker[]>([]);
  const [trendSeries, setTrendSeries] = useState<MarkerTrendSeries[]>([]);
  const [freshRecommendations, setFreshRecommendations] = useState<
    BloodNutritionRecommendation[] | null
  >(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadReports = useCallback(
    async (isPullRefresh = false) => {
      if (!user) return;
      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const [reportsRes, markersRes, trendsRes] = await Promise.all([
          supabase
            .from('blood_reports')
            .select('*')
            .eq('user_id', user.id)
            .order('report_date', { ascending: false })
            .order('created_at', { ascending: false })
            .returns<BloodReport[]>(),
          supabase
            .from('blood_markers')
            .select('*')
            .eq('user_id', user.id)
            .order('recorded_at', { ascending: false })
            .returns<BloodMarker[]>(),
          fetchBloodTrends(session?.access_token ?? null).catch(() => null),
        ]);

        if (reportsRes.error) {
          setErrorMessage(reportsRes.error.message);
          return;
        }
        if (markersRes.error) {
          setErrorMessage(markersRes.error.message);
          return;
        }

        setReports(reportsRes.data ?? []);
        setMarkers(markersRes.data ?? []);
        if (trendsRes) {
          setTrendSeries(trendsRes.series);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load blood reports.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, session?.access_token]
  );

  useFocusEffect(
    useCallback(() => {
      void loadReports(false);
    }, [loadReports])
  );

  async function processAndSaveReport(params: {
    uri: string;
    fileName: string;
    mimeType: string;
    base64Override?: string;
  }) {
    if (!user) return;
    setUploading(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const analyzed = await analyzeBloodReport({
        uri: params.uri,
        fileName: params.fileName,
        mimeType: params.mimeType,
        dietPref,
      });

      const safeFileName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${user.id}/${Date.now()}_${safeFileName}`;

      let fileBuffer: ArrayBuffer;
      if (params.base64Override) {
        fileBuffer = base64ToArrayBuffer(params.base64Override);
      } else {
        const resp = await fetch(params.uri);
        fileBuffer = await resp.arrayBuffer();
      }

      if (fileBuffer.byteLength > 0) {
        const { error: uploadErr } = await supabase.storage
          .from(BLOOD_BUCKET)
          .upload(storagePath, fileBuffer, {
            contentType: params.mimeType,
            upsert: false,
          });
        if (uploadErr) {
          throw new Error(`Storage upload failed: ${uploadErr.message}`);
        }
      }

      const { data: savedReport, error: reportErr } = await supabase
        .from('blood_reports')
        .insert({
          user_id: user.id,
          report_date: analyzed.report_date,
          lab_name: analyzed.lab_name,
          storage_path: storagePath,
          summary_notes: analyzed.summary_notes,
          doctor_prep_questions: analyzed.doctor_prep_questions,
        })
        .select('*')
        .single<BloodReport>();

      if (reportErr || !savedReport) {
        throw new Error(reportErr?.message ?? 'Failed to save blood report.');
      }

      const recordedAtIso = `${analyzed.report_date}T12:00:00Z`;
      if (analyzed.markers.length > 0) {
        const markerRows = analyzed.markers.map((m) => ({
          report_id: savedReport.id,
          user_id: user.id,
          marker_key: m.marker_key,
          display_name: m.display_name,
          value: m.value,
          unit: m.unit,
          ref_min: m.ref_min,
          ref_max: m.ref_max,
          status: m.status,
          recorded_at: recordedAtIso,
        }));

        const { error: markerErr } = await supabase
          .from('blood_markers')
          .insert(markerRows);
        if (markerErr) {
          throw new Error(markerErr.message);
        }
      }

      setFreshRecommendations(analyzed.nutrition_recommendations ?? null);
      setStatusMessage(
        `Analyzed ${analyzed.markers.length} marker(s) from ${analyzed.lab_name ?? 'lab report'}.`
      );
      await loadReports(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to analyze blood report.'
      );
    } finally {
      setUploading(false);
    }
  }

  async function handlePickPdf() {
    setErrorMessage(null);
    const res = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      copyToCacheDirectory: true,
    });
    if (res.canceled || !res.assets?.[0]) return;
    const asset = res.assets[0];
    await processAndSaveReport({
      uri: asset.uri,
      fileName: asset.name || 'blood_report.pdf',
      mimeType: asset.mimeType || 'application/pdf',
    });
  }

  function handlePickImage() {
    const pickFromCamera = async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setErrorMessage('Camera permission is required.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ quality: 0.9 });
      if (!res.canceled && res.assets?.[0]?.uri) {
        const rendered = await ImageManipulator.manipulate(res.assets[0].uri, {
          maxWidth: 1400,
        }).renderAsync();
        const saved = await rendered.saveAsync({
          compress: 0.85,
          format: SaveFormat.JPEG,
          base64: true,
        });
        await processAndSaveReport({
          uri: saved.uri,
          fileName: 'blood_report.jpg',
          mimeType: 'image/jpeg',
          base64Override: saved.base64,
        });
      }
    };

    const pickFromGallery = async () => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setErrorMessage('Photo library permission is required.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.95,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        const rendered = await ImageManipulator.manipulate(res.assets[0].uri, {
          maxWidth: 1400,
        }).renderAsync();
        const saved = await rendered.saveAsync({
          compress: 0.85,
          format: SaveFormat.JPEG,
          base64: true,
        });
        await processAndSaveReport({
          uri: saved.uri,
          fileName: 'blood_report.jpg',
          mimeType: 'image/jpeg',
          base64Override: saved.base64,
        });
      }
    };

    if (Platform.OS === 'web') {
      void pickFromGallery();
      return;
    }

    Alert.alert('Upload Report Image', 'Select image source:', [
      { text: 'Camera', onPress: () => void pickFromCamera() },
      { text: 'Gallery', onPress: () => void pickFromGallery() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const latestReport = reports[0] ?? null;
  const latestMarkers = useMemo(() => {
    if (!latestReport) return [];
    const rank = (status: BloodMarkerStatus) =>
      status === 'high' || status === 'low' ? 0 : status === 'borderline' ? 1 : 2;
    return markers
      .filter((m) => m.report_id === latestReport.id)
      .sort((a, b) => rank(a.status) - rank(b.status));
  }, [latestReport, markers]);

  const recommendations = useMemo(() => {
    if (freshRecommendations && freshRecommendations.length > 0 && latestMarkers.length > 0) {
      return freshRecommendations;
    }
    return buildNutritionRecommendations(latestMarkers, dietPref);
  }, [freshRecommendations, latestMarkers, dietPref]);

  async function handleShareDoctorPrep() {
    if (!latestReport) return;
    const lines = [
      `BODYLOG AI — Lab Summary (${latestReport.report_date}${latestReport.lab_name ? ` · ${latestReport.lab_name}` : ''})`,
      '',
      'Markers:',
      ...latestMarkers.map(
        (m) =>
          `- ${m.display_name}: ${m.value} ${m.unit} [${m.status.toUpperCase()}]${
            m.ref_min !== null && m.ref_max !== null
              ? ` (Ref: ${m.ref_min}-${m.ref_max})`
              : ''
          }`
      ),
      '',
      'Questions for Clinic Visit:',
      ...(latestReport.doctor_prep_questions ?? []).map((q, i) => `${i + 1}. ${q}`),
      '',
      'Note: Informational summary only — not a medical diagnosis.',
    ];
    await Share.share({ message: lines.join('\n') });
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 border-b border-zinc-900 flex-row items-center justify-between">
        <Pressable
          onPress={() => router.back()}
          className="flex-row items-center gap-1.5 rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
          <Ionicons name="chevron-back" size={16} color="#D4D4D8" />
          <Text className="text-xs font-semibold text-zinc-300">Back</Text>
        </Pressable>

        <Text className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
          BLOOD REPORTS
        </Text>

        <View className="w-16" />
      </View>

      <ScrollView
        contentContainerClassName="px-6 py-5 pb-16 gap-5"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadReports(true)}
            tintColor="#FAFAFA"
          />
        }>
        {/* Permanent Non-Diagnostic Disclaimer */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 flex-row items-start gap-3">
          <Ionicons name="shield-checkmark-outline" size={18} color="#A1A1AA" />
          <Text className="flex-1 text-xs leading-5 text-zinc-400">
            Informational lab summary & nutrition reference only—not a medical diagnosis or treatment plan. Always review lab results with a qualified doctor.
          </Text>
        </View>

        {/* Upload Report Card */}
        <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
          <View className="gap-1">
            <Text className="text-base font-bold text-zinc-50">
              Upload Lab Report
            </Text>
            <Text className="text-xs text-zinc-400">
              Extracts printed values & lab reference ranges only. Never invents missing markers.
            </Text>
          </View>

          {uploading ? (
            <View className="rounded-xl border border-zinc-800 bg-zinc-950 py-4 px-4 flex-row items-center justify-center gap-2.5">
              <ActivityIndicator color="#FAFAFA" />
              <Text className="text-xs font-semibold text-zinc-200">
                Extracting printed markers & classifying...
              </Text>
            </View>
          ) : (
            <View className="flex-row gap-3">
              <Pressable
                onPress={() => void handlePickPdf()}
                className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3.5 px-3 active:opacity-80">
                <Ionicons name="document-text-outline" size={16} color="#09090B" />
                <Text className="text-xs font-bold text-zinc-950">Pick PDF</Text>
              </Pressable>
              <Pressable
                onPress={handlePickImage}
                className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 py-3.5 px-3 active:opacity-80">
                <Ionicons name="camera-outline" size={16} color="#FAFAFA" />
                <Text className="text-xs font-semibold text-zinc-100">
                  Scan / Image
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {errorMessage ? (
          <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
            <Text className="text-xs text-red-200">{errorMessage}</Text>
          </View>
        ) : null}

        {statusMessage ? (
          <View className="rounded-xl border border-emerald-800/80 bg-emerald-950/50 px-4 py-3">
            <Text className="text-xs text-emerald-300">{statusMessage}</Text>
          </View>
        ) : null}

        {loading && reports.length === 0 ? (
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 items-center">
            <ActivityIndicator color="#FAFAFA" />
          </View>
        ) : latestReport ? (
          <View className="gap-5">
            {/* Latest Report Summary & Markers */}
            <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-4">
              <View className="flex-row items-start justify-between gap-2">
                <View className="gap-0.5 flex-1">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Latest Lab Panel · {latestReport.report_date}
                  </Text>
                  <Text className="text-base font-bold text-zinc-50">
                    {latestReport.lab_name ?? 'Uploaded Blood Report'}
                  </Text>
                </View>
                <Text className="text-xs text-zinc-500">
                  {reports.length} {reports.length === 1 ? 'report' : 'reports'}
                </Text>
              </View>

              <Text className="text-xs leading-5 text-zinc-300">
                {latestReport.summary_notes}
              </Text>

              <View className="gap-2.5">
                {latestMarkers.map((m) => {
                  const st = STATUS_STYLE[m.status];
                  return (
                    <View
                      key={m.id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 flex-row items-center justify-between gap-3">
                      <View className="flex-1 gap-0.5">
                        <Text className="text-sm font-bold text-zinc-100">
                          {m.display_name}
                        </Text>
                        <Text className="text-xs text-zinc-400">
                          Ref:{' '}
                          {m.ref_min !== null && m.ref_max !== null
                            ? `${m.ref_min}–${m.ref_max} ${m.unit}`
                            : m.ref_max !== null
                              ? `< ${m.ref_max} ${m.unit}`
                              : m.ref_min !== null
                                ? `> ${m.ref_min} ${m.unit}`
                                : 'General / Lab ref'}
                        </Text>
                      </View>

                      <View className="items-end gap-1">
                        <Text className="text-sm font-bold text-zinc-50">
                          {Number(m.value)} {m.unit}
                        </Text>
                        <View className={`rounded-full border px-2.5 py-0.5 ${st.badgeClass}`}>
                          <Text className={`text-[10px] font-semibold ${st.textClass}`}>
                            {st.label}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Suggested Indian Nutrition */}
            <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-4">
              <View className="flex-row items-start justify-between gap-3">
                <View className="flex-1 gap-0.5">
                  <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    SUGGESTED INDIAN NUTRITION
                  </Text>
                  <Text className="text-[11px] text-zinc-500">
                    Supportive nutrition — not medical treatment
                  </Text>
                </View>
                <View className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-1">
                  <Text className="text-[10px] font-semibold text-zinc-300">
                    {dietPref === 'veg' ? 'Veg' : 'Non-Veg'}
                  </Text>
                </View>
              </View>

              <View className="gap-3.5">
                {recommendations.map((rec, idx) => {
                  const categoryLabel =
                    rec.category === 'targeted_nutrient'
                      ? 'Targeted Nutrient'
                      : rec.category === 'supportive_recovery'
                        ? 'Supportive Recovery'
                        : 'Maintenance';
                  const categoryColor =
                    rec.category === 'targeted_nutrient'
                      ? 'text-amber-300'
                      : rec.category === 'supportive_recovery'
                        ? 'text-sky-300'
                        : 'text-emerald-300';

                  return (
                    <View
                      key={`${rec.title}-${idx}`}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 gap-3">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className={`text-sm font-bold flex-1 ${categoryColor}`}>
                          {rec.title}
                        </Text>
                        <Text className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          {categoryLabel}
                        </Text>
                      </View>

                      <View className="flex-row flex-wrap gap-1.5">
                        {rec.triggered_by.map((trig) => (
                          <View
                            key={trig}
                            className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5">
                            <Text className="text-[10px] font-semibold text-zinc-300">
                              {trig}
                            </Text>
                          </View>
                        ))}
                      </View>

                      <Text className="text-xs leading-5 text-zinc-300">
                        {rec.why_it_matters}
                      </Text>

                      <View className="flex-row flex-wrap gap-1.5">
                        {rec.indian_foods.map((food) => (
                          <View
                            key={food}
                            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1">
                            <Text className="text-[11px] font-medium text-zinc-100">
                              {food}
                            </Text>
                          </View>
                        ))}
                      </View>

                      {rec.avoid_or_watch.length > 0 ? (
                        <View className="border-t border-zinc-900 pt-2.5 gap-1">
                          {rec.avoid_or_watch.map((habit, hIdx) => (
                            <Text key={hIdx} className="text-[11px] leading-4 text-zinc-400">
                              • {habit}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>

              <Pressable
                onPress={() => router.push('/(tabs)/diet')}
                className="flex-row items-center justify-center gap-2 rounded-xl bg-zinc-50 py-3 px-4 active:opacity-80">
                <Text className="text-xs font-bold text-zinc-950">
                  Apply to Diet Plan →
                </Text>
              </Pressable>
            </View>

            {/* Doctor Prep Summary */}
            <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Doctor Visit Prep Questions
                </Text>
                <Pressable
                  onPress={() => void handleShareDoctorPrep()}
                  className="flex-row items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1.5 active:opacity-75">
                  <Ionicons name="share-outline" size={13} color="#FAFAFA" />
                  <Text className="text-[11px] font-semibold text-zinc-200">
                    Share
                  </Text>
                </Pressable>
              </View>

              {(latestReport.doctor_prep_questions ?? []).map((q, idx) => (
                <Text key={idx} className="text-xs leading-5 text-zinc-200">
                  {idx + 1}. {q}
                </Text>
              ))}
            </View>

            {/* Historical Trends */}
            {trendSeries.length > 0 ? (
              <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-3">
                <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                  Biomarker Trends Across Reports
                </Text>
                {trendSeries.map((s) => (
                  <View
                    key={s.marker_key}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 gap-1.5">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-sm font-bold text-zinc-100">
                        {s.display_name}
                      </Text>
                      <Text className="text-xs font-semibold text-zinc-200">
                        {s.latest_value} {s.unit}
                        {s.delta_from_previous !== null
                          ? ` (${s.delta_from_previous > 0 ? '+' : ''}${s.delta_from_previous})`
                          : ''}
                      </Text>
                    </View>
                    <Text className="text-[11px] text-zinc-500">
                      {s.points
                        .map((pt) => `${pt.recorded_at.slice(0, 10)}: ${pt.value}`)
                        .join('  →  ')}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : (
          <View className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 gap-1">
            <Text className="text-sm font-bold text-zinc-100">
              No blood reports uploaded yet
            </Text>
            <Text className="text-xs text-zinc-400">
              Upload a PDF or clear photo of your blood panel above to track markers over time and see nutrient-focused Indian food options.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
