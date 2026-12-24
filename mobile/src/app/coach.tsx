import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { type ComponentRef, useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  type CoachMessageDto,
  type CoachThreadDto,
  fetchCoachThreadMessages,
  fetchCoachThreads,
  sendCoachMessage,
} from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

const QUICK_PROMPTS = [
  'Audit my last 7 days',
  "Why isn't my weight moving?",
  'Fix my protein & Indian meals',
  'Adjust training for my injury',
];

export default function CoachScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  const [threads, setThreads] = useState<CoachThreadDto[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThreadTitle, setActiveThreadTitle] = useState<string>('New Coaching Chat');
  const [messages, setMessages] = useState<CoachMessageDto[]>([]);

  const [inputText, setInputText] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const accessToken = session?.access_token ?? null;

  const refreshThreads = useCallback(async () => {
    if (!accessToken) return;
    setLoadingThreads(true);
    try {
      const res = await fetchCoachThreads(accessToken);
      setThreads(res.threads ?? []);
    } catch {
      // Non-fatal if history list fails temporarily
    } finally {
      setLoadingThreads(false);
    }
  }, [accessToken]);

  useFocusEffect(
    useCallback(() => {
      void refreshThreads();
    }, [refreshThreads])
  );

  function handleNewChat() {
    setActiveThreadId(null);
    setActiveThreadTitle('New Coaching Chat');
    setMessages([]);
    setErrorMessage(null);
    setDrawerOpen(false);
  }

  async function handleSelectThread(thread: CoachThreadDto) {
    setDrawerOpen(false);
    setErrorMessage(null);
    setActiveThreadId(thread.id);
    setActiveThreadTitle(thread.title);
    setLoadingMessages(true);
    try {
      const res = await fetchCoachThreadMessages(thread.id, accessToken);
      setMessages(res.messages ?? []);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load thread messages.'
      );
    } finally {
      setLoadingMessages(false);
    }
  }

  async function handleSend(textOverride?: string) {
    const trimmed = (textOverride ?? inputText).trim();
    if (!trimmed || sending) return;

    setErrorMessage(null);
    if (!textOverride) {
      setInputText('');
    }

    const optimisticUserMsg: CoachMessageDto = {
      id: `local-user-${Date.now()}`,
      thread_id: activeThreadId ?? 'pending',
      role: 'user',
      content: trimmed,
      context_badges: null,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setSending(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);

    try {
      const res = await sendCoachMessage(
        {
          thread_id: activeThreadId,
          message: trimmed,
        },
        accessToken
      );

      setActiveThreadId(res.thread_id);
      setActiveThreadTitle(res.thread_title);

      const assistantMsg: CoachMessageDto = {
        id: res.message_id,
        thread_id: res.thread_id,
        role: 'assistant',
        content: res.reply,
        context_badges: res.context_badges,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      void refreshThreads();
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to get a coach response.'
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      {/* Header */}
      <View className="px-5 pt-3 pb-3 border-b border-zinc-900 flex-row items-center justify-between gap-2">
        <Pressable
          onPress={() => router.back()}
          className="flex-row items-center gap-1 rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
          <Ionicons name="chevron-back" size={16} color="#D4D4D8" />
          <Text className="text-xs font-semibold text-zinc-300">Back</Text>
        </Pressable>

        <View className="flex-1 items-center px-2">
          <Text className="text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-500">
            AI COACH
          </Text>
          <Text className="text-xs font-bold text-zinc-100" numberOfLines={1}>
            {activeThreadTitle}
          </Text>
        </View>

        <View className="flex-row items-center gap-1.5">
          <Pressable
            onPress={() => {
              void refreshThreads();
              setDrawerOpen(true);
            }}
            accessibilityLabel="Thread History"
            className="rounded-xl border border-zinc-800 bg-zinc-900 p-2 active:opacity-75">
            <Ionicons name="time-outline" size={16} color="#D4D4D8" />
          </Pressable>
          <Pressable
            onPress={handleNewChat}
            accessibilityLabel="New Chat"
            className="rounded-xl border border-zinc-800 bg-zinc-900 p-2 active:opacity-75">
            <Ionicons name="add-outline" size={16} color="#FAFAFA" />
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollRef}
          className="flex-1"
          contentContainerClassName="px-5 py-5 pb-8 gap-4"
          keyboardShouldPersistTaps="handled">
          {loadingMessages ? (
            <View className="py-12 items-center">
              <ActivityIndicator color="#FAFAFA" />
            </View>
          ) : messages.length === 0 ? (
            <View className="gap-5 pt-4">
              <View className="rounded-2xl border border-zinc-800 bg-[#121212] p-5 gap-2">
                <Text className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
                  Live Snapshot Grounded
                </Text>
                <Text className="text-base font-bold text-zinc-50">
                  Direct, Evidence-Based Coaching
                </Text>
                <Text className="text-xs leading-5 text-zinc-400">
                  Every reply reads your real logged weight, 7-day diet, completed workouts, injuries, Reality Score, and blood markers before answering. If something isn&apos;t logged, I&apos;ll say so plainly.
                </Text>
              </View>

              <View className="gap-2.5">
                <Text className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                  Quick-Ask Reality Prompts
                </Text>
                {QUICK_PROMPTS.map((prompt) => (
                  <Pressable
                    key={prompt}
                    onPress={() => void handleSend(prompt)}
                    disabled={sending}
                    className="rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 flex-row items-center justify-between active:opacity-80">
                    <Text className="text-sm font-medium text-zinc-100">
                      {prompt}
                    </Text>
                    <Ionicons name="arrow-forward" size={15} color="#71717A" />
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <View
                  key={msg.id}
                  className={`gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}>
                  <View
                    className={`max-w-[88%] rounded-2xl px-4 py-3 ${
                      isUser
                        ? 'bg-zinc-50'
                        : 'border border-zinc-800 bg-[#121212]'
                    }`}>
                    <Text
                      className={`text-sm leading-5 ${
                        isUser ? 'font-medium text-zinc-950' : 'text-zinc-100'
                      }`}>
                      {msg.content}
                    </Text>
                  </View>

                  {!isUser && msg.context_badges && msg.context_badges.length > 0 ? (
                    <View className="flex-row flex-wrap items-center gap-1.5 max-w-[92%] px-1">
                      <Text className="text-[10px] font-semibold text-zinc-500">
                        Data Checked:
                      </Text>
                      {msg.context_badges.map((badge) => (
                        <View
                          key={badge}
                          className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5">
                          <Text className="text-[10px] font-medium text-zinc-400">
                            {badge}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}

          {sending ? (
            <View className="items-start">
              <View className="rounded-2xl border border-zinc-800 bg-[#121212] px-4 py-3 flex-row items-center gap-2.5">
                <ActivityIndicator size="small" color="#34D399" />
                <Text className="text-xs text-zinc-400">
                  Auditing your live logs...
                </Text>
              </View>
            </View>
          ) : null}

          {errorMessage ? (
            <View className="rounded-xl border border-red-900/80 bg-red-950/60 px-4 py-3">
              <Text className="text-xs text-red-200">{errorMessage}</Text>
            </View>
          ) : null}
        </ScrollView>

        {/* Bottom Composer & Footer Disclaimer */}
        <View className="border-t border-zinc-900 bg-zinc-950 px-5 pt-3 pb-3 gap-2">
          <View className="flex-row items-end gap-2.5">
            <TextInput
              value={inputText}
              onChangeText={setInputText}
              placeholder="Ask about your progress, diet, lifts, or labs..."
              placeholderTextColor="#52525B"
              multiline
              maxLength={2000}
              editable={!sending}
              className="flex-1 max-h-28 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-50"
            />
            <Pressable
              onPress={() => void handleSend()}
              disabled={sending || !inputText.trim()}
              className="rounded-2xl bg-zinc-50 p-3.5 items-center justify-center active:opacity-80 disabled:opacity-40">
              <Ionicons name="send" size={16} color="#09090B" />
            </Pressable>
          </View>
          <Text className="text-center text-[10px] text-zinc-500">
            AI coaching is based on your logged data — not medical advice.
          </Text>
        </View>
      </KeyboardAvoidingView>

      {/* Thread History Modal */}
      <Modal
        visible={drawerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setDrawerOpen(false)}>
        <View className="flex-1 bg-black/75 justify-end">
          <View className="max-h-[75%] rounded-t-3xl border-t border-zinc-800 bg-zinc-950 p-5 gap-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-zinc-50">
                Coaching Threads
              </Text>
              <View className="flex-row items-center gap-2">
                <Pressable
                  onPress={handleNewChat}
                  className="rounded-lg bg-zinc-50 px-3 py-1.5">
                  <Text className="text-xs font-bold text-zinc-950">New Chat</Text>
                </Pressable>
                <Pressable
                  onPress={() => setDrawerOpen(false)}
                  className="rounded-lg border border-zinc-800 px-3 py-1.5">
                  <Text className="text-xs font-semibold text-zinc-300">Close</Text>
                </Pressable>
              </View>
            </View>

            <ScrollView contentContainerClassName="gap-2 pb-6">
              {loadingThreads ? (
                <ActivityIndicator color="#FAFAFA" className="py-6" />
              ) : threads.length === 0 ? (
                <Text className="text-xs text-zinc-400 py-4">
                  No past coaching threads yet. Ask a question to start one.
                </Text>
              ) : (
                threads.map((th) => {
                  const isCurrent = th.id === activeThreadId;
                  return (
                    <Pressable
                      key={th.id}
                      onPress={() => void handleSelectThread(th)}
                      className={`rounded-xl border p-3.5 gap-1 active:opacity-80 ${
                        isCurrent
                          ? 'border-zinc-50 bg-zinc-900'
                          : 'border-zinc-800 bg-[#121212]'
                      }`}>
                      <Text className="text-sm font-semibold text-zinc-100" numberOfLines={1}>
                        {th.title}
                      </Text>
                      <Text className="text-[11px] text-zinc-500">
                        Updated {new Date(th.updated_at).toLocaleDateString()}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
