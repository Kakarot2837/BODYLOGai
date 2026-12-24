-- BODYLOG AI - Phase 1 Database Schema & Storage Policies
-- Run this script in the Supabase SQL Editor.

-- Enable pgcrypto for gen_random_uuid() if not already enabled
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. PROFILES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    age integer NOT NULL CHECK (age > 0 AND age < 130),
    gender text NOT NULL CHECK (gender IN ('male', 'female')),
    height_cm double precision NOT NULL CHECK (height_cm > 0),
    activity_level text NOT NULL CHECK (
        activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')
    ),
    fitness_goal text NOT NULL CHECK (
        fitness_goal IN ('lose_fat', 'maintain', 'lean_bulk')
    ),
    unit_system text NOT NULL DEFAULT 'metric' CHECK (
        unit_system IN ('metric', 'imperial')
    ),
    training_env text NOT NULL CHECK (
        training_env IN ('gym', 'home', 'calisthenics')
    ),
    diet_pref text NOT NULL CHECK (
        diet_pref IN ('veg', 'non_veg')
    ),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can delete own profile" ON public.profiles;
CREATE POLICY "Users can delete own profile"
    ON public.profiles FOR DELETE
    TO authenticated
    USING (auth.uid() = id);

-- ============================================================================
-- 2. BODY LOGS (always stored in standardized metric: kg / cm)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.body_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    logged_at timestamptz NOT NULL DEFAULT now(),
    weight_kg double precision NOT NULL CHECK (weight_kg > 0),
    waist_cm double precision CHECK (waist_cm IS NULL OR waist_cm > 0),
    chest_cm double precision CHECK (chest_cm IS NULL OR chest_cm > 0),
    arms_cm double precision CHECK (arms_cm IS NULL OR arms_cm > 0),
    shoulders_cm double precision CHECK (shoulders_cm IS NULL OR shoulders_cm > 0),
    thighs_cm double precision CHECK (thighs_cm IS NULL OR thighs_cm > 0),
    hips_cm double precision CHECK (hips_cm IS NULL OR hips_cm > 0)
);

CREATE INDEX IF NOT EXISTS idx_body_logs_user_logged_at
    ON public.body_logs (user_id, logged_at DESC);

ALTER TABLE public.body_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own body logs" ON public.body_logs;
CREATE POLICY "Users can view own body logs"
    ON public.body_logs FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own body logs" ON public.body_logs;
CREATE POLICY "Users can insert own body logs"
    ON public.body_logs FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own body logs" ON public.body_logs;
CREATE POLICY "Users can update own body logs"
    ON public.body_logs FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own body logs" ON public.body_logs;
CREATE POLICY "Users can delete own body logs"
    ON public.body_logs FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 3. WEEKLY PHOTOS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.weekly_photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    week_number integer NOT NULL CHECK (week_number >= 1),
    pose text NOT NULL CHECK (pose IN ('front', 'side', 'back')),
    storage_path text NOT NULL,
    taken_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_weekly_photos_user_week_pose UNIQUE (user_id, week_number, pose)
);

CREATE INDEX IF NOT EXISTS idx_weekly_photos_user_week_pose
    ON public.weekly_photos (user_id, week_number DESC, pose);

ALTER TABLE public.weekly_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own weekly photos" ON public.weekly_photos;
CREATE POLICY "Users can view own weekly photos"
    ON public.weekly_photos FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own weekly photos" ON public.weekly_photos;
CREATE POLICY "Users can insert own weekly photos"
    ON public.weekly_photos FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own weekly photos" ON public.weekly_photos;
CREATE POLICY "Users can update own weekly photos"
    ON public.weekly_photos FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own weekly photos" ON public.weekly_photos;
CREATE POLICY "Users can delete own weekly photos"
    ON public.weekly_photos FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 4. PRIVATE STORAGE BUCKET: progress-photos
-- Objects must be stored under `<auth.uid()>/<filename>`
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('progress-photos', 'progress-photos', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Users can view own progress photos" ON storage.objects;
CREATE POLICY "Users can view own progress photos"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'progress-photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can upload own progress photos" ON storage.objects;
CREATE POLICY "Users can upload own progress photos"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'progress-photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can update own progress photos" ON storage.objects;
CREATE POLICY "Users can update own progress photos"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'progress-photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'progress-photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can delete own progress photos" ON storage.objects;
CREATE POLICY "Users can delete own progress photos"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'progress-photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );
