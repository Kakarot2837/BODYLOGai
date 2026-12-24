-- BODYLOG AI - Phase 4 Schema Migration (Injuries & Recovery Tracking)
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- 1. USER INJURIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_injuries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    body_part text NOT NULL CHECK (
        body_part IN (
            'shoulder',
            'lower_back',
            'knee',
            'wrist',
            'elbow',
            'ankle',
            'neck',
            'hip'
        )
    ),
    injury_label text NOT NULL,
    pain_level integer NOT NULL CHECK (pain_level >= 1 AND pain_level <= 10),
    status text NOT NULL DEFAULT 'active' CHECK (
        status IN ('active', 'recovering', 'resolved')
    ),
    movement_limitations text NOT NULL DEFAULT '',
    started_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_injuries_user_status
    ON public.user_injuries (user_id, status, updated_at DESC);

ALTER TABLE public.user_injuries ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_injuries TO authenticated;

DROP POLICY IF EXISTS "Users can view own injuries" ON public.user_injuries;
CREATE POLICY "Users can view own injuries"
    ON public.user_injuries FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own injuries" ON public.user_injuries;
CREATE POLICY "Users can insert own injuries"
    ON public.user_injuries FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own injuries" ON public.user_injuries;
CREATE POLICY "Users can update own injuries"
    ON public.user_injuries FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own injuries" ON public.user_injuries;
CREATE POLICY "Users can delete own injuries"
    ON public.user_injuries FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 2. INJURY RECOVERY LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.injury_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    injury_id uuid NOT NULL REFERENCES public.user_injuries(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    pain_level integer NOT NULL CHECK (pain_level >= 1 AND pain_level <= 10),
    mobility_score integer NOT NULL CHECK (mobility_score >= 1 AND mobility_score <= 10),
    notes text NOT NULL DEFAULT '',
    logged_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_injury_logs_injury_logged
    ON public.injury_logs (injury_id, logged_at DESC);

ALTER TABLE public.injury_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.injury_logs TO authenticated;

DROP POLICY IF EXISTS "Users can view own injury logs" ON public.injury_logs;
CREATE POLICY "Users can view own injury logs"
    ON public.injury_logs FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own injury logs" ON public.injury_logs;
CREATE POLICY "Users can insert own injury logs"
    ON public.injury_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own injury logs" ON public.injury_logs;
CREATE POLICY "Users can update own injury logs"
    ON public.injury_logs FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own injury logs" ON public.injury_logs;
CREATE POLICY "Users can delete own injury logs"
    ON public.injury_logs FOR DELETE TO authenticated USING (auth.uid() = user_id);

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
