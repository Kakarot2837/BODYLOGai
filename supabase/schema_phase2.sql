-- BODYLOG AI - Phase 2 Schema Migration
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- WEEKLY REALITY REPORTS
-- Stores deterministic metrics (Slice 6) and optional AI vision analysis (Slice 7)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.weekly_reality_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    week_number integer NOT NULL CHECK (week_number >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),

    -- Deterministic Weight Projection & Variance
    actual_weight_kg numeric(6,2) NOT NULL CHECK (actual_weight_kg > 0),
    expected_weight_kg numeric(6,2) NOT NULL CHECK (expected_weight_kg > 0),
    weight_delta_kg numeric(6,2) NOT NULL,
    variance_kg numeric(6,2) NOT NULL,

    -- Deterministic Behavior-Only Consistency Score
    reality_score integer NOT NULL CHECK (reality_score >= 0 AND reality_score <= 100),
    data_reliability text NOT NULL CHECK (data_reliability IN ('low', 'medium', 'high')),

    -- Deterministic Weight Fluctuation Explainer
    fluctuation_flag text NOT NULL,
    fluctuation_explanation text NOT NULL,

    -- AI Vision & Coaching Fields (populated in Slice 7)
    bf_min_pct numeric(4,1) CHECK (bf_min_pct IS NULL OR (bf_min_pct >= 2 AND bf_min_pct <= 70)),
    bf_max_pct numeric(4,1) CHECK (bf_max_pct IS NULL OR (bf_max_pct >= 2 AND bf_max_pct <= 70)),
    bf_confidence text CHECK (bf_confidence IS NULL OR bf_confidence IN ('low', 'medium', 'high')),
    photo_consistency_status text CHECK (
        photo_consistency_status IS NULL
        OR photo_consistency_status IN ('consistent', 'warning', 'baseline')
    ),
    photo_consistency_notes text,
    honest_feedback text,
    action_items jsonb,

    CONSTRAINT uq_weekly_reality_reports_user_week UNIQUE (user_id, week_number)
);

CREATE INDEX IF NOT EXISTS idx_weekly_reality_reports_user_week
    ON public.weekly_reality_reports (user_id, week_number DESC);

ALTER TABLE public.weekly_reality_reports ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.weekly_reality_reports TO authenticated;

DROP POLICY IF EXISTS "Users can view own weekly reality reports" ON public.weekly_reality_reports;
CREATE POLICY "Users can view own weekly reality reports"
    ON public.weekly_reality_reports FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own weekly reality reports" ON public.weekly_reality_reports;
CREATE POLICY "Users can insert own weekly reality reports"
    ON public.weekly_reality_reports FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own weekly reality reports" ON public.weekly_reality_reports;
CREATE POLICY "Users can update own weekly reality reports"
    ON public.weekly_reality_reports FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own weekly reality reports" ON public.weekly_reality_reports;
CREATE POLICY "Users can delete own weekly reality reports"
    ON public.weekly_reality_reports FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);
