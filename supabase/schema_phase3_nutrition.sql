-- BODYLOG AI - Phase 3 Schema Migration (Nutrition, Food Logs & Water Logs)
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- 1. DIET PLANS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.diet_plans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    diet_pref text NOT NULL CHECK (diet_pref IN ('veg', 'non_veg')),
    budget_mode boolean NOT NULL DEFAULT false,
    target_calories integer NOT NULL CHECK (target_calories > 0),
    target_protein_g integer NOT NULL CHECK (target_protein_g >= 0),
    target_carbs_g integer NOT NULL CHECK (target_carbs_g >= 0),
    target_fat_g integer NOT NULL CHECK (target_fat_g >= 0),
    plan_json jsonb NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_diet_plans_user_active
    ON public.diet_plans (user_id, is_active, created_at DESC);

ALTER TABLE public.diet_plans ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.diet_plans TO authenticated;

DROP POLICY IF EXISTS "Users can view own diet plans" ON public.diet_plans;
CREATE POLICY "Users can view own diet plans"
    ON public.diet_plans FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own diet plans" ON public.diet_plans;
CREATE POLICY "Users can insert own diet plans"
    ON public.diet_plans FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own diet plans" ON public.diet_plans;
CREATE POLICY "Users can update own diet plans"
    ON public.diet_plans FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own diet plans" ON public.diet_plans;
CREATE POLICY "Users can delete own diet plans"
    ON public.diet_plans FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 2. FOOD LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.food_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    logged_date date NOT NULL DEFAULT CURRENT_DATE,
    meal_type text NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'snack', 'dinner')),
    food_name text NOT NULL,
    quantity_desc text NOT NULL,
    calories numeric(7,1) NOT NULL CHECK (calories >= 0),
    protein_g numeric(6,1) NOT NULL DEFAULT 0 CHECK (protein_g >= 0),
    carbs_g numeric(6,1) NOT NULL DEFAULT 0 CHECK (carbs_g >= 0),
    fat_g numeric(6,1) NOT NULL DEFAULT 0 CHECK (fat_g >= 0),
    fibre_g numeric(6,1) NOT NULL DEFAULT 0 CHECK (fibre_g >= 0),
    source text NOT NULL CHECK (source IN ('database', 'ai_photo', 'barcode', 'custom')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_food_logs_user_date
    ON public.food_logs (user_id, logged_date DESC, created_at DESC);

ALTER TABLE public.food_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.food_logs TO authenticated;

DROP POLICY IF EXISTS "Users can view own food logs" ON public.food_logs;
CREATE POLICY "Users can view own food logs"
    ON public.food_logs FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own food logs" ON public.food_logs;
CREATE POLICY "Users can insert own food logs"
    ON public.food_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own food logs" ON public.food_logs;
CREATE POLICY "Users can update own food logs"
    ON public.food_logs FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own food logs" ON public.food_logs;
CREATE POLICY "Users can delete own food logs"
    ON public.food_logs FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 3. WATER LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.water_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    logged_date date NOT NULL DEFAULT CURRENT_DATE,
    amount_ml integer NOT NULL CHECK (amount_ml > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_water_logs_user_date
    ON public.water_logs (user_id, logged_date DESC);

ALTER TABLE public.water_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.water_logs TO authenticated;

DROP POLICY IF EXISTS "Users can view own water logs" ON public.water_logs;
CREATE POLICY "Users can view own water logs"
    ON public.water_logs FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own water logs" ON public.water_logs;
CREATE POLICY "Users can insert own water logs"
    ON public.water_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own water logs" ON public.water_logs;
CREATE POLICY "Users can update own water logs"
    ON public.water_logs FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own water logs" ON public.water_logs;
CREATE POLICY "Users can delete own water logs"
    ON public.water_logs FOR DELETE TO authenticated USING (auth.uid() = user_id);

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
