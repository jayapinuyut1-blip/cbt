import { describe, expect, it } from "vitest";
import {
  buildBlueprintInputsFromExam,
  distributeEvenBlueprint,
  isMissingBlueprintColumnError,
  normalizeExamBlueprint,
  parseBlueprintInputs,
  totalBlueprintCount,
  validateExamBlueprint,
} from "./exam-blueprint";
import type { QuestionGroupSummary } from "./question-groups";
import type { Exam } from "@/types/cbt";

const SUMMARIES: QuestionGroupSummary[] = [
  { key: "Bab 1", label: "Bab 1", count: 8, byType: { pg: 8, isian: 0, jodoh: 0, essay: 0 } },
  { key: "Bab 2", label: "Bab 2", count: 5, byType: { pg: 5, isian: 0, jodoh: 0, essay: 0 } },
  { key: "Umum", label: "Umum", count: 12, byType: { pg: 10, isian: 2, jodoh: 0, essay: 0 } },
];

describe("exam-blueprint", () => {
  it("menormalkan dan menggabungkan duplikat folder serta membuang nilai <= 0", () => {
    const normalized = normalizeExamBlueprint([
      { kelompok: "  Bab 1 ", jumlah: 3 },
      { kelompok: "Bab 1", jumlah: 2 },
      { kelompok: "", jumlah: 4 },
      { kelompok: "Bab 2", jumlah: 0 },
      { kelompok: "Bab 3", jumlah: -5 },
    ]);
    expect(normalized).toEqual([
      { kelompok: "Bab 1", jumlah: 5 },
      { kelompok: "Umum", jumlah: 4 },
    ]);
    expect(totalBlueprintCount(normalized)).toBe(9);
  });

  it("memvalidasi ketersediaan soal per folder", () => {
    const valid = validateExamBlueprint(
      [
        { kelompok: "Bab 1", jumlah: 5 },
        { kelompok: "Bab 2", jumlah: 5 },
      ],
      SUMMARIES
    );
    expect(valid.ok).toBe(true);
    expect(valid.total).toBe(10);
    expect(valid.errors).toHaveLength(0);

    const overflow = validateExamBlueprint(
      [{ kelompok: "Bab 2", jumlah: 7 }],
      SUMMARIES
    );
    expect(overflow.ok).toBe(false);
    expect(overflow.errors[0]).toContain("tersedia 5 soal");
  });

  it("membagi kuota merata tanpa melebihi kapasitas folder", () => {
    const dist = distributeEvenBlueprint(SUMMARIES, 18);
    expect(Number(dist["Bab 1"])).toBeLessThanOrEqual(8);
    expect(Number(dist["Bab 2"])).toBeLessThanOrEqual(5);
    expect(Number(dist["Umum"])).toBeLessThanOrEqual(12);
    const parsed = parseBlueprintInputs(dist, SUMMARIES);
    expect(totalBlueprintCount(parsed)).toBe(18);
  });

  it("membaca blueprint dari objek exam dan mendeteksi error kolom hilang", () => {
    const mockExam = {
      blueprint_kelompok: [
        { kelompok: "Bab 1", jumlah: 4 },
        { kelompok: "", jumlah: 6 },
      ],
    } as Exam;
    expect(buildBlueprintInputsFromExam(mockExam)).toEqual({
      "Bab 1": "4",
      Umum: "6",
    });
    expect(
      isMissingBlueprintColumnError({
        code: "PGRST204",
        message: "Could not find the 'blueprint_kelompok' column of 'exams'",
      })
    ).toBe(true);
    expect(
      isMissingBlueprintColumnError({
        code: "42703",
        message: 'column "other_col" does not exist',
      })
    ).toBe(false);
  });
});
