import { describe, expect, it } from "vitest";
import {
  ALL_GROUPS_VALUE,
  DEFAULT_QUESTION_GROUP,
  buildQuestionUsageMap,
  displayQuestionGroup,
  extractQuestionGroupSummaries,
  filterAndGroupQuestions,
  isMissingKelompokColumnError,
  normalizeQuestionGroup,
  pickRandomQuestionIds,
} from "./question-groups";
import type { Question, QuestionType } from "@/types/cbt";

function makeQ(
  id: number,
  tipe: QuestionType,
  teks: string,
  kelompok?: string | null,
  guruId: string | null = "g1"
): Question {
  return {
    id,
    subject_id: 1,
    guru_id: guruId,
    kelompok: kelompok ?? null,
    tipe,
    teks,
    gambar: null,
    bobot: 1,
    created_at: "2026-12-03T00:00:00Z",
  };
}

describe("question-groups helpers", () => {
  it("menormalkan dan menampilkan nama kelompok soal dengan benar", () => {
    expect(normalizeQuestionGroup("  Kelas X  -  Bab 1  ")).toBe(
      "Kelas X - Bab 1"
    );
    expect(normalizeQuestionGroup("   ")).toBeNull();
    expect(normalizeQuestionGroup("Umum")).toBeNull();
    expect(normalizeQuestionGroup("umum")).toBeNull();
    expect(displayQuestionGroup(null)).toBe(DEFAULT_QUESTION_GROUP);
    expect(displayQuestionGroup("PAS Ganjil")).toBe("PAS Ganjil");
  });

  it("merangkum kelompok soal alfabetis dengan Umum di urutan terakhir", () => {
    const questions = [
      makeQ(1, "pg", "Soal 1", null),
      makeQ(2, "pg", "Soal 2", "Bab 2 K3LH"),
      makeQ(3, "essay", "Soal 3", "Bab 1 Pengantar"),
      makeQ(4, "pg", "Soal 4", "Bab 2 K3LH"),
    ];
    const summaries = extractQuestionGroupSummaries(questions);
    expect(summaries.map((s) => s.label)).toEqual([
      "Bab 1 Pengantar",
      "Bab 2 K3LH",
      "Umum",
    ]);
    expect(summaries[1].count).toBe(2);
    expect(summaries[1].byType.pg).toBe(2);
    expect(summaries[0].byType.essay).toBe(1);
  });

  it("menyaring berdasarkan kelompok, tipe, pencarian, kepemilikan guru, dan terpilih", () => {
    const questions = [
      makeQ(1, "pg", "Hukum Ohm pada rangkaian", "Bab 1 Listrik", "g1"),
      makeQ(2, "essay", "Jelaskan keselamatan kerja K3", "Bab 2 K3LH", "g1"),
      makeQ(3, "pg", "Resistor paralel", "Bab 1 Listrik", "g2"),
      makeQ(4, "pg", "Soal tanpa folder", null, "g1"),
    ];

    const onlyMineBab1 = filterAndGroupQuestions({
      questions,
      groupFilter: "Bab 1 Listrik",
      onlyMine: true,
      userId: "g1",
    });
    expect(onlyMineBab1.filtered.map((q) => q.id)).toEqual([1]);

    const searchK3 = filterAndGroupQuestions({
      questions,
      groupFilter: ALL_GROUPS_VALUE,
      searchQuery: "k3lh",
    });
    expect(searchK3.filtered.map((q) => q.id)).toEqual([2]);

    const onlySelected = filterAndGroupQuestions({
      questions,
      selectedIds: new Set([1, 4]),
      onlySelected: true,
    });
    expect(onlySelected.filtered.map((q) => q.id)).toEqual([1, 4]);
    expect(onlySelected.grouped.map((g) => g.groupLabel)).toEqual([
      "Bab 1 Listrik",
      "Umum",
    ]);
  });

  it("memilih N soal acak dari kandidat tanpa menduplikasi yang sudah terpilih", () => {
    const questions = [
      makeQ(10, "pg", "A", "Bab 1"),
      makeQ(11, "pg", "B", "Bab 1"),
      makeQ(12, "pg", "C", "Bab 1"),
      makeQ(13, "pg", "D", "Bab 1"),
    ];
    const picked = pickRandomQuestionIds({
      candidates: questions,
      count: 2,
      excludeIds: new Set([10, 12]),
      random: () => 0.5,
    });
    expect(picked).toHaveLength(2);
    expect(new Set(picked)).toEqual(new Set([11, 13]));
  });

  it("mendeteksi error kolom kelompok yang belum dimigrasi", () => {
    expect(
      isMissingKelompokColumnError({
        code: "42703",
        message: 'column questions.kelompok does not exist',
      })
    ).toBe(true);
    expect(
      isMissingKelompokColumnError({
        code: "23505",
        message: "duplicate key",
      })
    ).toBe(false);
  });

  it("menghitung pemakaian soal di ujian unik dan menyaring soal yang belum dipakai", () => {
    const usage = buildQuestionUsageMap(
      [
        { question_id: 1, exam_id: 10 },
        { question_id: 1, exam_id: 10 }, // duplikat di ujian sama
        { question_id: 1, exam_id: 11 },
        { question_id: 2, exam_id: 10 },
      ],
      11
    );
    expect(usage).toEqual({ 1: 1, 2: 1 });

    const questions = [
      makeQ(1, "pg", "Dipakai", "Bab 1"),
      makeQ(2, "pg", "Dipakai juga", "Bab 1"),
      makeQ(3, "pg", "Masih segar", "Bab 1"),
    ];
    const onlyUnused = filterAndGroupQuestions({
      questions,
      onlyUnused: true,
      usageCounts: usage,
    });
    expect(onlyUnused.filtered.map((q) => q.id)).toEqual([3]);
  });
});
