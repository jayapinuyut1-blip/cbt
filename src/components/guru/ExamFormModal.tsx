"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { generateExamToken } from "@/lib/auth-utils";
import ExamWeightPanel from "@/components/ExamWeightPanel";
import ExamQuestionPicker from "@/components/guru/ExamQuestionPicker";
import ExamScheduleSection from "@/components/guru/ExamScheduleSection";
import {
  computeComposition,
  parseWeightInputs,
  type WeightInputs,
} from "@/lib/exam-weights";
import {
  combineDateAndTimeToIso,
  extractLocalDateAndTime,
  getSlotsForDate,
  type ExamSlotKey,
} from "@/lib/exam-slots";
import {
  buildBlueprintInputsFromExam,
  distributeEvenBlueprint,
  isMissingBlueprintColumnError,
  parseBlueprintInputs,
  totalBlueprintCount,
  validateExamBlueprint,
} from "@/lib/exam-blueprint";
import {
  buildQuestionUsageMap,
  extractQuestionGroupSummaries,
  type QuestionUsageRow,
} from "@/lib/question-groups";
import type {
  AcademicYear,
  Exam,
  ExamGroupBlueprintItem,
  ExamKind,
  ExamNavigation,
  ExamRemedialRule,
  ExamResultVisibility,
  ExamSchedule,
  ExamTypeWeights,
  Question,
  SchoolClass,
  Subject,
} from "@/types/cbt";
import { Folder, X } from "lucide-react";

function getTodayLocalDate(): string {
  const dt = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

interface ExamFormModalProps {
  editingExam: Exam | null;
  existingSchedules: ExamSchedule[];
  subjects: Subject[];
  classes: SchoolClass[];
  years: AcademicYear[];
  userId: string | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function ExamFormModal({
  editingExam,
  existingSchedules,
  subjects,
  classes,
  years,
  userId,
  onClose,
  onSaved,
}: ExamFormModalProps) {
  const supabase = createClient();
  const activeYr = years.find((y) => y.aktif);

  const initialSchedule = useMemo(() => {
    if (editingExam) {
      if (existingSchedules.length > 0) {
        const first = existingSchedules[0];
        const st = extractLocalDateAndTime(first.mulai);
        const en = extractLocalDateAndTime(first.selesai);
        const slots = getSlotsForDate(st.date);
        const foundSlot = slots.find(
          (sl) => sl.startTime === st.time && sl.endTime === en.time
        );
        return {
          enabled: true,
          classIds: existingSchedules.map((s) => s.kelas_id),
          date: st.date,
          startTime: st.time,
          endTime: en.time,
          slotKey: (foundSlot ? foundSlot.key : "manual") as ExamSlotKey,
          durasi: String(editingExam.durasi),
        };
      }
      const today = getTodayLocalDate();
      const firstSlot = getSlotsForDate(today)[0];
      return {
        enabled: false,
        classIds: [] as number[],
        date: today,
        startTime: firstSlot.startTime,
        endTime: firstSlot.endTime,
        slotKey: "jam_2" as ExamSlotKey,
        durasi: String(editingExam.durasi),
      };
    }

    const today = getTodayLocalDate();
    const matched =
      getSlotsForDate(today).find((s) => s.key === "jam_2") ||
      getSlotsForDate(today)[0];
    return {
      enabled: true,
      classIds: [] as number[],
      date: today,
      startTime: matched.startTime,
      endTime: matched.endTime,
      slotKey: "jam_2" as ExamSlotKey,
      durasi: String(matched.durationMinutes),
    };
  }, [editingExam, existingSchedules]);

  const [judul, setJudul] = useState(editingExam?.judul || "");
  const [subjectId, setSubjectId] = useState(
    editingExam
      ? String(editingExam.subject_id)
      : subjects[0]
      ? String(subjects[0].id)
      : ""
  );
  const [tahunAjaranId, setTahunAjaranId] = useState(
    editingExam?.tahun_ajaran_id
      ? String(editingExam.tahun_ajaran_id)
      : activeYr
      ? String(activeYr.id)
      : ""
  );
  const [durasi, setDurasi] = useState(initialSchedule.durasi);
  const [kkm, setKkm] = useState(editingExam ? String(editingExam.kkm) : "75");
  const [jenis, setJenis] = useState<ExamKind>(editingExam?.jenis || "resmi");
  const [sourceMode, setSourceMode] = useState<"manual" | "acak">(
    editingExam?.jumlah_soal_acak && editingExam.jumlah_soal_acak > 0
      ? "acak"
      : "manual"
  );
  const [randomScope, setRandomScope] = useState<"all" | "blueprint">(
    editingExam?.blueprint_kelompok &&
      Array.isArray(editingExam.blueprint_kelompok) &&
      editingExam.blueprint_kelompok.length > 0
      ? "blueprint"
      : "all"
  );
  const [blueprintInputs, setBlueprintInputs] = useState<Record<string, string>>(
    () => buildBlueprintInputsFromExam(editingExam)
  );
  const [jumlahSoalAcak, setJumlahSoalAcak] = useState(
    editingExam?.jumlah_soal_acak && editingExam.jumlah_soal_acak > 0
      ? String(editingExam.jumlah_soal_acak)
      : "20"
  );
  const [acakSoal, setAcakSoal] = useState(editingExam ? editingExam.acak_soal : true);
  const [acakOpsi, setAcakOpsi] = useState(editingExam ? editingExam.acak_opsi : true);
  const [navigasi, setNavigasi] = useState<ExamNavigation>(
    editingExam?.navigasi || "bebas"
  );
  const [tampilHasil, setTampilHasil] = useState<ExamResultVisibility>(
    editingExam?.tampil_hasil || "nilai"
  );
  const [aturanRemedial, setAturanRemedial] = useState<ExamRemedialRule>(
    editingExam?.aturan_remedial || "maks_kkm"
  );
  const [maksPelanggaran, setMaksPelanggaran] = useState(
    editingExam?.maks_pelanggaran !== undefined &&
      editingExam?.maks_pelanggaran !== null
      ? String(editingExam.maks_pelanggaran)
      : "3"
  );
  const [petunjuk, setPetunjuk] = useState(
    editingExam
      ? editingExam.petunjuk || ""
      : "Berdoalah sebelum mengerjakan. Periksa kembali jawaban Anda sebelum mengumpulkan ujian."
  );

  const [enableSchedule, setEnableSchedule] = useState(initialSchedule.enabled);
  const [examDate, setExamDate] = useState(initialSchedule.date);
  const [slotKey, setSlotKey] = useState<ExamSlotKey>(initialSchedule.slotKey);
  const [startTime, setStartTime] = useState(initialSchedule.startTime);
  const [endTime, setEndTime] = useState(initialSchedule.endTime);
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>(
    initialSchedule.classIds
  );

  const [bankQuestions, setBankQuestions] = useState<Question[]>([]);
  const [usageCounts, setUsageCounts] = useState<Record<number, number>>({});
  const [bankLoadError, setBankLoadError] = useState("");
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const [weightMode, setWeightMode] = useState<"bobot_soal" | "persen_tipe">(
    editingExam?.bobot_tipe && typeof editingExam.bobot_tipe === "object"
      ? "persen_tipe"
      : "bobot_soal"
  );
  const [typeWeights, setTypeWeights] = useState<WeightInputs>(
    editingExam?.bobot_tipe && typeof editingExam.bobot_tipe === "object"
      ? {
          pg: String(editingExam.bobot_tipe.pg ?? 0),
          isian: String(editingExam.bobot_tipe.isian ?? 0),
          jodoh: String(editingExam.bobot_tipe.jodoh ?? 0),
          essay: String(editingExam.bobot_tipe.essay ?? 0),
        }
      : { pg: "70", isian: "0", jodoh: "0", essay: "30" }
  );

  // Tutup modal dengan tombol Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // Muat daftar bank soal untuk mapel aktif + status pemakaian di ujian lain
  const loadBankQuestions = useCallback(async () => {
    if (!subjectId) {
      setBankQuestions([]);
      setUsageCounts({});
      setBankLoadError("");
      return;
    }
    setBankLoadError("");
    const { data, error } = await supabase
      .from("questions")
      .select("*")
      .eq("subject_id", Number(subjectId))
      .order("id");
    if (error) {
      setBankLoadError(
        error.message || "Gagal memuat daftar soal dari bank soal."
      );
      setBankQuestions([]);
      setUsageCounts({});
      return;
    }
    const list = (data || []) as Question[];
    setBankQuestions(list);

    if (list.length > 0) {
      const ids = list.map((q) => q.id);
      const rows: QuestionUsageRow[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const { data: eqRows } = await supabase
          .from("exam_questions")
          .select("question_id, exam_id")
          .in("question_id", chunk);
        if (eqRows) rows.push(...(eqRows as QuestionUsageRow[]));
      }
      setUsageCounts(buildQuestionUsageMap(rows, editingExam?.id));
    } else {
      setUsageCounts({});
    }
  }, [supabase, subjectId, editingExam?.id]);

  useEffect(() => {
    loadBankQuestions();
  }, [loadBankQuestions]);

  // Muat soal manual terpilih bila sedang mengedit ujian mode manual
  useEffect(() => {
    if (!editingExam || (editingExam.jumlah_soal_acak && editingExam.jumlah_soal_acak > 0)) {
      return;
    }
    supabase
      .from("exam_questions")
      .select("question_id")
      .eq("exam_id", editingExam.id)
      .order("urutan")
      .then(({ data }) =>
        setSelectedQuestionIds((data || []).map((r) => r.question_id))
      );
  }, [supabase, editingExam]);

  function applySlot(dateVal: string, nextSlot: ExamSlotKey) {
    setExamDate(dateVal);
    setSlotKey(nextSlot);
    if (nextSlot === "manual") return;
    const slots = getSlotsForDate(dateVal);
    const matched = slots.find((s) => s.key === nextSlot);
    if (matched) {
      setStartTime(matched.startTime);
      setEndTime(matched.endTime);
      setDurasi(String(matched.durationMinutes));
    }
  }

  function toggleClass(cid: number) {
    setSelectedClassIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  }

  function selectGradeClasses(prefix: "X " | "XI " | "XII ") {
    const matched = classes
      .filter((c) => c.nama.toUpperCase().startsWith(prefix))
      .map((c) => c.id);
    if (matched.length === 0) return;
    const allSelected = matched.every((id) => selectedClassIds.includes(id));
    if (allSelected) {
      setSelectedClassIds((prev) => prev.filter((id) => !matched.includes(id)));
    } else {
      setSelectedClassIds((prev) => Array.from(new Set([...prev, ...matched])));
    }
  }

  const groupSummaries = useMemo(
    () => extractQuestionGroupSummaries(bankQuestions),
    [bankQuestions]
  );

  const parsedBlueprint = useMemo(
    () => parseBlueprintInputs(blueprintInputs, groupSummaries),
    [blueprintInputs, groupSummaries]
  );

  const blueprintValidation = useMemo(
    () => validateExamBlueprint(parsedBlueprint, groupSummaries),
    [parsedBlueprint, groupSummaries]
  );

  const parsedTypeWeights = useMemo(
    () => parseWeightInputs(typeWeights),
    [typeWeights]
  );

  const compositionStats = useMemo(
    () =>
      computeComposition({
        questions:
          sourceMode === "manual"
            ? bankQuestions.filter((q) => selectedQuestionIds.includes(q.id))
            : bankQuestions,
        weightMode,
        sourceMode,
        weights: parsedTypeWeights,
      }),
    [bankQuestions, selectedQuestionIds, sourceMode, weightMode, parsedTypeWeights]
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!judul.trim() || !subjectId) return;
    if (sourceMode === "manual" && selectedQuestionIds.length === 0) {
      alert(
        "Pilih minimal 1 soal dari bank soal, atau gunakan mode Acak dari Bank."
      );
      return;
    }
    if (sourceMode === "acak" && randomScope === "blueprint") {
      if (!blueprintValidation.ok) {
        alert(blueprintValidation.errors[0] || "Periksa kuota kisi-kisi folder.");
        return;
      }
    }
    if (weightMode === "persen_tipe") {
      if (Math.abs(parsedTypeWeights.total - 100) > 0.01) {
        alert(
          `Total persentase bobot tipe soal harus tepat 100% (saat ini ${parsedTypeWeights.total}%).`
        );
        return;
      }
      if (
        sourceMode === "manual" &&
        compositionStats.missingWeightForSelected.length > 0
      ) {
        const names = compositionStats.missingWeightForSelected
          .map((r) => r.label)
          .join(", ");
        const ok = confirm(
          `Peringatan: Soal bertipe ${names} ada di paket ujian ini tetapi persentasenya 0% (tidak menambah nilai). Tetap simpan?`
        );
        if (!ok) return;
      }
    }
    if (enableSchedule && selectedClassIds.length === 0) {
      alert(
        "Pilih minimal 1 kelas peserta untuk menjadwalkan ujian (atau nonaktifkan centang Jadwalkan Ujian)."
      );
      return;
    }

    setSaving(true);
    try {
      const bobotTipeValue: ExamTypeWeights | null =
        weightMode === "persen_tipe"
          ? {
              pg: parsedTypeWeights.pg,
              isian: parsedTypeWeights.isian,
              jodoh: parsedTypeWeights.jodoh,
              essay: parsedTypeWeights.essay,
            }
          : null;

      const blueprintValue: ExamGroupBlueprintItem[] | null =
        sourceMode === "acak" && randomScope === "blueprint"
          ? parsedBlueprint
          : null;

      const resolvedRandomCount =
        sourceMode === "acak"
          ? randomScope === "blueprint"
            ? totalBlueprintCount(parsedBlueprint)
            : Math.max(1, Number(jumlahSoalAcak) || 10)
          : null;

      const basePayload = {
        judul: judul.trim(),
        subject_id: Number(subjectId),
        guru_id: userId,
        tahun_ajaran_id: tahunAjaranId ? Number(tahunAjaranId) : null,
        durasi: Number(durasi) || 60,
        kkm: Number(kkm) || 75,
        jenis,
        jumlah_soal_acak: resolvedRandomCount,
        acak_soal: acakSoal,
        acak_opsi: acakOpsi,
        navigasi,
        petunjuk: petunjuk.trim(),
        tampil_hasil: tampilHasil,
        aturan_remedial: aturanRemedial,
      };
      const payload: Record<string, unknown> = {
        ...basePayload,
        bobot_tipe: bobotTipeValue,
        maks_pelanggaran: Math.max(0, Number(maksPelanggaran) || 0),
        blueprint_kelompok: blueprintValue,
      };

      const editingId = editingExam?.id ?? null;
      let targetId = editingId;

      if (editingId) {
        let { error } = await supabase
          .from("exams")
          .update(payload)
          .eq("id", editingId);
        if (
          error &&
          (error.message?.includes("bobot_tipe") ||
            error.message?.includes("maks_pelanggaran") ||
            isMissingBlueprintColumnError(error))
        ) {
          if (weightMode === "persen_tipe" && error.message?.includes("bobot_tipe")) {
            throw new Error(
              "Kolom bobot_tipe belum tersedia di database. Jalankan file supabase/patch_exam_type_weights.sql di Supabase SQL Editor terlebih dahulu."
            );
          }
          if (blueprintValue && isMissingBlueprintColumnError(error)) {
            throw new Error(
              "Kolom blueprint_kelompok belum tersedia di database. Jalankan file supabase/patch_exam_blueprint.sql di Supabase SQL Editor terlebih dahulu."
            );
          }
          const retryPayload: Record<string, unknown> = {
            ...basePayload,
            ...(error.message?.includes("bobot_tipe")
              ? {}
              : { bobot_tipe: bobotTipeValue }),
            ...(error.message?.includes("maks_pelanggaran")
              ? {}
              : { maks_pelanggaran: Math.max(0, Number(maksPelanggaran) || 0) }),
            ...(isMissingBlueprintColumnError(error)
              ? {}
              : { blueprint_kelompok: blueprintValue }),
          };
          const retry = await supabase
            .from("exams")
            .update(retryPayload)
            .eq("id", editingId);
          error = retry.error;
        }
        if (error) throw error;
      } else {
        let { data, error } = await supabase
          .from("exams")
          .insert({ ...payload, token: generateExamToken() })
          .select("id")
          .single();
        if (
          error &&
          (error.message?.includes("bobot_tipe") ||
            error.message?.includes("maks_pelanggaran") ||
            isMissingBlueprintColumnError(error))
        ) {
          if (weightMode === "persen_tipe" && error.message?.includes("bobot_tipe")) {
            throw new Error(
              "Kolom bobot_tipe belum tersedia di database. Jalankan file supabase/patch_exam_type_weights.sql di Supabase SQL Editor terlebih dahulu."
            );
          }
          if (blueprintValue && isMissingBlueprintColumnError(error)) {
            throw new Error(
              "Kolom blueprint_kelompok belum tersedia di database. Jalankan file supabase/patch_exam_blueprint.sql di Supabase SQL Editor terlebih dahulu."
            );
          }
          const retryPayload: Record<string, unknown> = {
            ...basePayload,
            ...(error.message?.includes("bobot_tipe")
              ? {}
              : { bobot_tipe: bobotTipeValue }),
            ...(error.message?.includes("maks_pelanggaran")
              ? {}
              : { maks_pelanggaran: Math.max(0, Number(maksPelanggaran) || 0) }),
            ...(isMissingBlueprintColumnError(error)
              ? {}
              : { blueprint_kelompok: blueprintValue }),
          };
          const retry = await supabase
            .from("exams")
            .insert({ ...retryPayload, token: generateExamToken() })
            .select("id")
            .single();
          data = retry.data;
          error = retry.error;
        }
        if (error || !data) throw error || new Error("Gagal membuat ujian");
        targetId = data.id;
      }

      if (targetId) {
        await supabase.from("exam_questions").delete().eq("exam_id", targetId);
        if (sourceMode === "manual" && selectedQuestionIds.length > 0) {
          await supabase.from("exam_questions").insert(
            selectedQuestionIds.map((qid, idx) => ({
              exam_id: targetId,
              question_id: qid,
              urutan: idx + 1,
            }))
          );
        }

        // Simpan jadwal otomatis berbasis Jam II / Jam III ke exam_schedules
        if (enableSchedule && examDate && startTime && endTime) {
          const slots = getSlotsForDate(examDate);
          const matchedSlot = slots.find((s) => s.key === slotKey);
          const sesiLabel = matchedSlot ? matchedSlot.sesiLabel : "Manual";
          const mulaiIso = combineDateAndTimeToIso(examDate, startTime);
          const selesaiIso = combineDateAndTimeToIso(examDate, endTime);

          const schRes = await fetch("/api/guru/exam-schedules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              exam_id: targetId,
              kelas_ids: selectedClassIds,
              sesi: sesiLabel,
              mulai: mulaiIso,
              selesai: selesaiIso,
            }),
          });
          if (!schRes.ok) {
            const d = await schRes.json();
            throw new Error(d.error || "Gagal menyimpan jadwal ujian.");
          }
        } else if (!enableSchedule && editingId) {
          await fetch("/api/guru/exam-schedules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ exam_id: targetId, kelas_ids: [] }),
          });
        }
      }

      onSaved();
      onClose();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal menyimpan ujian.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="exam-form-modal-title"
        className="cbt-surface border rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="exam-form-modal-title" className="font-bold text-lg">
            {editingExam ? "Edit Paket Ujian" : "Buat Paket Ujian Baru"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form paket ujian"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100/80 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Judul Ujian
              </label>
              <input
                type="text"
                required
                value={judul}
                onChange={(e) => setJudul(e.target.value)}
                placeholder="Misal: Penilaian Akhir Semester Ganjil - ATPH"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mata Pelajaran
              </label>
              <select
                required
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setSelectedQuestionIds([]);
                  setBlueprintInputs({});
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="">-- Pilih Mapel --</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tahun Ajaran
              </label>
              <select
                value={tahunAjaranId}
                onChange={(e) => setTahunAjaranId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="">-- Pilih TA --</option>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.nama} {y.aktif ? "(Aktif)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <ExamScheduleSection
              enableSchedule={enableSchedule}
              onToggleEnable={setEnableSchedule}
              examDate={examDate}
              slotKey={slotKey}
              startTime={startTime}
              endTime={endTime}
              durasi={durasi}
              classes={classes}
              selectedClassIds={selectedClassIds}
              onApplySlot={applySlot}
              onStartTimeChange={(val, nextDur) => {
                setStartTime(val);
                setDurasi(nextDur);
              }}
              onEndTimeChange={(val, nextDur) => {
                setEndTime(val);
                setDurasi(nextDur);
              }}
              onDurasiChange={setDurasi}
              onToggleClass={toggleClass}
              onSelectGradeClasses={selectGradeClasses}
            />

            {!enableSchedule && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Durasi Pengerjaan (Menit)
                </label>
                <input
                  type="number"
                  min={5}
                  required
                  value={durasi}
                  onChange={(e) => setDurasi(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                KKM
              </label>
              <input
                type="number"
                min={0}
                max={100}
                required
                value={kkm}
                onChange={(e) => setKkm(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jenis Ujian
              </label>
              <select
                value={jenis}
                onChange={(e) => setJenis(e.target.value as ExamKind)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="resmi">Ujian Resmi</option>
                <option value="latihan">
                  Latihan (Nilai & kunci langsung tampil setelah kumpul)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mode Navigasi Siswa
              </label>
              <select
                value={navigasi}
                onChange={(e) => setNavigasi(e.target.value as ExamNavigation)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="bebas">Bebas (Boleh lompat & kembali)</option>
                <option value="berurutan">
                  Berurutan (Tidak bisa kembali ke soal sebelumnya)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Yang Boleh Dilihat Siswa Setelah Ujian
              </label>
              <select
                value={tampilHasil}
                onChange={(e) =>
                  setTampilHasil(e.target.value as ExamResultVisibility)
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="tidak">
                  Tidak ada (Hanya ucapan terima kasih)
                </option>
                <option value="nilai">Nilai saja</option>
                <option value="nilai_kunci">Nilai beserta jawaban benar</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Aturan Nilai Jika Remedial
              </label>
              <select
                value={aturanRemedial}
                onChange={(e) =>
                  setAturanRemedial(e.target.value as ExamRemedialRule)
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="maks_kkm">Maksimal KKM (Cap KKM)</option>
                <option value="nilai_terbaik">Nilai Terbaik (MAX)</option>
                <option value="nilai_terakhir">Nilai Remedial Terakhir</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Keamanan Anti-Curang (Pindah Tab / Minimize / Split-Screen)
              </label>
              <select
                value={maksPelanggaran}
                onChange={(e) => setMaksPelanggaran(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="3">
                  Mode Ketat: Kunci Layar setelah 3x pelanggaran (Direkomendasikan)
                </option>
                <option value="2">
                  Sangat Ketat: Kunci Layar setelah 2x pelanggaran
                </option>
                <option value="5">
                  Moderat: Kunci Layar setelah 5x pelanggaran
                </option>
                <option value="0">
                  Catat Saja: Tidak mengunci layar (cocok untuk Latihan)
                </option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Jika layar siswa terkunci, siswa wajib melapor ke Pengawas agar dibuka kembali dari halaman Monitoring. Copy-paste & klik kanan tetap diblokir.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={acakSoal}
                onChange={(e) => setAcakSoal(e.target.checked)}
              />
              <span>Acak urutan soal</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={acakOpsi}
                onChange={(e) => setAcakOpsi(e.target.checked)}
              />
              <span>Acak urutan opsi jawaban</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Petunjuk Pengerjaan
            </label>
            <textarea
              rows={2}
              value={petunjuk}
              onChange={(e) => setPetunjuk(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          {/* Pemilihan Soal */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setSourceMode("manual")}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  sourceMode === "manual"
                    ? "cbt-btn-primary"
                    : "cbt-surface-subtle border"
                }`}
              >
                Pilih Soal Manual ({selectedQuestionIds.length} dipilih)
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("acak")}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  sourceMode === "acak"
                    ? "cbt-btn-primary"
                    : "cbt-surface-subtle border"
                }`}
              >
                Ambil Sejumlah Soal Acak dari Bank ({bankQuestions.length} tersedia)
              </button>
            </div>

            {sourceMode === "acak" ? (
              <div className="space-y-3">
                {bankLoadError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800"
                  >
                    <span>{bankLoadError}</span>
                    <button
                      type="button"
                      onClick={loadBankQuestions}
                      className="min-h-[44px] px-3 py-1.5 rounded-lg bg-white border border-rose-200 font-semibold cursor-pointer"
                    >
                      Coba Lagi
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRandomScope("all")}
                    aria-pressed={randomScope === "all"}
                    className="min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                    style={
                      randomScope === "all"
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
                    Acak Semua Mapel
                  </button>
                  <button
                    type="button"
                    onClick={() => setRandomScope("blueprint")}
                    aria-pressed={randomScope === "blueprint"}
                    className="min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                    style={
                      randomScope === "blueprint"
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
                    Kisi-kisi Acak per Folder ({groupSummaries.length} folder)
                  </button>
                </div>

                {randomScope === "all" ? (
                  <div className="space-y-2">
                    <label className="block text-xs font-medium">
                      Jumlah soal acak yang diambil untuk tiap siswa (maks{" "}
                      {bankQuestions.length})
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, bankQuestions.length)}
                        value={jumlahSoalAcak}
                        onChange={(e) => setJumlahSoalAcak(e.target.value)}
                        className="w-40 min-h-[44px] px-3 py-2 rounded-xl border cbt-surface text-sm"
                      />
                      <span
                        className="text-xs"
                        style={{ color: "var(--cbt-muted)" }}
                      >
                        Diambil acak dari seluruh bank soal mapel ini.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 cbt-surface-subtle border rounded-xl p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold">
                          Kuota Soal Acak per Folder (Kisi-kisi)
                        </p>
                        <p
                          className="text-[11px]"
                          style={{ color: "var(--cbt-muted)" }}
                        >
                          Tiap siswa mendapat soal acak unik dengan proporsi bab yang selalu adil.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setBlueprintInputs(
                              distributeEvenBlueprint(
                                groupSummaries,
                                Math.min(
                                  bankQuestions.length,
                                  Math.max(10, Number(jumlahSoalAcak) || 20)
                                )
                              )
                            )
                          }
                          disabled={groupSummaries.length === 0}
                          className="min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border text-xs font-semibold cursor-pointer disabled:opacity-45"
                        >
                          Bagi Merata
                        </button>
                        <button
                          type="button"
                          onClick={() => setBlueprintInputs({})}
                          className="min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border text-xs font-semibold cursor-pointer"
                        >
                          Reset 0
                        </button>
                      </div>
                    </div>

                    {groupSummaries.length === 0 ? (
                      <p
                        className="text-xs py-3 text-center"
                        style={{ color: "var(--cbt-muted)" }}
                      >
                        Belum ada soal pada mapel ini untuk disusun kisi-kisi folder.
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                        {groupSummaries.map((g) => {
                          const rawVal = blueprintInputs[g.label] || "";
                          const numVal = Math.floor(Number(rawVal) || 0);
                          const isOver = numVal > g.count;
                          return (
                            <div
                              key={g.key}
                              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cbt-surface ${
                                isOver ? "border-rose-300 bg-rose-50/60" : ""
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="inline-flex items-center gap-1.5 text-xs font-semibold max-w-full">
                                  <Folder
                                    className="w-3.5 h-3.5 shrink-0"
                                    style={{ color: "var(--cbt-accent)" }}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{g.label}</span>
                                </div>
                                <div
                                  className="text-[11px]"
                                  style={{ color: "var(--cbt-muted)" }}
                                >
                                  Tersedia {g.count} soal
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <input
                                  type="number"
                                  min={0}
                                  max={g.count}
                                  value={rawVal}
                                  onChange={(e) =>
                                    setBlueprintInputs((prev) => ({
                                      ...prev,
                                      [g.label]: e.target.value,
                                    }))
                                  }
                                  placeholder="0"
                                  aria-label={`Kuota soal acak folder ${g.label}`}
                                  className="w-20 min-h-[44px] px-2.5 py-1.5 rounded-xl border cbt-surface text-xs text-center font-semibold"
                                />
                                <span
                                  className="text-[11px] w-10"
                                  style={{ color: "var(--cbt-muted)" }}
                                >
                                  / {g.count}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <span className="font-bold">
                        Total Kisi-kisi: {blueprintValidation.total} soal dari{" "}
                        {parsedBlueprint.length} folder
                      </span>
                      {!blueprintValidation.ok && (
                        <span className="text-rose-700 font-semibold">
                          {blueprintValidation.errors[0]}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <ExamQuestionPicker
                bankQuestions={bankQuestions}
                selectedQuestionIds={selectedQuestionIds}
                userId={userId}
                usageCounts={usageCounts}
                loadError={bankLoadError}
                onRetry={loadBankQuestions}
                onChangeSelected={setSelectedQuestionIds}
              />
            )}

            <ExamWeightPanel
              weightMode={weightMode}
              onWeightModeChange={setWeightMode}
              typeWeights={typeWeights}
              onTypeWeightsChange={setTypeWeights}
              sourceMode={sourceMode}
              composition={compositionStats}
              parsedWeights={parsedTypeWeights}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-medium cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? "Menyimpan..." : "Simpan Ujian"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
