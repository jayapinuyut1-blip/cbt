-- ============================================================================
-- PATCH GROUPING BANK SOAL GURU (FOLDER / KELOMPOK SOAL)
-- Jalankan skrip ini di Supabase Dashboard -> SQL Editor -> New Query
-- Fitur:
-- 1. Menambahkan kolom opsional questions.kelompok (misal: "Kelas X - Bab 1", "PAS Ganjil 2026")
-- 2. Menambahkan indeks (subject_id, kelompok) agar filter kelompok tetap cepat
-- ============================================================================

alter table public.questions
  add column if not exists kelompok text default null;

create index if not exists idx_questions_subject_kelompok
  on public.questions(subject_id, kelompok);
