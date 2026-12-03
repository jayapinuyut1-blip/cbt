"use client";

import { useMemo, useState } from "react";
import { questionTypeLabel } from "@/lib/format";
import {
  ALL_GROUPS_VALUE,
  extractQuestionGroupSummaries,
  filterAndGroupQuestions,
  pickRandomQuestionIds,
} from "@/lib/question-groups";
import type { Question, QuestionType } from "@/types/cbt";
import {
  AlertCircle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Folder,
  RefreshCw,
  Search,
  Shuffle,
  Tag,
  UserCheck,
} from "lucide-react";

const TYPE_CHIPS: Array<{ value: "" | QuestionType; label: string }> = [
  { value: "", label: "Semua" },
  { value: "pg", label: "PG" },
  { value: "isian", label: "Isian" },
  { value: "jodoh", label: "Jodoh" },
  { value: "essay", label: "Essay" },
];

interface ExamQuestionPickerProps {
  bankQuestions: Question[];
  selectedQuestionIds: number[];
  userId: string | null;
  usageCounts?: Readonly<Record<number, number>>;
  loadError?: string;
  onRetry?: () => void;
  onChangeSelected: (nextIds: number[]) => void;
}

/**
 * Pemilih soal terkelompok (folder accordion + pencarian + filter tipe + filter belum dipakai + ambil acak per kelompok)
 * agar guru mudah memilih butir ujian meski bank soal berjumlah ratusan.
 */
export default function ExamQuestionPicker({
  bankQuestions,
  selectedQuestionIds,
  userId,
  usageCounts,
  loadError = "",
  onRetry,
  onChangeSelected,
}: ExamQuestionPickerProps) {
  const [groupFilter, setGroupFilter] = useState<string>(ALL_GROUPS_VALUE);
  const [typeFilter, setTypeFilter] = useState<"" | QuestionType>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);
  const [randomPickCount, setRandomPickCount] = useState("10");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const selectedSet = useMemo(
    () => new Set(selectedQuestionIds),
    [selectedQuestionIds]
  );

  const hasMultipleTeachers = useMemo(() => {
    const ids = new Set(bankQuestions.map((q) => q.guru_id).filter(Boolean));
    return ids.size > 1;
  }, [bankQuestions]);

  const groupSummaries = useMemo(
    () => extractQuestionGroupSummaries(bankQuestions),
    [bankQuestions]
  );

  const selectedTypeCounts = useMemo(() => {
    const counts: Record<QuestionType, number> = {
      pg: 0,
      isian: 0,
      jodoh: 0,
      essay: 0,
    };
    for (const q of bankQuestions) {
      if (selectedSet.has(q.id)) {
        counts[q.tipe] += 1;
      }
    }
    return counts;
  }, [bankQuestions, selectedSet]);

  const hasUsedQuestions = useMemo(() => {
    if (!usageCounts) return false;
    return bankQuestions.some((q) => (usageCounts[q.id] ?? 0) > 0);
  }, [bankQuestions, usageCounts]);

  const { filtered, grouped } = useMemo(
    () =>
      filterAndGroupQuestions({
        questions: bankQuestions,
        groupFilter,
        typeFilter,
        searchQuery,
        onlyMine,
        userId,
        selectedIds: selectedSet,
        onlySelected,
        onlyUnused,
        usageCounts,
      }),
    [
      bankQuestions,
      groupFilter,
      typeFilter,
      searchQuery,
      onlyMine,
      userId,
      selectedSet,
      onlySelected,
      onlyUnused,
      usageCounts,
    ]
  );

  const isSingleOrSearching =
    grouped.length <= 1 ||
    searchQuery.trim().length > 0 ||
    groupFilter !== ALL_GROUPS_VALUE ||
    onlySelected;

  function isGroupExpanded(groupLabel: string): boolean {
    if (groupLabel in openGroups) return openGroups[groupLabel];
    return isSingleOrSearching;
  }

  function toggleGroupOpen(groupLabel: string) {
    setOpenGroups((prev) => ({
      ...prev,
      [groupLabel]: !isGroupExpanded(groupLabel),
    }));
  }

  function toggleSingle(qId: number) {
    if (selectedSet.has(qId)) {
      onChangeSelected(selectedQuestionIds.filter((id) => id !== qId));
    } else {
      onChangeSelected([...selectedQuestionIds, qId]);
    }
  }

  function toggleEntireBucket(bucketQuestions: Question[]) {
    const ids = bucketQuestions.map((q) => q.id);
    const allChosen = ids.every((id) => selectedSet.has(id));
    if (allChosen) {
      const removeSet = new Set(ids);
      onChangeSelected(selectedQuestionIds.filter((id) => !removeSet.has(id)));
    } else {
      const merged = new Set(selectedQuestionIds);
      ids.forEach((id) => merged.add(id));
      onChangeSelected(Array.from(merged));
    }
  }

  function handleRandomPickFromFiltered() {
    const n = Math.max(1, Number(randomPickCount) || 0);
    const picked = pickRandomQuestionIds({
      candidates: filtered,
      count: n,
      excludeIds: selectedSet,
    });
    if (picked.length === 0) return;
    onChangeSelected([...selectedQuestionIds, ...picked]);
  }

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((q) => selectedSet.has(q.id));

  const unselectedInFiltered = filtered.filter((q) => !selectedSet.has(q.id)).length;

  return (
    <div className="space-y-2.5">
      {/* Ringkasan Komposisi Soal Terpilih */}
      <div className="cbt-surface-subtle border rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold">
            Terpilih: {selectedQuestionIds.length} soal
          </span>
          {(["pg", "isian", "jodoh", "essay"] as QuestionType[])
            .filter((t) => selectedTypeCounts[t] > 0)
            .map((t) => (
              <span
                key={t}
                className="px-2 py-0.5 rounded-md cbt-surface border text-[11px] font-semibold"
              >
                {questionTypeLabel(t)}: {selectedTypeCounts[t]}
              </span>
            ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlySelected((v) => !v)}
            aria-pressed={onlySelected}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
            style={
              onlySelected
                ? {
                    backgroundColor: "var(--cbt-accent-soft)",
                    color: "var(--cbt-accent)",
                    borderColor: "var(--cbt-nav-active-ring)",
                  }
                : {
                    backgroundColor: "var(--cbt-surface)",
                    color: "var(--cbt-text)",
                    borderColor: "var(--cbt-border)",
                  }
            }
          >
            <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Hanya Terpilih ({selectedQuestionIds.length})</span>
          </button>
          {selectedQuestionIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeSelected([])}
              className="inline-flex items-center min-h-[44px] px-2 text-xs font-semibold text-rose-700 hover:underline cursor-pointer"
            >
              Kosongkan
            </button>
          )}
        </div>
      </div>

      {/* Bar Filter: Kelompok + Pencarian + Tipe + Soal Saya */}
      <div className="grid sm:grid-cols-2 gap-2">
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          aria-label="Filter kelompok soal"
          className="w-full min-h-[44px] px-3 py-2 rounded-xl border cbt-surface text-xs font-medium"
        >
          <option value={ALL_GROUPS_VALUE}>
            Semua Kelompok ({bankQuestions.length})
          </option>
          {groupSummaries.map((g) => (
            <option key={g.key} value={g.label}>
              {g.label} ({g.count})
            </option>
          ))}
        </select>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--cbt-muted)" }}
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari teks soal..."
            aria-label="Cari teks soal"
            className="w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl border cbt-surface text-xs"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {TYPE_CHIPS.map((chip) => {
            const active = typeFilter === chip.value;
            return (
              <button
                key={chip.value || "all"}
                type="button"
                onClick={() => setTypeFilter(chip.value)}
                aria-pressed={active}
                className="min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition"
                style={
                  active
                    ? {
                        backgroundColor: "var(--cbt-accent-soft)",
                        color: "var(--cbt-accent)",
                        borderColor: "var(--cbt-nav-active-ring)",
                      }
                    : {
                        backgroundColor: "var(--cbt-surface)",
                        color: "var(--cbt-muted)",
                        borderColor: "var(--cbt-border)",
                      }
                }
              >
                {chip.label}
              </button>
            );
          })}

          {userId && hasMultipleTeachers && (
            <button
              type="button"
              onClick={() => setOnlyMine((v) => !v)}
              aria-pressed={onlyMine}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
              style={
                onlyMine
                  ? {
                      backgroundColor: "var(--cbt-accent-soft)",
                      color: "var(--cbt-accent)",
                      borderColor: "var(--cbt-nav-active-ring)",
                    }
                  : {
                      backgroundColor: "var(--cbt-surface)",
                      color: "var(--cbt-muted)",
                      borderColor: "var(--cbt-border)",
                    }
              }
            >
              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Soal Saya</span>
            </button>
          )}

          {hasUsedQuestions && (
            <button
              type="button"
              onClick={() => setOnlyUnused((v) => !v)}
              aria-pressed={onlyUnused}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
              style={
                onlyUnused
                  ? {
                      backgroundColor: "var(--cbt-accent-soft)",
                      color: "var(--cbt-accent)",
                      borderColor: "var(--cbt-nav-active-ring)",
                    }
                  : {
                      backgroundColor: "var(--cbt-surface)",
                      color: "var(--cbt-muted)",
                      borderColor: "var(--cbt-border)",
                    }
              }
              title="Hanya tampilkan soal yang belum dipakai di paket ujian lain"
            >
              <Tag className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Belum Dipakai</span>
            </button>
          )}
        </div>

        {/* Pilih Acak Cepat dari Filter Aktif */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1.5">
            <input
              type="number"
              min={1}
              max={Math.max(1, unselectedInFiltered)}
              value={randomPickCount}
              onChange={(e) => setRandomPickCount(e.target.value)}
              aria-label="Jumlah soal acak untuk ditambahkan"
              className="w-16 min-h-[44px] px-2 py-2 rounded-xl border cbt-surface text-xs text-center"
            />
            <button
              type="button"
              onClick={handleRandomPickFromFiltered}
              disabled={unselectedInFiltered === 0}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer disabled:opacity-45 hover:opacity-90"
              title="Tambahkan sejumlah soal secara acak dari kelompok/filter yang tampil"
            >
              <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>+Ambil Acak</span>
            </button>
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => toggleEntireBucket(filtered)}
              className="inline-flex items-center min-h-[44px] px-2 text-xs font-semibold hover:underline cursor-pointer"
              style={{ color: "var(--cbt-accent)" }}
            >
              {allFilteredSelected
                ? `Batal (${filtered.length})`
                : `Pilih Semua (${filtered.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Daftar Accordion per Kelompok Soal */}
      <div className="max-h-72 overflow-y-auto border rounded-xl divide-y divide-slate-200/80 cbt-surface">
        {loadError ? (
          <div role="alert" className="p-6 text-center space-y-2.5">
            <AlertCircle
              className="w-6 h-6 text-rose-600 mx-auto"
              aria-hidden="true"
            />
            <p className="text-xs font-semibold text-rose-800">{loadError}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer hover:opacity-90"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Coba Lagi</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {grouped.map((bucket) => {
              const expanded = isGroupExpanded(bucket.groupLabel);
              const chosenInBucket = bucket.questions.filter((q) =>
                selectedSet.has(q.id)
              ).length;
              const allBucketChosen =
                bucket.questions.length > 0 &&
                chosenInBucket === bucket.questions.length;

              return (
                <div key={bucket.groupLabel}>
                  <div className="sticky top-0 z-10 cbt-surface-subtle px-2.5 py-1 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleGroupOpen(bucket.groupLabel)}
                      aria-expanded={expanded}
                      className="flex items-center gap-2 min-w-0 min-h-[44px] flex-1 text-left text-xs font-bold cursor-pointer"
                    >
                      {expanded ? (
                        <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                      )}
                      <Folder
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: "var(--cbt-accent)" }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{bucket.groupLabel}</span>
                      <span
                        className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md cbt-surface border shrink-0"
                        style={{ color: "var(--cbt-muted)" }}
                      >
                        {chosenInBucket}/{bucket.questions.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleEntireBucket(bucket.questions)}
                      className="inline-flex items-center min-h-[44px] text-xs font-semibold px-3 py-1.5 rounded-xl cbt-surface border hover:opacity-90 shrink-0 cursor-pointer"
                      style={{ color: "var(--cbt-accent)" }}
                    >
                      {allBucketChosen ? "Batal Folder" : "Pilih Folder"}
                    </button>
                  </div>

                  {expanded && (
                    <div className="divide-y divide-slate-100">
                      {bucket.questions.map((q, idx) => {
                        const usedCount = usageCounts?.[q.id] ?? 0;
                        return (
                          <label
                            key={q.id}
                            className="flex items-start gap-2.5 min-h-[44px] px-3 py-2.5 text-xs hover:bg-slate-50/90 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 w-4 h-4 rounded shrink-0"
                              checked={selectedSet.has(q.id)}
                              onChange={() => toggleSingle(q.id)}
                            />
                            <div className="min-w-0 flex-1">
                              <span
                                className="font-semibold mr-1.5"
                                style={{ color: "var(--cbt-accent)" }}
                              >
                                [{questionTypeLabel(q.tipe)}]
                              </span>
                              <span
                                className="text-[11px] mr-1.5"
                                style={{ color: "var(--cbt-muted)" }}
                              >
                                (Bobot {q.bobot})
                              </span>
                              {usedCount > 0 && (
                                <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                  Dipakai {usedCount} ujian
                                </span>
                              )}
                              <span className="line-clamp-2">
                                {idx + 1}. {q.teks}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {grouped.length === 0 && (
              <div
                className="p-6 text-center text-xs"
                style={{ color: "var(--cbt-muted)" }}
              >
                {bankQuestions.length === 0
                  ? "Belum ada soal di bank soal mapel ini."
                  : "Tidak ada soal yang cocok dengan filter pencarian."}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
