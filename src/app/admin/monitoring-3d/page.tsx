"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/format";
import {
  buildMonitoring3DSceneData,
  evaluateScheduleAlert,
  formatShortDuration,
  MONITORING_3D_THEMES,
  normalizeMonitoring3DTheme,
  SEAT_STATUS_META,
  type Monitoring3DThemeId,
  type MonitoringAttemptLite,
  type MonitoringLogLite,
  type MonitoringSeatStatus,
} from "@/lib/monitoring-3d";
import {
  playProctorSound,
  unlockAndTestProctorAudio,
} from "@/lib/proctor-audio";
import MonitoringActionDrawer from "@/components/admin/MonitoringActionDrawer";
import type { CameraPreset } from "@/components/admin/Monitoring3DScene";
import type { Exam, Profile, SchoolClass } from "@/types/cbt";
import {
  AlertTriangle,
  Bell,
  Box,
  Check,
  Compass,
  Copy,
  Eye,
  Layers,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  Search,
  Table2,
  Volume2,
  VolumeX,
} from "lucide-react";

const THEME_STORAGE_KEY = "cbt_monitoring_3d_theme";

const Monitoring3DScene = dynamic(
  () => import("@/components/admin/Monitoring3DScene"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-600 text-sm gap-2">
        <Box className="w-8 h-8 animate-spin text-blue-600" aria-hidden="true" />
        <span>Menyiapkan ruang ujian 3D...</span>
      </div>
    ),
  }
);

interface ScheduleRow {
  exam_id: number;
  kelas_id: number;
  mulai: string;
  selesai: string;
  classes?: { nama: string } | null;
}

export default function AdminMonitoring3DPage() {
  const supabase = createClient();

  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [selectedKelasId, setSelectedKelasId] = useState<string>("");

  const [students, setStudents] = useState<Profile[]>([]);
  const [attempts, setAttempts] = useState<MonitoringAttemptLite[]>([]);
  const [answerCounts, setAnswerCounts] = useState<Record<number, number>>({});
  const [logs, setLogs] = useState<MonitoringLogLite[]>([]);
  const [examQuestionCount, setExamQuestionCount] = useState<number>(0);

  const [loading, setLoading] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [labelMode, setLabelMode] = useState<"all" | "selected">("all");
  const [cameraPreset, setCameraPreset] = useState<{
    kind: CameraPreset;
    seq: number;
  }>({ kind: "isometric", seq: 0 });
  const [focusRequest, setFocusRequest] = useState<{
    studentId: string;
    seq: number;
  } | null>(null);
  const [alertCycleIdx, setAlertCycleIdx] = useState(0);

  const [soundEnabled, setSoundEnabled] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [sceneTheme, setSceneTheme] = useState<Monitoring3DThemeId>("kelas");
  const [tokenCopied, setTokenCopied] = useState(false);
  const [bannerToast, setBannerToast] = useState<string>("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved) setSceneTheme(normalizeMonitoring3DTheme(saved));
    } catch {
      // abaikan jika localStorage dibatasi
    }
  }, []);

  function handleChangeSceneTheme(nextValue: string) {
    const normalized = normalizeMonitoring3DTheme(nextValue);
    setSceneTheme(normalized);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // abaikan jika localStorage dibatasi
    }
  }

  // Tracking notifikasi suara agar hanya berbunyi 1x per kejadian (tidak spam)
  const notifiedPreStartRef = useRef<Set<string>>(new Set());
  const notifiedOpenRef = useRef<Set<string>>(new Set());
  const notifiedClosingRef = useRef<Set<string>>(new Set());
  const prevLockedIdsRef = useRef<Set<string> | null>(null);
  const prevAllDoneRef = useRef<boolean>(false);

  // Detik berjalan untuk countdown jadwal T-1 menit & status idle meja
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Aksesibilitas keyboard (R-39): Escape menutup panel siswa atau keluar mode Proyektor
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (selectedStudentId) {
        setSelectedStudentId(null);
      } else if (isTheaterMode) {
        setIsTheaterMode(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedStudentId, isTheaterMode]);

  // Muat daftar ujian, kelas, dan jadwal ujian
  useEffect(() => {
    Promise.all([
      supabase
        .from("exams")
        .select("*, subjects(id, nama)")
        .order("id", { ascending: false }),
      supabase.from("classes").select("*").order("nama"),
      supabase
        .from("exam_schedules")
        .select("exam_id, kelas_id, mulai, selesai, classes(nama)")
        .order("mulai", { ascending: true }),
    ]).then(([{ data: ex }, { data: cl }, { data: sch }]) => {
      const exList = (ex || []) as Exam[];
      const schList = (sch || []) as unknown as ScheduleRow[];
      setExams(exList);
      setClasses((cl || []) as SchoolClass[]);
      setSchedules(schList);

      const now = Date.now();
      const liveSch = schList.find(
        (s) =>
          new Date(s.mulai).getTime() <= now &&
          new Date(s.selesai).getTime() >= now
      );
      const nextSch = schList.find((s) => new Date(s.mulai).getTime() > now);

      if (liveSch && exList.some((e) => e.id === liveSch.exam_id)) {
        setSelectedExamId(String(liveSch.exam_id));
      } else if (nextSch && exList.some((e) => e.id === nextSch.exam_id)) {
        setSelectedExamId(String(nextSch.exam_id));
      } else if (exList[0]) {
        setSelectedExamId(String(exList[0].id));
      }
    });
  }, [supabase]);

  const loadMonitoring = useCallback(async () => {
    if (!selectedExamId) return;
    setLoading(true);
    try {
      let studentQuery = supabase
        .from("profiles")
        .select("*, classes(id, nama)")
        .eq("role", "siswa")
        .eq("aktif", true)
        .order("nama");

      if (selectedKelasId) {
        studentQuery = studentQuery.eq("kelas_id", Number(selectedKelasId));
      }

      const [{ data: stu }, { data: att }, { count: qCount }] = await Promise.all([
        studentQuery,
        supabase
          .from("attempts")
          .select("*")
          .eq("exam_id", Number(selectedExamId))
          .order("id", { ascending: true }),
        supabase
          .from("exam_questions")
          .select("id", { count: "exact", head: true })
          .eq("exam_id", Number(selectedExamId)),
      ]);

      const attList = (att || []) as MonitoringAttemptLite[];
      setStudents((stu || []) as Profile[]);
      setAttempts(attList);
      setExamQuestionCount(qCount || 0);

      const attIds = attList.map((a) => a.id);
      if (attIds.length > 0) {
        const fetchAllAnswers = async () => {
          const collected: Array<{ attempt_id: number; jawaban: unknown }> = [];
          let from = 0;
          const pageSize = 1000;
          while (true) {
            const { data: chunk } = await supabase
              .from("answers")
              .select("attempt_id, jawaban")
              .in("attempt_id", attIds)
              .range(from, from + pageSize - 1);
            if (!chunk || chunk.length === 0) break;
            collected.push(
              ...(chunk as Array<{ attempt_id: number; jawaban: unknown }>)
            );
            if (chunk.length < pageSize) break;
            from += pageSize;
          }
          return collected;
        };

        const [ans, { data: lg }] = await Promise.all([
          fetchAllAnswers(),
          supabase
            .from("attempt_logs")
            .select("*")
            .in("attempt_id", attIds)
            .order("waktu", { ascending: false })
            .limit(400),
        ]);

        const counts: Record<number, number> = {};
        ans.forEach((a) => {
          const j = a.jawaban as Record<string, unknown> | null;
          const hasAnswer =
            j &&
            (j.option_id != null ||
              (typeof j.text === "string" && j.text.trim() !== "") ||
              (j.pairs && Object.keys(j.pairs as object).length > 0));
          if (hasAnswer) {
            counts[a.attempt_id] = (counts[a.attempt_id] || 0) + 1;
          }
        });
        setAnswerCounts(counts);
        setLogs((lg || []) as MonitoringLogLite[]);
      } else {
        setAnswerCounts({});
        setLogs([]);
      }
    } finally {
      setLoading(false);
    }
  }, [supabase, selectedExamId, selectedKelasId]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  // Realtime + fallback auto-refresh tiap 15 detik
  useEffect(() => {
    if (!selectedExamId) return;
    const channel = supabase
      .channel(`monitoring-3d-exam-${selectedExamId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "attempts",
          filter: `exam_id=eq.${selectedExamId}`,
        },
        () => loadMonitoring()
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "attempt_logs" },
        () => loadMonitoring()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "answers" },
        () => loadMonitoring()
      )
      .subscribe();

    const poll = setInterval(() => {
      if (!document.hidden) {
        loadMonitoring();
      }
    }, 15000);

    return () => {
      clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, [supabase, selectedExamId, loadMonitoring]);

  const selectedExam = exams.find((e) => String(e.id) === selectedExamId);

  const sceneData = useMemo(() => {
    const fallbackTotal =
      selectedExam?.jumlah_soal_acak && selectedExam.jumlah_soal_acak > 0
        ? selectedExam.jumlah_soal_acak
        : examQuestionCount;
    return buildMonitoring3DSceneData({
      students,
      attempts,
      answerCounts,
      logs,
      fallbackTotalQuestions: fallbackTotal,
      nowMs: Math.floor(nowMs / 15000) * 15000, // Evaluasi idle tiap 15 detik agar scene 3D tidak rebuild tiap detik
    });
  }, [students, attempts, answerCounts, logs, selectedExam, examQuestionCount, nowMs]);

  const selectedSeat = useMemo(
    () =>
      selectedStudentId
        ? sceneData.seats.find((s) => s.student.id === selectedStudentId) || null
        : null,
    [sceneData.seats, selectedStudentId]
  );

  // Daftar peserta bermasalah (terkunci di depan, lalu idle > 3 menit) untuk tombol Sorot Alert
  const alertSeats = useMemo(() => {
    const locked = sceneData.seats.filter((s) => s.status === "terkunci");
    const idle = sceneData.seats.filter((s) => s.status === "idle");
    return [...locked, ...idle];
  }, [sceneData.seats]);

  // Evaluasi jadwal untuk notifikasi T-1 menit sebelum ujian mulai / 5 menit menjelang selesai
  const examById = useMemo(
    () => new Map(exams.map((e) => [e.id, e])),
    [exams]
  );

  const scheduleAlert = useMemo(() => {
    const relevant = schedules
      .filter((s) =>
        selectedKelasId ? String(s.kelas_id) === selectedKelasId : true
      )
      .map((s) => {
        const ex = examById.get(s.exam_id);
        return {
          exam_id: s.exam_id,
          mulai: s.mulai,
          selesai: s.selesai,
          kelasName: s.classes?.nama,
          examTitle: ex?.judul,
          token: ex?.token,
        };
      });
    return evaluateScheduleAlert({ schedules: relevant, nowMs });
  }, [schedules, selectedKelasId, examById, nowMs]);

  // Pemicu Suara Pengawas untuk Jadwal (T-1 menit, Ujian Mulai, 5 menit menjelang tutup)
  useEffect(() => {
    if (!scheduleAlert) return;
    const windowKey = `${scheduleAlert.examId}:${scheduleAlert.phase}`;
    if (scheduleAlert.phase === "pre_start") {
      if (!notifiedPreStartRef.current.has(windowKey)) {
        notifiedPreStartRef.current.add(windowKey);
        if (soundEnabled) playProctorSound("pre_start");
      }
    } else if (scheduleAlert.phase === "live") {
      // Bunyikan hanya bila baru saja masuk jendela live (60 detik pertama)
      const justOpenedKey = `${scheduleAlert.examId}:open`;
      if (
        notifiedPreStartRef.current.has(`${scheduleAlert.examId}:pre_start`) &&
        !notifiedOpenRef.current.has(justOpenedKey)
      ) {
        notifiedOpenRef.current.add(justOpenedKey);
        if (soundEnabled) playProctorSound("exam_open");
      }
    } else if (scheduleAlert.phase === "closing_soon") {
      if (!notifiedClosingRef.current.has(windowKey)) {
        notifiedClosingRef.current.add(windowKey);
        if (soundEnabled && sceneData.counts.mengerjakan + sceneData.counts.idle > 0) {
          playProctorSound("closing_soon");
        }
      }
    }
  }, [scheduleAlert, soundEnabled, sceneData.counts.mengerjakan, sceneData.counts.idle]);

  // Pemicu Suara Pengawas untuk Peserta Baru TERKUNCI & 100% Selesai
  useEffect(() => {
    const lockedNow = new Set(
      sceneData.seats
        .filter((s) => s.status === "terkunci")
        .map((s) => s.student.id)
    );

    if (prevLockedIdsRef.current !== null) {
      let hasNewLock = false;
      for (const id of lockedNow) {
        if (!prevLockedIdsRef.current.has(id)) {
          hasNewLock = true;
          break;
        }
      }
      if (hasNewLock && soundEnabled) {
        playProctorSound("student_locked");
      }
    }
    prevLockedIdsRef.current = lockedNow;

    const total = sceneData.seats.length;
    const allDone =
      total > 0 &&
      sceneData.counts.selesai === total &&
      sceneData.counts.mengerjakan === 0 &&
      sceneData.counts.idle === 0 &&
      sceneData.counts.terkunci === 0;
    if (allDone && !prevAllDoneRef.current && soundEnabled) {
      playProctorSound("all_done");
    }
    prevAllDoneRef.current = allDone;
  }, [sceneData, soundEnabled]);

  // Pencarian cepat siswa di scene 3D
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return sceneData.seats
      .filter(
        (s) =>
          s.student.nama.toLowerCase().includes(q) ||
          s.student.username.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [sceneData.seats, searchQuery]);

  // Feed 5 kejadian terbaru di log
  const seatByAttemptId = useMemo(() => {
    const map = new Map<number, (typeof sceneData.seats)[number]>();
    for (const s of sceneData.seats) {
      if (s.attempt) map.set(s.attempt.id, s);
    }
    return map;
  }, [sceneData]);

  const recentFeed = useMemo(
    () =>
      logs
        .map((lg) => ({
          log: lg,
          seat: seatByAttemptId.get(lg.attempt_id) || null,
        }))
        .filter((x) => x.seat !== null)
        .slice(0, 5),
    [logs, seatByAttemptId]
  );

  function focusStudent(studentId: string) {
    setSelectedStudentId(studentId);
    setFocusRequest((prev) => ({ studentId, seq: (prev?.seq || 0) + 1 }));
    setSearchQuery("");
  }

  function handleCycleAlert() {
    if (alertSeats.length === 0) return;
    const target = alertSeats[alertCycleIdx % alertSeats.length];
    focusStudent(target.student.id);
    setAlertCycleIdx((i) => i + 1);
  }

  function handleCycleStatus(st: MonitoringSeatStatus) {
    const matches = sceneData.seats.filter((s) => s.status === st);
    if (matches.length === 0) return;
    const currIdx = matches.findIndex((s) => s.student.id === selectedStudentId);
    const nextSeat = matches[(currIdx + 1) % matches.length];
    focusStudent(nextSeat.student.id);
  }

  function handleToggleSound() {
    if (!soundEnabled) {
      const ok = unlockAndTestProctorAudio();
      setSoundEnabled(true);
      setBannerToast(
        ok
          ? "Suara Pengawas aktif (bel pengingat T-1 menit & alarm terkunci siap berbunyi)."
          : "Mode senyap browser aktif; pengingat visual tetap tampil."
      );
      setTimeout(() => setBannerToast(""), 3500);
    } else {
      setSoundEnabled(false);
    }
  }

  async function copyScheduleToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setTokenCopied(true);
      setTimeout(() => setTokenCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  async function doAction(
    payload: Record<string, unknown>,
    confirmMsg?: string,
    successMsg?: string
  ) {
    if (confirmMsg && !confirm(confirmMsg)) return;
    const res = await fetch("/api/admin/monitoring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || "Gagal memproses aksi.");
    else {
      if (successMsg) alert(successMsg);
      loadMonitoring();
    }
  }

  return (
    <div
      className={
        isTheaterMode
          ? "fixed inset-0 z-50 cbt-canvas p-3 sm:p-4 flex flex-col gap-3"
          : "flex flex-col gap-3 h-[calc(100dvh-5.5rem)] min-h-[620px]"
      }
    >
      {/* Banner Notifikasi Jadwal: T-1 Menit / Ujian Live / 5 Menit Menjelang Selesai */}
      {scheduleAlert &&
        (scheduleAlert.phase === "pre_start" ||
          scheduleAlert.phase === "closing_soon" ||
          scheduleAlert.phase === "live") && (
          <div
            role="status"
            className={`rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm ${
              scheduleAlert.phase === "pre_start"
                ? "bg-amber-50 border-amber-300 text-amber-950"
                : scheduleAlert.phase === "closing_soon"
                ? "bg-rose-50 border-rose-300 text-rose-950"
                : "bg-white border-slate-200 text-slate-800"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Bell
                className={`w-4 h-4 shrink-0 ${
                  scheduleAlert.phase === "pre_start"
                    ? "text-amber-700"
                    : scheduleAlert.phase === "closing_soon"
                    ? "text-rose-700"
                    : "text-emerald-700"
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0 truncate">
                {scheduleAlert.phase === "pre_start" ? (
                  <>
                    <strong>
                      1 Menit Lagi ({formatShortDuration(scheduleAlert.secondsToStart)}):
                    </strong>{" "}
                    Ujian <strong>{scheduleAlert.examTitle}</strong> segera dimulai.
                  </>
                ) : scheduleAlert.phase === "closing_soon" ? (
                  <>
                    <strong>
                      Sisa {formatShortDuration(scheduleAlert.secondsToEnd)}:
                    </strong>{" "}
                    Jadwal <strong>{scheduleAlert.examTitle}</strong> segera berakhir.
                  </>
                ) : (
                  <>
                    <strong className="text-emerald-700">SEDANG BERLANGSUNG:</strong>{" "}
                    <span>{scheduleAlert.examTitle}</span>{" "}
                    <span className="text-slate-600">
                      (Sisa jadwal {formatShortDuration(scheduleAlert.secondsToEnd)})
                    </span>
                  </>
                )}
              </div>
            </div>

            {scheduleAlert.token && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => copyScheduleToken(scheduleAlert.token)}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-mono text-xs font-bold cursor-pointer"
                >
                  {tokenCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Disalin: {scheduleAlert.token}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Token: {scheduleAlert.token}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

      {bannerToast && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-900">
          {bannerToast}
        </div>
      )}

      {/* HUD Kontrol Atas */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: "var(--cbt-accent-soft)",
                color: "var(--cbt-accent)",
              }}
            >
              <Box className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                Live 3D Monitoring Ujian
              </h1>
              <p className="text-[11px] text-slate-600 hidden sm:block">
                Ketuk meja siswa di ruang 3D untuk memeriksa jawaban & aksi pengawas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              aria-label={
                soundEnabled ? "Matikan suara pengawas" : "Aktifkan suara pengawas"
              }
              className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                soundEnabled
                  ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                  : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Aktifkan/matikan notifikasi suara pengawas"
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {soundEnabled ? "Suara Aktif" : "Suara Mati"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsTheaterMode((v) => !v)}
              aria-pressed={isTheaterMode}
              aria-label={
                isTheaterMode
                  ? "Keluar mode proyektor layar penuh"
                  : "Buka mode layar penuh proyektor"
              }
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
              title={
                isTheaterMode
                  ? "Keluar mode proyektor layar penuh"
                  : "Buka mode layar penuh proyektor/TV"
              }
            >
              {isTheaterMode ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {isTheaterMode ? "Normal" : "Proyektor"}
              </span>
            </button>

            <Link
              href="/admin/monitoring"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-xl cbt-btn-primary text-xs font-semibold"
            >
              <Table2 className="w-4 h-4" aria-hidden="true" />
              <span>Mode Tabel</span>
            </Link>
          </div>
        </div>

        {/* Baris Filter, Pencarian, & Kontrol Kamera 3D */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <div className="flex flex-col sm:flex-row flex-1 gap-2 min-w-0">
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                setSelectedStudentId(null);
              }}
              aria-label="Pilih ujian"
              className="w-full sm:flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
            >
              <option value="">-- Pilih Ujian --</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.judul} ({ex.subjects?.nama})
                </option>
              ))}
            </select>

            <select
              value={selectedKelasId}
              onChange={(e) => {
                setSelectedKelasId(e.target.value);
                setSelectedStudentId(null);
              }}
              aria-label="Filter kelas"
              className="w-full sm:w-52 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
            >
              <option value="">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nama}
                </option>
              ))}
            </select>

            {/* Cari Nama Siswa -> Terbang ke Kursi 3D */}
            <div className="relative w-full sm:w-56">
              <Search
                className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari siswa di peta 3D..."
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
              />
              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 overflow-hidden">
                  {searchResults.map((s) => (
                    <button
                      key={s.student.id}
                      type="button"
                      onClick={() => focusStudent(s.student.id)}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 flex items-center justify-between gap-2 border-b last:border-b-0 border-slate-100 cursor-pointer"
                    >
                      <span className="font-semibold text-slate-900 truncate">
                        {s.student.nama}
                      </span>
                      <span className="text-[11px] text-slate-600 shrink-0">
                        {SEAT_STATUS_META[s.status].label}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCycleAlert}
              disabled={alertSeats.length === 0}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-45 border border-rose-200 text-rose-800 text-xs font-bold cursor-pointer"
              title="Lompat kamera ke siswa terkunci atau idle > 3 menit"
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Fokus Alert ({alertSeats.length})</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setCameraPreset((p) => ({ kind: "isometric", seq: p.seq + 1 }))
              }
              className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Isometrik</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setCameraPreset((p) => ({ kind: "top", seq: p.seq + 1 }))
              }
              className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Denah</span>
            </button>

            <label
              className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
              title="Pilih tema suasana ruang 3D"
            >
              <Palette className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Tema Ruang 3D</span>
              <select
                value={sceneTheme}
                onChange={(e) => handleChangeSceneTheme(e.target.value)}
                aria-label="Tema ruang 3D"
                className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer pr-1"
              >
                {MONITORING_3D_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={() =>
                setLabelMode((m) => (m === "all" ? "selected" : "all"))
              }
              aria-pressed={labelMode === "all"}
              className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
              title="Ubah tampilan label nama di atas meja 3D"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{labelMode === "all" ? "Label: Semua" : "Label: Dipilih"}</span>
            </button>

            <button
              type="button"
              onClick={loadMonitoring}
              aria-label="Segarkan data monitoring"
              className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>

      {/* Area Utama 3D + Strip Status Interaktif + Drawer Aksi Siswa */}
      <div
        className={`relative flex-1 min-h-[420px] rounded-2xl border overflow-hidden shadow-xs ${
          sceneTheme === "command_dark"
            ? "border-slate-700 bg-slate-950"
            : "border-slate-200 cbt-canvas"
        }`}
      >
        <Monitoring3DScene
          seats={sceneData.seats}
          zones={sceneData.zones}
          examTitle={selectedExam?.judul}
          sceneTheme={sceneTheme}
          selectedStudentId={selectedStudentId}
          labelMode={labelMode}
          cameraPreset={cameraPreset}
          focusRequest={focusRequest}
          onSelectStudent={setSelectedStudentId}
        />

        {/* Strip Status Tunggal Interaktif (klik status untuk menyorot siswa di peta 3D) */}
        <div
          role="region"
          aria-label="Ringkasan status peserta"
          className="absolute top-3 left-3 right-3 sm:right-auto bg-white/95 border border-slate-200 rounded-xl shadow-xs px-2 py-1.5 flex flex-wrap items-center gap-1 sm:gap-1.5"
        >
          {(
            [
              { st: "mengerjakan", dot: "bg-blue-600" },
              { st: "idle", dot: "bg-amber-600" },
              { st: "terkunci", dot: "bg-rose-600" },
              { st: "selesai", dot: "bg-emerald-600" },
              { st: "belum", dot: "bg-slate-400" },
            ] as Array<{ st: MonitoringSeatStatus; dot: string }>
          ).map(({ st, dot }) => {
            const meta = SEAT_STATUS_META[st];
            const count = sceneData.counts[st];
            return (
              <button
                key={st}
                type="button"
                disabled={count === 0}
                onClick={() => handleCycleStatus(st)}
                title={
                  count > 0
                    ? `Sorot peserta berstatus ${meta.label}`
                    : `Tidak ada peserta ${meta.label}`
                }
                className={`inline-flex items-center gap-1.5 min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                  count > 0
                    ? "hover:bg-slate-100 text-slate-800 cursor-pointer"
                    : "text-slate-500 cursor-default"
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${dot}`}
                  aria-hidden="true"
                />
                <span>{meta.label}:</span>
                <strong className="text-slate-900">{count}</strong>
              </button>
            );
          })}
        </div>

        {/* Feed Kejadian Terbaru di Pojok Kiri Bawah */}
        {recentFeed.length > 0 && !selectedSeat && (
          <div className="hidden sm:block absolute bottom-3 left-3 w-80 bg-white/95 border border-slate-200 rounded-2xl shadow-md p-3 space-y-1.5">
            <div className="text-[11px] font-bold text-slate-700">
              Aktivitas Pengawasan Terbaru
            </div>
            <div className="space-y-1">
              {recentFeed.map(({ log, seat }) => {
                if (!seat) return null;
                return (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => focusStudent(seat.student.id)}
                    className="w-full text-left text-[11px] px-2 py-1 rounded-lg hover:bg-slate-100 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate text-slate-800">
                      <strong>{seat.student.nama.split(" ")[0]}</strong>:{" "}
                      {log.jenis === "buka_kunci"
                        ? "Kunci dibuka"
                        : log.jenis === "reset_login"
                        ? "Reset login"
                        : log.jenis.replaceAll("_", " ")}
                    </span>
                    <span className="text-[10px] text-slate-600 shrink-0">
                      {formatDateTime(log.waktu).split(",")[1]?.trim() || ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Drawer / Bottom Sheet Detail Siswa Terpilih */}
        {selectedSeat && (
          <div className="absolute z-20 bottom-3 left-3 right-3 lg:left-auto lg:top-3 lg:bottom-3 lg:right-3 flex items-end lg:items-start justify-end pointer-events-none">
            <div className="pointer-events-auto w-full lg:w-auto">
              <MonitoringActionDrawer
                seat={selectedSeat}
                onClose={() => setSelectedStudentId(null)}
                onAction={doAction}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
