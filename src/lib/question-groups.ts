import type { Question, QuestionType } from "@/types/cbt";

export const DEFAULT_QUESTION_GROUP = "Umum";
export const ALL_GROUPS_VALUE = "__ALL__";

export interface QuestionGroupSummary {
  key: string;
  label: string;
  count: number;
  byType: Record<QuestionType, number>;
}

export interface GroupedQuestionBucket {
  groupLabel: string;
  questions: Question[];
}

/**
 * Membersihkan input nama kelompok/folder soal.
 * Mengembalikan null bila kosong atau "Umum" agar database tetap konsisten.
 */
export function normalizeQuestionGroup(raw?: string | null): string | null {
  const cleaned = (raw || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === DEFAULT_QUESTION_GROUP.toLowerCase()) {
    return null;
  }
  return cleaned;
}

/**
 * Mengembalikan nama kelompok untuk tampilan UI (fallback "Umum").
 */
export function displayQuestionGroup(raw?: string | null): string {
  return normalizeQuestionGroup(raw) ?? DEFAULT_QUESTION_GROUP;
}

/**
 * Menghitung ringkasan jumlah soal & rincian tipe untuk setiap kelompok.
 * Kelompok diurutkan alfabetis dengan "Umum" selalu di urutan paling bawah.
 */
export function extractQuestionGroupSummaries(
  questions: Question[]
): QuestionGroupSummary[] {
  const map = new Map<string, QuestionGroupSummary>();

  for (const q of questions) {
    const label = displayQuestionGroup(q.kelompok);
    let entry = map.get(label);
    if (!entry) {
      entry = {
        key: label,
        label,
        count: 0,
        byType: { pg: 0, isian: 0, jodoh: 0, essay: 0 },
      };
      map.set(label, entry);
    }
    entry.count += 1;
    entry.byType[q.tipe] = (entry.byType[q.tipe] || 0) + 1;
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.label === DEFAULT_QUESTION_GROUP) return 1;
    if (b.label === DEFAULT_QUESTION_GROUP) return -1;
    return a.label.localeCompare(b.label, "id");
  });
}

/**
 * Menyaring dan mengelompokkan daftar bank soal berdasarkan folder, tipe,
 * kata kunci, kepemilikan guru, maupun status terpilih.
 */
export function filterAndGroupQuestions(params: {
  questions: Question[];
  groupFilter?: string;
  typeFilter?: string;
  searchQuery?: string;
  onlyMine?: boolean;
  userId?: string | null;
  selectedIds?: ReadonlySet<number>;
  onlySelected?: boolean;
}): {
  filtered: Question[];
  grouped: GroupedQuestionBucket[];
} {
  const {
    questions,
    groupFilter = ALL_GROUPS_VALUE,
    typeFilter = "",
    searchQuery = "",
    onlyMine = false,
    userId = null,
    selectedIds,
    onlySelected = false,
  } = params;

  const qLower = searchQuery.trim().toLowerCase();

  const filtered = questions.filter((q) => {
    if (onlyMine && userId && q.guru_id !== userId) return false;
    if (onlySelected && selectedIds && !selectedIds.has(q.id)) return false;
    if (
      groupFilter &&
      groupFilter !== ALL_GROUPS_VALUE &&
      displayQuestionGroup(q.kelompok) !== groupFilter
    ) {
      return false;
    }
    if (typeFilter && q.tipe !== typeFilter) return false;
    if (qLower) {
      const textHit = q.teks.toLowerCase().includes(qLower);
      const groupHit = displayQuestionGroup(q.kelompok)
        .toLowerCase()
        .includes(qLower);
      if (!textHit && !groupHit) return false;
    }
    return true;
  });

  const bucketMap = new Map<string, Question[]>();
  for (const q of filtered) {
    const label = displayQuestionGroup(q.kelompok);
    const list = bucketMap.get(label);
    if (list) list.push(q);
    else bucketMap.set(label, [q]);
  }

  const grouped: GroupedQuestionBucket[] = Array.from(bucketMap.entries())
    .map(([groupLabel, list]) => ({ groupLabel, questions: list }))
    .sort((a, b) => {
      if (a.groupLabel === DEFAULT_QUESTION_GROUP) return 1;
      if (b.groupLabel === DEFAULT_QUESTION_GROUP) return -1;
      return a.groupLabel.localeCompare(b.groupLabel, "id");
    });

  return { filtered, grouped };
}

/**
 * Mengambil N id soal secara acak dari daftar kandidat (mengabaikan yang sudah terpilih).
 */
export function pickRandomQuestionIds(params: {
  candidates: Question[];
  count: number;
  excludeIds?: ReadonlySet<number>;
  random?: () => number;
}): number[] {
  const { candidates, count, excludeIds, random = Math.random } = params;
  const targetCount = Math.max(0, Math.floor(count));
  if (targetCount === 0) return [];

  const pool = candidates
    .map((q) => q.id)
    .filter((id) => !excludeIds?.has(id));

  // Fisher-Yates shuffle parsial
  for (let i = pool.length - 1; i > 0; i--) {
    const r = Math.min(0.999999, Math.max(0, random()));
    const j = Math.floor(r * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  return pool.slice(0, targetCount);
}

/**
 * Deteksi error Supabase saat kolom `kelompok` belum ditambahkan lewat migrasi SQL.
 */
export function isMissingKelompokColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") {
    return (error.message || "").toLowerCase().includes("kelompok");
  }
  return (error.message || "").toLowerCase().includes("column") &&
    (error.message || "").toLowerCase().includes("kelompok");
}
