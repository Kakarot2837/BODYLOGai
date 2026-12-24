-- BODYLOG AI - Phase 4 Schema Migration (Blood Reports & Biomarkers)
-- Run this script in the Supabase SQL Editor.

-- ============================================================================
-- 1. BLOOD REPORTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.blood_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    report_date date NOT NULL DEFAULT CURRENT_DATE,
    lab_name text,
    storage_path text NOT NULL,
    summary_notes text NOT NULL DEFAULT '',
    doctor_prep_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blood_reports_user_date
    ON public.blood_reports (user_id, report_date DESC, created_at DESC);

ALTER TABLE public.blood_reports ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.blood_reports TO authenticated;

DROP POLICY IF EXISTS "Users can view own blood reports" ON public.blood_reports;
CREATE POLICY "Users can view own blood reports"
    ON public.blood_reports FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own blood reports" ON public.blood_reports;
CREATE POLICY "Users can insert own blood reports"
    ON public.blood_reports FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own blood reports" ON public.blood_reports;
CREATE POLICY "Users can update own blood reports"
    ON public.blood_reports FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own blood reports" ON public.blood_reports;
CREATE POLICY "Users can delete own blood reports"
    ON public.blood_reports FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 2. BLOOD MARKERS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.blood_markers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id uuid NOT NULL REFERENCES public.blood_reports(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    marker_key text NOT NULL CHECK (
        marker_key IN (
            'hemoglobin',
            'vitamin_d',
            'vitamin_b12',
            'iron',
            'ferritin',
            'fasting_glucose',
            'hba1c',
            'total_cholesterol',
            'ldl',
            'hdl',
            'triglycerides',
            'tsh'
        )
    ),
    display_name text NOT NULL,
    value numeric(10,3) NOT NULL,
    unit text NOT NULL,
    ref_min numeric(10,3),
    ref_max numeric(10,3),
    status text NOT NULL CHECK (
        status IN ('low', 'normal', 'high', 'borderline')
    ),
    recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blood_markers_user_key_recorded
    ON public.blood_markers (user_id, marker_key, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_blood_markers_report
    ON public.blood_markers (report_id);

ALTER TABLE public.blood_markers ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.blood_markers TO authenticated;

DROP POLICY IF EXISTS "Users can view own blood markers" ON public.blood_markers;
CREATE POLICY "Users can view own blood markers"
    ON public.blood_markers FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own blood markers" ON public.blood_markers;
CREATE POLICY "Users can insert own blood markers"
    ON public.blood_markers FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own blood markers" ON public.blood_markers;
CREATE POLICY "Users can update own blood markers"
    ON public.blood_markers FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own blood markers" ON public.blood_markers;
CREATE POLICY "Users can delete own blood markers"
    ON public.blood_markers FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ============================================================================
-- 3. PRIVATE STORAGE BUCKET: blood-reports
-- Objects must be stored under `<auth.uid()>/<filename>`
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('blood-reports', 'blood-reports', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Users can view own blood report files" ON storage.objects;
CREATE POLICY "Users can view own blood report files"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'blood-reports'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can upload own blood report files" ON storage.objects;
CREATE POLICY "Users can upload own blood report files"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'blood-reports'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can update own blood report files" ON storage.objects;
CREATE POLICY "Users can update own blood report files"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'blood-reports'
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'blood-reports'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Users can delete own blood report files" ON storage.objects;
CREATE POLICY "Users can delete own blood report files"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'blood-reports'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
