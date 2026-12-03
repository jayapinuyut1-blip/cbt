"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { createClient } from "@/lib/supabase/client";
import { questionTypeLabel } from "@/lib/format";
import { fetchAllowedSubjectsForCurrentUser } from "@/lib/teacher-subjects";
import {
  buildQuestionExportWorkbook,
  buildQuestionTemplateWorkbook,
  parseExcelQuestionRows,
} from "@/lib/question-excel";
import {
  ALL_GROUPS_VALUE,
  DEFAULT_QUESTION_GROUP,
  buildQuestionUsageMap,
  displayQuestionGroup,
  extractQuestionGroupSummaries,
  filterAndGroupQuestions,
  isMissingKelompokColumnError,
  normalizeQuestionGroup,
  type QuestionUsageRow,
} from "@/lib/question-groups";
import AiQuestionModal from "@/components/AiQuestionModal";
import MathText from "@/components/MathText";
import QuestionFormModal from "@/components/guru/QuestionFormModal";
import WordImportModal from "@/components/guru/WordImportModal";
import type { Question, QuestionType, Subject } from "@/types/cbt";
import {
  AlertCircle,
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  FileText,
  Folder,
  FolderEdit,
  FolderInput,
  Layers,
  List,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Upload,
  UserCheck,
} from "lucide-react";

const PAGE_SIZE = 20;

const TYPE_TABS: Array<{ value: "" | QuestionType; label: string }> = [
  { value: "", label: "Semua" },
  { value: "pg", label: "PG" },
  { value: "isian", label: "Isian" },
  { value: "jodoh", label: "Jodoh" },
  { value: "essay", label: "Essay" },
];

export default function GuruBankSoalPage() {
  const supabase = createClient();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [usageCounts, setUsageCounts] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [userId, setUserId] = useState<string | null>(null);

  // Filter, tampilan, dan paginasi
  const [groupFilter, setGroupFilter] = useState<string>(ALL_GROUPS_VALUE);
  const [typeFilter, setTypeFilter] = useState<"" | QuestionType>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [compactMode, setCompactMode] = useState(true);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [page, setPage] = useState(1);

  // Seleksi massal untuk Pindah Kelompok & Rename Folder
  const [checkedIds, setCheckedIds] = useState<Set<number>>(() => new Set());
  const [moveTargetGroup, setMoveTargetGroup] = useState("");
  const [movingGroup, setMovingGroup] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState(false);
  const [renameFolderInput, setRenameFolderInput] = useState("");
  const [savingFolderRename, setSavingFolderRename] = useState(false);
  const [noticeBanner, setNoticeBanner] = useState("");

  // Modal
  const [showModal, setShowModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [importing, setImporting] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [showWordModal, setShowWordModal] = useState(false);

  useEffect(() => {
    fetchAllowedSubjectsForCurrentUser(supabase).then(
      ({ userId: uid, subjects: list }) => {
        setUserId(uid);
        setSubjects(list);
        if (list[0]) setSelectedSubjectId(String(list[0].id));
      }
    );
  }, [supabase]);

  const loadQuestions = useCallback(async () => {
    if (!selectedSubjectId) {
      setQuestions([]);
      setUsageCounts({});
      setLoadError("");
      return;
    }
    setLoading(true);
    setLoadError("");
    try {
      const { data, error } = await supabase
        .from("questions")
        .select("*, question_options(*)")
        .eq("subject_id", Number(selectedSubjectId))
        .order("id", { ascending: false });

      if (error) {
        setLoadError(
          error.message || "Gagal memuat bank soal. Periksa koneksi lalu coba lagi."
        );
        setQuestions([]);
        setUsageCounts({});
        return;
      }

      const normalized = ((data || []) as Question[]).map((q) => ({
        ...q,
        question_options: [...(q.question_options || [])].sort(
          (a, b) => a.urutan - b.urutan
        ),
      }));
      setQuestions(normalized);

      // Muat status pemakaian soal di paket ujian (per 200 id agar aman)
      if (normalized.length > 0) {
        const allIds = normalized.map((q) => q.id);
        const usageRows: QuestionUsageRow[] = [];
        for (let i = 0; i < allIds.length; i += 200) {
          const chunk = allIds.slice(i, i + 200);
          const { data: eqRows } = await supabase
            .from("exam_questions")
            .select("question_id, exam_id")
            .in("question_id", chunk);
          if (eqRows) {
            usageRows.push(...(eqRows as QuestionUsageRow[]));
          }
        }
        setUsageCounts(buildQuestionUsageMap(usageRows));
      } else {
        setUsageCounts({});
      }
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat memuat bank soal."
      );
      setQuestions([]);
      setUsageCounts({});
    } finally {
      setLoading(false);
    }
  }, [supabase, selectedSubjectId]);

  useEffect(() => {
    loadQuestions();
    setGroupFilter(ALL_GROUPS_VALUE);
    setTypeFilter("");
    setSearchQuery("");
    setOnlyUnused(false);
    setRenamingFolder(false);
    setCheckedIds(new Set());
    setExpandedIds(new Set());
    setPage(1);
  }, [loadQuestions]);

  // Reset ke halaman 1 setiap kali filter berubah
  useEffect(() => {
    setPage(1);
  }, [groupFilter, typeFilter, searchQuery, onlyMine, onlyUnused]);

  useEffect(() => {
    setRenamingFolder(false);
  }, [groupFilter]);

  const baseMineFiltered = useMemo(() => {
    if (!onlyMine || !userId) return questions;
    return questions.filter((q) => q.guru_id === userId);
  }, [questions, onlyMine, userId]);

  const groupSummaries = useMemo(
    () => extractQuestionGroupSummaries(baseMineFiltered),
    [baseMineFiltered]
  );

  const existingGroupNames = useMemo(
    () =>
      groupSummaries
        .map((g) => g.label)
        .filter((label) => label !== DEFAULT_QUESTION_GROUP),
    [groupSummaries]
  );

  // Hitung rincian tipe pada kelompok yang sedang aktif (untuk angka di tab tipe)
  const typeCountsInActiveGroup = useMemo(() => {
    const counts: Record<"" | QuestionType, number> = {
      "": 0,
      pg: 0,
      isian: 0,
      jodoh: 0,
      essay: 0,
    };
    const inGroup = filterAndGroupQuestions({
      questions: baseMineFiltered,
      groupFilter,
      searchQuery,
      onlyUnused,
      usageCounts,
    }).filtered;
    counts[""] = inGroup.length;
    for (const q of inGroup) {
      counts[q.tipe] = (counts[q.tipe] || 0) + 1;
    }
    return counts;
  }, [baseMineFiltered, groupFilter, searchQuery, onlyUnused, usageCounts]);

  const { filtered: filteredQuestions } = useMemo(
    () =>
      filterAndGroupQuestions({
        questions,
        groupFilter,
        typeFilter,
        searchQuery,
        onlyMine,
        userId,
        onlyUnused,
        usageCounts,
      }),
    [
      questions,
      groupFilter,
      typeFilter,
      searchQuery,
      onlyMine,
      userId,
      onlyUnused,
      usageCounts,
    ]
  );

  const usedCountInBase = useMemo(
    () => baseMineFiltered.filter((q) => (usageCounts[q.id] ?? 0) > 0).length,
    [baseMineFiltered, usageCounts]
  );

  const unusedCountInBase = baseMineFiltered.length - usedCountInBase;

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStartIdx = (safePage - 1) * PAGE_SIZE;
  const paginatedQuestions = useMemo(
    () => filteredQuestions.slice(pageStartIdx, pageStartIdx + PAGE_SIZE),
    [filteredQuestions, pageStartIdx]
  );

  const hasMultipleTeachers = useMemo(() => {
    const ids = new Set(questions.map((q) => q.guru_id).filter(Boolean));
    return ids.size > 1;
  }, [questions]);

  const activeDefaultGroupForNew =
    groupFilter !== ALL_GROUPS_VALUE && groupFilter !== DEFAULT_QUESTION_GROUP
      ? groupFilter
      : "";

  const allOnPageChecked =
    paginatedQuestions.length > 0 &&
    paginatedQuestions.every((q) => checkedIds.has(q.id));

  function showNotice(msg: string) {
    setNoticeBanner(msg);
    window.setTimeout(() => {
      setNoticeBanner((prev) => (prev === msg ? "" : prev));
    }, 5500);
  }

  function openNewModal() {
    setEditingQuestion(null);
    setShowModal(true);
  }

  function openEditModal(q: Question) {
    setEditingQuestion(q);
    setShowModal(true);
  }

  function toggleExpand(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCheck(id: number) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCheckPage() {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageChecked) {
        paginatedQuestions.forEach((q) => next.delete(q.id));
      } else {
        paginatedQuestions.forEach((q) => next.add(q.id));
      }
      return next;
    });
  }

  async function handleBulkMoveGroup(e: React.FormEvent) {
    e.preventDefault();
    if (checkedIds.size === 0) return;
    const normalized = normalizeQuestionGroup(moveTargetGroup);
    const targetLabel = normalized ?? DEFAULT_QUESTION_GROUP;
    setMovingGroup(true);
    try {
      const ids = Array.from(checkedIds);
      const { error } = await supabase
        .from("questions")
        .update({ kelompok: normalized })
        .in("id", ids);

      if (error) {
        if (isMissingKelompokColumnError(error)) {
          showNotice(
            "Kolom kelompok belum aktif di database. Jalankan file supabase/patch_question_grouping.sql di Supabase SQL Editor terlebih dahulu."
          );
          return;
        }
        throw error;
      }

      setCheckedIds(new Set());
      setMoveTargetGroup("");
      await loadQuestions();
      showNotice(`${ids.length} soal dipindahkan ke kelompok "${targetLabel}".`);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : "Gagal memindahkan kelompok soal."
      );
    } finally {
      setMovingGroup(false);
    }
  }

  async function handleRenameActiveFolder(e: React.FormEvent) {
    e.preventDefault();
    if (groupFilter === ALL_GROUPS_VALUE) return;
    const normalized = normalizeQuestionGroup(renameFolderInput);
    const targetLabel = normalized ?? DEFAULT_QUESTION_GROUP;
    if (targetLabel === groupFilter) {
      setRenamingFolder(false);
      return;
    }

    const targetIds = questions
      .filter((q) => displayQuestionGroup(q.kelompok) === groupFilter)
      .map((q) => q.id);

    if (targetIds.length === 0) {
      setRenamingFolder(false);
      return;
    }

    const isMerging = existingGroupNames.includes(targetLabel) || targetLabel === DEFAULT_QUESTION_GROUP;
    if (
      isMerging &&
      !confirm(
        `Gabungkan ${targetIds.length} soal dari folder "${groupFilter}" ke folder "${targetLabel}"?`
      )
    ) {
      return;
    }

    setSavingFolderRename(true);
    try {
      for (let i = 0; i < targetIds.length; i += 200) {
        const chunk = targetIds.slice(i, i + 200);
        const { error } = await supabase
          .from("questions")
          .update({ kelompok: normalized })
          .in("id", chunk);
        if (error) {
          if (isMissingKelompokColumnError(error)) {
            showNotice(
              "Kolom kelompok belum aktif di database. Jalankan file supabase/patch_question_grouping.sql terlebih dahulu."
            );
            return;
          }
          throw error;
        }
      }

      setRenamingFolder(false);
      setRenameFolderInput("");
      await loadQuestions();
      setGroupFilter(targetLabel);
      showNotice(
        `Folder "${groupFilter}" berhasil diperbarui menjadi "${targetLabel}" (${targetIds.length} soal).`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal mengubah nama folder.");
    } finally {
      setSavingFolderRename(false);
    }
  }

  async function deleteQuestion(id: number) {
    if (!confirm("Hapus soal ini dari bank soal?")) return;
    const target = questions.find((q) => q.id === id);
    await supabase.from("questions").delete().eq("id", id);
    if (target?.gambar) {
      fetch("/api/upload-image", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target.gambar }),
      }).catch(() => {});
    }
    setCheckedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    loadQuestions();
  }

  function downloadTemplate() {
    const wb = buildQuestionTemplateWorkbook();
    XLSX.writeFile(wb, "template-bank-soal-cbt.xlsx");
  }

  function exportBankSoal() {
    const targetList =
      filteredQuestions.length > 0 ? filteredQuestions : questions;
    const wb = buildQuestionExportWorkbook(targetList);
    const subj = subjects.find((s) => String(s.id) === selectedSubjectId);
    XLSX.writeFile(
      wb,
      `bank-soal-${(subj?.nama || "mapel").replace(/[^a-zA-Z0-9_-]/g, "_")}.xlsx`
    );
  }

  async function handleExcelImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedSubjectId) return;
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const parsed = parseExcelQuestionRows(rows);
      const fallbackGroup = normalizeQuestionGroup(activeDefaultGroupForNew);

      let okCount = 0;
      let skippedKelompokCol = false;
      for (const item of parsed) {
        const itemGroup =
          normalizeQuestionGroup(item.kelompok) ?? fallbackGroup;
        const basePayload = {
          subject_id: Number(selectedSubjectId),
          guru_id: userId,
          tipe: item.tipe,
          teks: item.teks,
          bobot: item.bobot,
        };

        const insertPayload: Record<string, unknown> =
          !skippedKelompokCol && itemGroup
            ? { ...basePayload, kelompok: itemGroup }
            : basePayload;

        let insertRes = await supabase
          .from("questions")
          .insert(insertPayload)
          .select("id")
          .single();

        if (
          insertRes.error &&
          !skippedKelompokCol &&
          isMissingKelompokColumnError(insertRes.error)
        ) {
          skippedKelompokCol = true;
          insertRes = await supabase
            .from("questions")
            .insert(basePayload)
            .select("id")
            .single();
        }

        if (insertRes.error || !insertRes.data) continue;

        if (item.options.length > 0) {
          await supabase.from("question_options").insert(
            item.options.map((opt) => ({
              question_id: insertRes.data.id,
              ...opt,
            }))
          );
        }
        okCount++;
      }

      if (skippedKelompokCol) {
        showNotice(
          `Berhasil impor ${okCount} soal. Jalankan supabase/patch_question_grouping.sql agar nama kelompok tersimpan.`
        );
      } else {
        showNotice(`Berhasil mengimpor ${okCount} soal dari Excel.`);
      }
      loadQuestions();
    } catch {
      alert("Gagal membaca file Excel. Pastikan menggunakan template.");
    } finally {
      setImporting(false);
      e.target.value = "";
    }
  }

  function resetFilters() {
    setGroupFilter(ALL_GROUPS_VALUE);
    setTypeFilter("");
    setSearchQuery("");
    setOnlyMine(false);
    setOnlyUnused(false);
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Halaman */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold">Bank Soal</h1>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: "var(--cbt-muted)" }}>
            Kelompokkan soal per bab, tingkat, atau paket agar rapi dan cepat dipilih saat menyusun ujian.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAiModal(true)}
            disabled={!selectedSubjectId}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 cbt-surface border rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-45 cursor-pointer hover:opacity-90"
          >
            <BookOpenCheck
              className="w-4 h-4 shrink-0"
              style={{ color: "var(--cbt-accent)" }}
              aria-hidden="true"
            />
            <span>Buat dengan AI</span>
          </button>
          <button
            type="button"
            onClick={openNewModal}
            disabled={!selectedSubjectId}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 cbt-btn-primary disabled:opacity-45 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Tambah Soal</span>
          </button>
        </div>
      </div>

      {noticeBanner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs sm:text-sm font-medium text-emerald-900"
        >
          {noticeBanner}
        </div>
      )}

      {/* Bar Pemilihan Mapel, Pencarian, & Aksi Excel */}
      <div className="cbt-surface p-3 sm:p-4 rounded-2xl border flex flex-col lg:flex-row lg:items-center gap-2.5">
        <div className="flex flex-col sm:flex-row flex-1 gap-2 min-w-0">
          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
            aria-label="Pilih mata pelajaran"
            className="w-full sm:w-64 min-w-0 min-h-[44px] px-3 py-2 rounded-xl border cbt-surface text-sm font-medium"
          >
            <option value="">-- Pilih Mata Pelajaran --</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nama}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: "var(--cbt-muted)" }}
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari teks soal atau nama kelompok..."
              aria-label="Cari teks soal atau nama kelompok"
              className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border cbt-surface text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {userId && hasMultipleTeachers && (
            <button
              type="button"
              onClick={() => setOnlyMine((v) => !v)}
              aria-pressed={onlyMine}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition"
              style={
                onlyMine
                  ? {
                      backgroundColor: "var(--cbt-accent-soft)",
                      color: "var(--cbt-accent)",
                      borderColor: "var(--cbt-nav-active-ring)",
                    }
                  : {
                      backgroundColor: "var(--cbt-surface-subtle)",
                      color: "var(--cbt-text)",
                      borderColor: "var(--cbt-border)",
                    }
              }
            >
              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Soal Saya</span>
            </button>
          )}

          {usedCountInBase > 0 && (
            <button
              type="button"
              onClick={() => setOnlyUnused((v) => !v)}
              aria-pressed={onlyUnused}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition"
              style={
                onlyUnused
                  ? {
                      backgroundColor: "var(--cbt-accent-soft)",
                      color: "var(--cbt-accent)",
                      borderColor: "var(--cbt-nav-active-ring)",
                    }
                  : {
                      backgroundColor: "var(--cbt-surface-subtle)",
                      color: "var(--cbt-text)",
                      borderColor: "var(--cbt-border)",
                    }
              }
              title="Tampilkan hanya soal yang belum dipakai di paket ujian mana pun"
            >
              <Tag className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Belum Dipakai ({unusedCountInBase})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCompactMode((v) => !v)}
            aria-pressed={compactMode}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer hover:opacity-90"
            title="Ubah kepadatan daftar soal antara Ringkas dan Lengkap"
          >
            {compactMode ? (
              <List className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{compactMode ? "Ringkas" : "Lengkap"}</span>
          </button>

          <button
            type="button"
            onClick={downloadTemplate}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 cbt-surface-subtle border rounded-xl text-xs font-semibold cursor-pointer hover:opacity-90"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Template</span>
          </button>

          <label className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 cbt-surface-subtle border rounded-xl text-xs font-semibold cursor-pointer hover:opacity-90">
            <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{importing ? "Impor..." : "Impor Excel"}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleExcelImport}
              disabled={importing || !selectedSubjectId}
            />
          </label>

          <button
            type="button"
            onClick={() => setShowWordModal(true)}
            disabled={!selectedSubjectId}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 cbt-surface-subtle border disabled:opacity-45 rounded-xl text-xs font-semibold cursor-pointer hover:opacity-90"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Impor Word</span>
          </button>

          <button
            type="button"
            onClick={exportBankSoal}
            disabled={questions.length === 0}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 cbt-surface border disabled:opacity-45 rounded-xl text-xs font-semibold cursor-pointer hover:opacity-90"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Ekspor</span>
          </button>
        </div>
      </div>

      {/* Workspace 2 Kolom: Rail Kelompok/Folder + Daftar Soal Ringkas */}
      <div className="grid lg:grid-cols-[248px_minmax(0,1fr)] gap-4 items-start">
        {/* Rail Kelompok Soal */}
        <aside
          aria-label="Kelompok soal"
          className="cbt-surface rounded-2xl border p-3 space-y-2 lg:sticky lg:top-4"
        >
          <div className="flex items-center justify-between px-1">
            <span
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--cbt-muted)" }}
            >
              Kelompok Soal
            </span>
            <span className="text-[11px] font-semibold" style={{ color: "var(--cbt-muted)" }}>
              {groupSummaries.length} folder
            </span>
          </div>

          <div className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            <button
              type="button"
              onClick={() => setGroupFilter(ALL_GROUPS_VALUE)}
              aria-pressed={groupFilter === ALL_GROUPS_VALUE}
              className="inline-flex lg:flex items-center justify-between gap-2 shrink-0 lg:w-full min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold text-left transition cursor-pointer"
              style={
                groupFilter === ALL_GROUPS_VALUE
                  ? {
                      backgroundColor: "var(--cbt-accent-soft)",
                      color: "var(--cbt-accent)",
                      borderColor: "var(--cbt-nav-active-ring)",
                    }
                  : {
                      backgroundColor: "transparent",
                      color: "var(--cbt-text)",
                      borderColor: "transparent",
                    }
              }
            >
              <span className="inline-flex items-center gap-2 truncate">
                <Folder className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Semua Kelompok</span>
              </span>
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/70 text-slate-700 shrink-0">
                {baseMineFiltered.length}
              </span>
            </button>

            {groupSummaries.map((g) => {
              const active = groupFilter === g.label;
              return (
                <button
                  key={g.key}
                  type="button"
                  onClick={() => setGroupFilter(g.label)}
                  aria-pressed={active}
                  className="inline-flex lg:flex items-center justify-between gap-2 shrink-0 lg:w-full min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium text-left transition cursor-pointer hover:bg-slate-100/70"
                  style={
                    active
                      ? {
                          backgroundColor: "var(--cbt-accent-soft)",
                          color: "var(--cbt-accent)",
                          borderColor: "var(--cbt-nav-active-ring)",
                          fontWeight: 700,
                        }
                      : {
                          backgroundColor: "transparent",
                          color: "var(--cbt-text)",
                          borderColor: "transparent",
                        }
                  }
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Folder className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="truncate max-w-[155px]">{g.label}</span>
                  </span>
                  <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 shrink-0">
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Area Utama Daftar Soal */}
        <div className="space-y-3 min-w-0">
          {/* Bar Folder Aktif: Ubah Nama / Gabung Folder 1 Klik */}
          {groupFilter !== ALL_GROUPS_VALUE && (
            <div className="cbt-surface rounded-2xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {!renamingFolder ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder
                      className="w-4 h-4 shrink-0"
                      style={{ color: "var(--cbt-accent)" }}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-bold truncate">
                      {groupFilter}
                    </span>
                    <span
                      className="text-xs shrink-0"
                      style={{ color: "var(--cbt-muted)" }}
                    >
                      ({typeCountsInActiveGroup[""]} soal)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameFolderInput(
                        groupFilter === DEFAULT_QUESTION_GROUP ? "" : groupFilter
                      );
                      setRenamingFolder(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer hover:opacity-90 shrink-0"
                  >
                    <FolderEdit className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {groupFilter === DEFAULT_QUESTION_GROUP
                        ? "Pindahkan Semua ke Folder..."
                        : "Ubah Nama / Gabung Folder"}
                    </span>
                  </button>
                </>
              ) : (
                <form
                  onSubmit={handleRenameActiveFolder}
                  className="flex flex-1 flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    list="bank-group-suggestions"
                    value={renameFolderInput}
                    onChange={(e) => setRenameFolderInput(e.target.value)}
                    placeholder="Nama folder baru (ketik folder lama untuk gabung)"
                    aria-label="Nama folder baru"
                    className="flex-1 min-w-[200px] min-h-[44px] px-3 py-2 rounded-xl border cbt-surface text-xs"
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={savingFolderRename}
                    className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-xl cbt-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingFolderRename ? "Menyimpan..." : "Simpan Nama"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingFolder(false)}
                    className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Strip Tab Tipe Soal + Pilih Halaman */}
          <div className="cbt-surface rounded-2xl border p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {TYPE_TABS.map((tab) => {
                const active = typeFilter === tab.value;
                return (
                  <button
                    key={tab.value || "all"}
                    type="button"
                    onClick={() => setTypeFilter(tab.value)}
                    aria-pressed={active}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--cbt-accent-soft)",
                            color: "var(--cbt-accent)",
                            borderColor: "var(--cbt-nav-active-ring)",
                          }
                        : {
                            backgroundColor: "transparent",
                            color: "var(--cbt-muted)",
                            borderColor: "transparent",
                          }
                    }
                  >
                    <span>{tab.label}</span>
                    <span className="text-[11px] opacity-80">
                      ({typeCountsInActiveGroup[tab.value]})
                    </span>
                  </button>
                );
              })}
            </div>

            {paginatedQuestions.length > 0 && (
              <label className="inline-flex items-center gap-2 min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allOnPageChecked}
                  onChange={toggleCheckPage}
                  className="w-4 h-4 rounded"
                />
                <span>Pilih halaman ini</span>
              </label>
            )}
          </div>

          {/* Bar Pindah Kelompok Massal */}
          {checkedIds.size > 0 && (
            <form
              onSubmit={handleBulkMoveGroup}
              className="rounded-2xl border p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
              style={{
                backgroundColor: "var(--cbt-accent-soft)",
                borderColor: "var(--cbt-nav-active-ring)",
              }}
            >
              <div
                className="inline-flex items-center gap-2 text-xs font-bold shrink-0"
                style={{ color: "var(--cbt-accent)" }}
              >
                <FolderInput className="w-4 h-4" aria-hidden="true" />
                <span>{checkedIds.size} soal dipilih</span>
              </div>

              <div className="flex flex-1 flex-wrap items-center gap-2">
                <input
                  type="text"
                  list="bank-group-suggestions"
                  value={moveTargetGroup}
                  onChange={(e) => setMoveTargetGroup(e.target.value)}
                  placeholder="Ketik/pilih kelompok tujuan (kosong = Umum)"
                  aria-label="Nama kelompok tujuan"
                  className="flex-1 min-w-[200px] min-h-[44px] px-3 py-1.5 rounded-xl border cbt-surface text-xs"
                />

                <button
                  type="submit"
                  disabled={movingGroup}
                  className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-1.5 rounded-xl cbt-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {movingGroup ? "Memindahkan..." : "Pindah Kelompok"}
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="inline-flex items-center justify-center min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border text-xs font-semibold cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </form>
          )}

          {/* Daftar Soal */}
          {loading ? (
            <div className="cbt-surface rounded-2xl border p-10 text-center text-sm" style={{ color: "var(--cbt-muted)" }}>
              Memuat bank soal...
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="cbt-surface rounded-2xl border border-rose-200 p-8 sm:p-10 text-center space-y-3"
            >
              <AlertCircle
                className="w-8 h-8 text-rose-600 mx-auto"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-bold text-rose-800">
                  Gagal memuat bank soal
                </p>
                <p
                  className="text-xs max-w-md mx-auto"
                  style={{ color: "var(--cbt-muted)" }}
                >
                  {loadError}
                </p>
              </div>
              <button
                type="button"
                onClick={loadQuestions}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl cbt-surface-subtle border text-xs font-semibold cursor-pointer hover:opacity-90"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Coba Lagi</span>
              </button>
            </div>
          ) : paginatedQuestions.length > 0 ? (
            <div className="space-y-2.5">
              {paginatedQuestions.map((q, idx) => {
                const isExpanded = !compactMode || expandedIds.has(q.id);
                const isChecked = checkedIds.has(q.id);
                const groupLabel = displayQuestionGroup(q.kelompok);

                return (
                  <div
                    key={q.id}
                    className="cbt-surface rounded-2xl border p-3.5 sm:p-4 transition"
                    style={
                      isChecked
                        ? { borderColor: "var(--cbt-accent)" }
                        : undefined
                    }
                  >
                    <div className="flex items-start gap-2.5">
                      <label className="min-w-[44px] min-h-[44px] -ml-2 -mt-2 flex items-center justify-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleCheck(q.id)}
                          aria-label={`Pilih soal nomor ${pageStartIdx + idx + 1}`}
                          className="w-4 h-4 rounded"
                        />
                      </label>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md cbt-surface-subtle border">
                              #{pageStartIdx + idx + 1}
                            </span>
                            <span
                              className="text-[11px] font-semibold px-2 py-0.5 rounded-md border"
                              style={{
                                backgroundColor: "var(--cbt-accent-soft)",
                                color: "var(--cbt-accent)",
                                borderColor: "var(--cbt-nav-active-ring)",
                              }}
                            >
                              {questionTypeLabel(q.tipe)}
                            </span>
                            <span
                              className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md cbt-surface-subtle border"
                              style={{ color: "var(--cbt-muted)" }}
                            >
                              <Folder className="w-3 h-3" aria-hidden="true" />
                              <span className="truncate max-w-[160px]">
                                {groupLabel}
                              </span>
                            </span>
                            <span
                              className="text-[11px]"
                              style={{ color: "var(--cbt-muted)" }}
                            >
                              Bobot {q.bobot}
                            </span>
                            {(usageCounts[q.id] ?? 0) > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800">
                                <Tag className="w-3 h-3" aria-hidden="true" />
                                <span>Dipakai {usageCounts[q.id]} ujian</span>
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {compactMode && (
                              <button
                                type="button"
                                onClick={() => toggleExpand(q.id)}
                                aria-expanded={isExpanded}
                                aria-label={
                                  isExpanded
                                    ? "Ringkas detail soal"
                                    : "Lihat detail dan kunci soal"
                                }
                                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl cbt-surface-subtle border cursor-pointer hover:opacity-90"
                                title={
                                  isExpanded
                                    ? "Ringkas detail"
                                    : "Lihat opsi & kunci"
                                }
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(q)}
                              aria-label="Ubah soal"
                              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-blue-50 text-blue-700 cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteQuestion(q.id)}
                              aria-label="Hapus soal"
                              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-rose-50 text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {compactMode ? (
                          <button
                            type="button"
                            onClick={() => toggleExpand(q.id)}
                            aria-expanded={isExpanded}
                            className={`w-full text-left text-sm whitespace-pre-wrap break-words rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                              !isExpanded ? "line-clamp-2" : ""
                            }`}
                          >
                            <MathText text={q.teks} />
                          </button>
                        ) : (
                          <div className="text-sm whitespace-pre-wrap break-words">
                            <MathText text={q.teks} />
                          </div>
                        )}

                        {isExpanded && (
                          <div className="space-y-2 pt-1">
                            {q.gambar && (
                              <img
                                src={q.gambar}
                                alt="Gambar soal"
                                width={640}
                                height={360}
                                loading="lazy"
                                className="max-w-full w-auto h-auto max-h-48 object-contain rounded-lg border border-slate-200"
                              />
                            )}

                            {q.tipe === "pg" && (
                              <div className="grid sm:grid-cols-2 gap-1.5">
                                {(q.question_options || []).map((o, i) => (
                                  <div
                                    key={o.id}
                                    className={`text-xs px-2.5 py-1.5 rounded-lg border break-words ${
                                      o.benar
                                        ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold"
                                        : "cbt-surface-subtle"
                                    }`}
                                  >
                                    {String.fromCharCode(65 + i)}.{" "}
                                    <MathText text={o.teks} />
                                  </div>
                                ))}
                              </div>
                            )}

                            {q.tipe === "isian" && (
                              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                                <strong>Kunci Jawaban:</strong>{" "}
                                {(q.question_options || [])
                                  .map((o) => o.teks)
                                  .join(" / ")}
                              </div>
                            )}

                            {q.tipe === "jodoh" && (
                              <div className="grid sm:grid-cols-2 gap-1.5 text-xs">
                                {(q.question_options || []).map((o) => (
                                  <div
                                    key={o.id}
                                    className="px-2.5 py-1.5 rounded-lg cbt-surface-subtle border break-words"
                                  >
                                    <span className="font-medium">
                                      <MathText text={o.teks} />
                                    </span>{" "}
                                    {"->"}{" "}
                                    <span className="text-emerald-700 font-semibold">
                                      <MathText text={o.pasangan} />
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Paginasi */}
              {totalPages > 1 && (
                <div className="cbt-surface rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span style={{ color: "var(--cbt-muted)" }}>
                    Menampilkan{" "}
                    <strong>
                      {pageStartIdx + 1}-
                      {Math.min(
                        pageStartIdx + PAGE_SIZE,
                        filteredQuestions.length
                      )}
                    </strong>{" "}
                    dari <strong>{filteredQuestions.length}</strong> soal
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface-subtle border font-semibold disabled:opacity-45 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      <span>Sebelumnya</span>
                    </button>
                    <span className="px-2 font-semibold">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface-subtle border font-semibold disabled:opacity-45 cursor-pointer"
                    >
                      <span>Berikutnya</span>
                      <ChevronRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="cbt-surface rounded-2xl border p-8 sm:p-10 text-center space-y-2.5">
              <p className="text-sm font-bold">
                {questions.length === 0
                  ? "Belum ada soal pada mata pelajaran ini"
                  : "Tidak ada soal yang cocok dengan filter saat ini"}
              </p>
              <p className="text-xs max-w-md mx-auto" style={{ color: "var(--cbt-muted)" }}>
                {questions.length === 0
                  ? 'Klik "Tambah Soal", "Buat dengan AI", atau "Impor" untuk mulai mengisi bank soal.'
                  : "Coba pilih Semua Kelompok, ganti tipe soal, atau kosongkan kata kunci pencarian."}
              </p>
              {questions.length > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl cbt-btn-primary text-xs font-semibold cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <datalist id="bank-group-suggestions">
        {existingGroupNames.map((name) => (
          <option key={name} value={name} />
        ))}
        <option value={DEFAULT_QUESTION_GROUP} />
      </datalist>

      {showModal && selectedSubjectId && (
        <QuestionFormModal
          key={editingQuestion ? `edit-q-${editingQuestion.id}` : "new-q"}
          editingQuestion={editingQuestion}
          subjectId={Number(selectedSubjectId)}
          userId={userId}
          defaultGroup={activeDefaultGroupForNew}
          existingGroups={existingGroupNames}
          onClose={() => setShowModal(false)}
          onSaved={loadQuestions}
        />
      )}

      {showAiModal && selectedSubjectId && (
        <AiQuestionModal
          initialSubjectId={Number(selectedSubjectId)}
          allowedSubjects={subjects}
          userId={userId}
          defaultGroup={activeDefaultGroupForNew}
          existingGroups={existingGroupNames}
          onClose={() => setShowAiModal(false)}
          onSaved={(savedSubjId) => {
            setSelectedSubjectId(String(savedSubjId));
            loadQuestions();
          }}
        />
      )}

      {showWordModal && selectedSubjectId && (
        <WordImportModal
          subjectId={Number(selectedSubjectId)}
          userId={userId}
          defaultGroup={activeDefaultGroupForNew}
          existingGroups={existingGroupNames}
          onClose={() => setShowWordModal(false)}
          onImported={(savedCount, groupLabel) => {
            loadQuestions();
            if (groupLabel) setGroupFilter(groupLabel);
            showNotice(
              `Berhasil mengimpor ${savedCount} soal dari Microsoft Word${
                groupLabel ? ` ke kelompok "${groupLabel}"` : ""
              }.`
            );
          }}
        />
      )}
    </div>
  );
}
