-- ============================================================
-- MIGRATION 083 — Support Supabase MCP Cursus, Le Proto & Indexation
-- ============================================================
-- À exécuter dans l'éditeur SQL de Supabase (après 082).
-- 100% idempotent (IF NOT EXISTS / CREATE OR REPLACE).
-- Garantit la présence des colonnes & index utilisés par :
--   - list_classes, list_subjects, get_org_info
--   - get_lesson, search_published_lessons, get_formation_curriculum
-- ============================================================

-- 1. Colonnes attendues sur classrooms (gratuit/payant, durée, rythme, marketing)
ALTER TABLE public.classrooms
    ADD COLUMN IF NOT EXISTS tuition_fee NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS frais_scolarite NUMERIC(10,2) DEFAULT 0,
    ADD COLUMN IF NOT EXISTS duree_mois INTEGER DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS training_duration TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS rhythm TEXT DEFAULT 'Cours du Jour (Plein temps)',
    ADD COLUMN IF NOT EXISTS description TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS poster_url TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS schedule_config JSONB DEFAULT '{}'::jsonb;

-- 2. Colonnes attendues sur subjects
ALTER TABLE public.subjects
    ADD COLUMN IF NOT EXISTS description TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'fr';

-- 3. Colonnes attendues sur lessons
ALTER TABLE public.lessons
    ADD COLUMN IF NOT EXISTS organization_id UUID DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'fr',
    ADD COLUMN IF NOT EXISTS content_original TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS estimated_minutes INT DEFAULT 15,
    ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'published';

-- 4. Index de performance pour les outils MCP Le Proto (chargement rapide & recherche)
CREATE INDEX IF NOT EXISTS idx_chapters_subject_pos
    ON public.chapters(subject_id, position);

CREATE INDEX IF NOT EXISTS idx_lessons_chapter_pos
    ON public.lessons(chapter_id, position);

CREATE INDEX IF NOT EXISTS idx_lessons_org_status
    ON public.lessons(organization_id, status);

CREATE INDEX IF NOT EXISTS idx_exercises_lesson_id
    ON public.exercises(lesson_id);

CREATE INDEX IF NOT EXISTS idx_subjects_org_classroom
    ON public.subjects(organization_id, classroom_id);

SELECT 'Migration 083 OK — Colonnes & index MCP IziTeach / Le Proto prêts' AS status;
