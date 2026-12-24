-- BODYLOG AI - Phase 5 Schema Migration (Context-Aware AI Coach)
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- 1. COACH THREADS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coach_threads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL DEFAULT 'New Coaching Thread',
    last_interaction_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coach_threads_user_updated
    ON public.coach_threads (user_id, updated_at DESC);

ALTER TABLE public.coach_threads ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.coach_threads TO authenticated;

DROP POLICY IF EXISTS "Users can view own coach threads" ON public.coach_threads;
CREATE POLICY "Users can view own coach threads"
    ON public.coach_threads FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own coach threads" ON public.coach_threads;
CREATE POLICY "Users can insert own coach threads"
    ON public.coach_threads FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own coach threads" ON public.coach_threads;
CREATE POLICY "Users can update own coach threads"
    ON public.coach_threads FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own coach threads" ON public.coach_threads;
CREATE POLICY "Users can delete own coach threads"
    ON public.coach_threads FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 2. COACH MESSAGES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coach_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id uuid NOT NULL REFERENCES public.coach_threads(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    context_badges jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coach_messages_thread_created
    ON public.coach_messages (thread_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_coach_messages_user_created
    ON public.coach_messages (user_id, created_at DESC);

ALTER TABLE public.coach_messages ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.coach_messages TO authenticated;

DROP POLICY IF EXISTS "Users can view own coach messages" ON public.coach_messages;
CREATE POLICY "Users can view own coach messages"
    ON public.coach_messages FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own coach messages" ON public.coach_messages;
CREATE POLICY "Users can insert own coach messages"
    ON public.coach_messages FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own coach messages" ON public.coach_messages;
CREATE POLICY "Users can update own coach messages"
    ON public.coach_messages FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own coach messages" ON public.coach_messages;
CREATE POLICY "Users can delete own coach messages"
    ON public.coach_messages FOR DELETE TO authenticated USING (auth.uid() = user_id);

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
