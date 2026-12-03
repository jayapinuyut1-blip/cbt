import type { Exam, ExamGroupBlueprintItem } from "@/types/cbt";
import {
  displayQuestionGroup,
  type QuestionGroupSummary,
} from "@/lib/question-groups";

/**
 * Menormalkan daftar blueprint kisi-kisi acak per folder:
 * membuang entri <= 0, menormalkan label kelompok ("Umum" bila kosong),
 * dan menggabungkan duplikat nama folder yang sama.
 */
export function normalizeExamBlueprint(
  entries: ReadonlyArray<ExamGroupBlueprintItem>
): ExamGroupBlueprintItem[] {
  const merged = new Map<string, number>();
  for (const item of entries) {
    const qty = Math.floor(Number(item.jumlah) || 0);
    if (qty <= 0) continue;
    const label = displayQuestionGroup(item.kelompok);
    merged.set(label, (merged.get(label) || 0) + qty);
  }
  return Array.from(merged.entries()).map(([kelompok, jumlah]) => ({
    kelompok,
    jumlah,
  }));
}

export function totalBlueprintCount(
  entries: ReadonlyArray<ExamGroupBlueprintItem>
): number {
  return entries.reduce((sum, item) => sum + Math.max(0, Math.floor(item.jumlah || 0)), 0);
}

/**
 * Memvalidasi kuota blueprint terhadap ketersediaan soal di masing-masing folder bank soal.
 */
export function validateExamBlueprint(
  entries: ReadonlyArray<ExamGroupBlueprintItem>,
  summaries: ReadonlyArray<QuestionGroupSummary>
): { ok: boolean; total: number; errors: string[] } {
  const normalized = normalizeExamBlueprint(entries);
  const total = totalBlueprintCount(normalized);
  const errors: string[] = [];

  if (normalized.length === 0 || total <= 0) {
    errors.push("Isi minimal 1 kuota soal pada salah satu folder.");
    return { ok: false, total: 0, errors };
  }

  const availableMap = new Map(summaries.map((s) => [s.label, s.count]));
  for (const item of normalized) {
    const avail = availableMap.get(item.kelompok) ?? 0;
    if (avail === 0) {
      errors.push(`Folder "${item.kelompok}" tidak memiliki soal di mapel ini.`);
    } else if (item.jumlah > avail) {
      errors.push(
        `Folder "${item.kelompok}" diminta ${item.jumlah} soal, tetapi hanya tersedia ${avail} soal.`
      );
    }
  }

  return {
    ok: errors.length === 0,
    total,
    errors,
  };
}

export function buildBlueprintInputsFromExam(
  exam: Exam | null
): Record<string, string> {
  const map: Record<string, string> = {};
  if (!exam?.blueprint_kelompok || !Array.isArray(exam.blueprint_kelompok)) {
    return map;
  }
  for (const item of exam.blueprint_kelompok) {
    const label = displayQuestionGroup(item.kelompok);
    const qty = Math.max(0, Math.floor(Number(item.jumlah) || 0));
    if (qty > 0) {
      map[label] = String(qty);
    }
  }
  return map;
}

export function parseBlueprintInputs(
  inputs: Readonly<Record<string, string>>,
  summaries: ReadonlyArray<QuestionGroupSummary>
): ExamGroupBlueprintItem[] {
  const raw: ExamGroupBlueprintItem[] = [];
  for (const summary of summaries) {
    const qty = Math.floor(Number(inputs[summary.label]) || 0);
    if (qty > 0) {
      raw.push({ kelompok: summary.label, jumlah: qty });
    }
  }
  return normalizeExamBlueprint(raw);
}

/**
 * Membagi target total soal secara proporsional/merata ke folder yang tersedia
 * tanpa pernah melebihi kapasitas soal masing-masing folder.
 */
export function distributeEvenBlueprint(
  summaries: ReadonlyArray<QuestionGroupSummary>,
  targetTotal: number
): Record<string, string> {
  const result: Record<string, string> = {};
  const available = summaries.filter((s) => s.count > 0);
  if (available.length === 0) return result;

  const maxPossible = available.reduce((sum, s) => sum + s.count, 0);
  let remaining = Math.min(Math.max(1, Math.floor(targetTotal)), maxPossible);
  const alloc = new Map<string, number>(available.map((s) => [s.label, 0]));

  // Round-robin merata sampai target terpenuhi
  while (remaining > 0) {
    let progressed = false;
    for (const s of available) {
      if (remaining <= 0) break;
      const cur = alloc.get(s.label) || 0;
      if (cur < s.count) {
        alloc.set(s.label, cur + 1);
        remaining -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  for (const [label, qty] of alloc.entries()) {
    if (qty > 0) result[label] = String(qty);
  }
  return result;
}

export function isMissingBlueprintColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = (error.message || "").toLowerCase();
  if (error.code === "42703" || error.code === "PGRST204") {
    return msg.includes("blueprint_kelompok");
  }
  return msg.includes("column") && msg.includes("blueprint_kelompok");
}
