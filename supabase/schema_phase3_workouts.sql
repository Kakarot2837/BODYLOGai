-- BODYLOG AI - Phase 3 Schema Migration (Workouts, Sessions & Sets)
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- 1. WORKOUT PLANS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.workout_plans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL,
    environment text NOT NULL CHECK (
        environment IN ('gym', 'home', 'calisthenics', 'dumbbell', 'no_equipment')
    ),
    level text NOT NULL CHECK (
        level IN ('beginner', 'intermediate', 'advanced')
    ),
    days_per_week integer NOT NULL CHECK (days_per_week >= 1 AND days_per_week <= 7),
    plan_json jsonb NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workout_plans_user_active
    ON public.workout_plans (user_id, is_active, created_at DESC);

ALTER TABLE public.workout_plans ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_plans TO authenticated;

DROP POLICY IF EXISTS "Users can view own workout plans" ON public.workout_plans;
CREATE POLICY "Users can view own workout plans"
    ON public.workout_plans FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own workout plans" ON public.workout_plans;
CREATE POLICY "Users can insert own workout plans"
    ON public.workout_plans FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own workout plans" ON public.workout_plans;
CREATE POLICY "Users can update own workout plans"
    ON public.workout_plans FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own workout plans" ON public.workout_plans;
CREATE POLICY "Users can delete own workout plans"
    ON public.workout_plans FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 2. WORKOUT SESSIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.workout_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    plan_id uuid REFERENCES public.workout_plans(id) ON DELETE SET NULL,
    day_name text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    status text NOT NULL DEFAULT 'in_progress' CHECK (
        status IN ('in_progress', 'completed')
    ),
    total_volume_kg numeric(10,2) NOT NULL DEFAULT 0 CHECK (total_volume_kg >= 0)
);

CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_started
    ON public.workout_sessions (user_id, started_at DESC);

ALTER TABLE public.workout_sessions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_sessions TO authenticated;

DROP POLICY IF EXISTS "Users can view own workout sessions" ON public.workout_sessions;
CREATE POLICY "Users can view own workout sessions"
    ON public.workout_sessions FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own workout sessions" ON public.workout_sessions;
CREATE POLICY "Users can insert own workout sessions"
    ON public.workout_sessions FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own workout sessions" ON public.workout_sessions;
CREATE POLICY "Users can update own workout sessions"
    ON public.workout_sessions FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own workout sessions" ON public.workout_sessions;
CREATE POLICY "Users can delete own workout sessions"
    ON public.workout_sessions FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 3. WORKOUT SETS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.workout_sets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    exercise_name text NOT NULL,
    set_number integer NOT NULL CHECK (set_number >= 1),
    reps integer NOT NULL CHECK (reps >= 1),
    weight_kg numeric(7,2) NOT NULL CHECK (weight_kg >= 0),
    rpe numeric(3,1) CHECK (rpe IS NULL OR (rpe >= 1 AND rpe <= 10)),
    is_pr boolean NOT NULL DEFAULT false,
    logged_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workout_sets_session_set
    ON public.workout_sets (session_id, set_number ASC);

CREATE INDEX IF NOT EXISTS idx_workout_sets_user_exercise
    ON public.workout_sets (user_id, exercise_name, logged_at DESC);

ALTER TABLE public.workout_sets ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_sets TO authenticated;

DROP POLICY IF EXISTS "Users can view own workout sets" ON public.workout_sets;
CREATE POLICY "Users can view own workout sets"
    ON public.workout_sets FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own workout sets" ON public.workout_sets;
CREATE POLICY "Users can insert own workout sets"
    ON public.workout_sets FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own workout sets" ON public.workout_sets;
CREATE POLICY "Users can update own workout sets"
    ON public.workout_sets FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own workout sets" ON public.workout_sets;
CREATE POLICY "Users can delete own workout sets"
    ON public.workout_sets FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
