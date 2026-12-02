"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/format";
import {
  AUTO_TOUR_INTERVAL_MS,
  buildMonitoring3DSceneData,
  evaluateScheduleAlert,
  formatShortDuration,
  getAsnProctorUniform,
  isNonIslamicReligionExam,
  pickNextAutoTourTarget,
  SEAT_STATUS_META,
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
  Footprints,
  Gauge,
  KeyRound,
  Layers,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  Table2,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

const Monitoring3DScene = dynamic(
  () => import("@/components/admin/Monitoring3DScene"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex flex-col items-center justify-center cbt-canvas text-sm gap-2">
        <Box
          className="w-8 h-8 animate-spin"
          style={{ color: "var(--cbt-accent)" }}
          aria-hidden="true"
        />
        <span style={{ color: "var(--cbt-muted)" }}>
          Menyiapkan ruang ujian 3D...
        </span>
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
  const [is3DFullscreen, setIs3DFullscreen] = useState(false);
  const [lowPerfMode, setLowPerfMode] = useState(false);
  const [autoTourEnabled, setAutoTourEnabled] = useState(false);
  const [spotlightStudentId, setSpotlightStudentId] = useState<string | null>(
    null
  );
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [nonHijabStudentIds, setNonHijabStudentIds] = useState<Set<string>>(
    () => new Set()
  );
  const [patrolTriggerSeq, setPatrolTriggerSeq] = useState(0);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [bannerToast, setBannerToast] = useState<string>("");

  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTourStepRef = useRef(0);
  const lastSpotlightIdRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("cbt_monitoring_3d_low_perf") === "1") {
        setLowPerfMode(true);
      }
    } catch {
      // abaikan bila localStorage dibatasi
    }
  }, []);

  const toggleLowPerfMode = useCallback(() => {
    setLowPerfMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("cbt_monitoring_3d_low_perf", next ? "1" : "0");
      } catch {
        // abaikan
      }
      return next;
    });
  }, []);

  const todayDayKey = new Date(nowMs).toDateString();
  const todayAsnUniform = useMemo(
    () => getAsnProctorUniform(new Date(todayDayKey)),
    [todayDayKey]
  );

  // Tracking notifikasi suara agar hanya berbunyi 1x per kejadian (tidak spam)
  const notifiedPreStartRef = useRef<Set<string>>(new Set());
  const notifiedOpenRef = useRef<Set<string>>(new Set());
  const notifiedClosingRef = useRef<Set<string>>(new Set());
  const prevLockedIdsRef = useRef<Set<string> | null>(null);
  const prevAllDoneRef = useRef<boolean>(false);

  const exit3DFullscreen = useCallback(() => {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setIs3DFullscreen(false);
  }, []);

  const toggle3DFullscreen = useCallback(async () => {
    if (is3DFullscreen) {
      exit3DFullscreen();
      return;
    }
    setIs3DFullscreen(true);
    const el = canvasStageRef.current;
    if (el && typeof el.requestFullscreen === "function") {
      try {
        await el.requestFullscreen();
      } catch {
        // Fallback CSS fullscreen tetap aktif bila browser membatasi Fullscreen API
      }
    }
  }, [is3DFullscreen, exit3DFullscreen]);

  const triggerManualPatrol = useCallback(() => {
    setPatrolTriggerSeq((s) => s + 1);
    setBannerToast("Pengawas mulai berkeliling mengecek ruangan...");
    setTimeout(() => setBannerToast(""), 3500);
  }, []);

  // Detik berjalan untuk countdown jadwal T-1 menit & status idle meja
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Sinkronisasi keluar mode Layar Penuh saat user menekan tombol Esc bawaan browser
  useEffect(() => {
    function handleFullscreenChange() {
      if (!document.fullscreenElement) {
        setIs3DFullscreen(false);
      }
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  // Aksesibilitas keyboard (R-32, R-39): Escape menutup panel siswa / keluar layar penuh, F toggle Layar Penuh 3D
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (showTokenModal) {
          setShowTokenModal(false);
        } else if (selectedStudentId) {
          setSelectedStudentId(null);
        } else if (is3DFullscreen) {
          exit3DFullscreen();
        }
        return;
      }

      if (
        !isTyping &&
        (e.key === "t" || e.key === "T") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setShowTokenModal((v) => !v);
        return;
      }

      if (!isTyping && (e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggle3DFullscreen();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    showTokenModal,
    selectedStudentId,
    is3DFullscreen,
    exit3DFullscreen,
    toggle3DFullscreen,
  ]);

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

      // Deteksi otomatis siswa yang pernah mengikuti ujian Agama Kristen / non-Islam
      // agar avatar perempuan mereka tampil tanpa hijab di seluruh sesi ujian
      const nonIslamicExamIds = exList
        .filter((item) => isNonIslamicReligionExam(item.judul, item.subjects?.nama))
        .map((item) => item.id);
      if (nonIslamicExamIds.length > 0) {
        supabase
          .from("attempts")
          .select("student_id")
          .in("exam_id", nonIslamicExamIds)
          .then(({ data: nonHijabRows }) => {
            const nextSet = new Set<string>();
            for (const row of nonHijabRows || []) {
              if (row.student_id) nextSet.add(String(row.student_id));
            }
            setNonHijabStudentIds(nextSet);
          });
      }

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

  // Realtime (dengan debounce 800ms agar tidak memicu rebuild beruntun) + fallback auto-refresh tiap 15 detik
  useEffect(() => {
    if (!selectedExamId) return;
    const scheduleReload = () => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        realtimeTimerRef.current = null;
        if (!document.hidden) {
          loadMonitoring();
        }
      }, 800);
    };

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
        scheduleReload
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "attempt_logs" },
        scheduleReload
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "answers" },
        scheduleReload
      )
      .subscribe();

    const poll = setInterval(() => {
      if (!document.hidden) {
        loadMonitoring();
      }
    }, 15000);

    return () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, [supabase, selectedExamId, loadMonitoring]);

  const selectedExam = useMemo(
    () => exams.find((e) => String(e.id) === selectedExamId),
    [exams, selectedExamId]
  );

  // Evaluasi status idle per kelipatan 15 detik agar scene 3D TIDAK rebuild tiap 1 detik
  const idleBucketMs = Math.floor(nowMs / 15000) * 15000;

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
      nowMs: idleBucketMs,
    });
  }, [
    students,
    attempts,
    answerCounts,
    logs,
    selectedExam,
    examQuestionCount,
    idleBucketMs,
  ]);

  const selectedSeat = useMemo(
    () =>
      selectedStudentId
        ? sceneData.seats.find((s) => s.student.id === selectedStudentId) || null
        : null,
    [sceneData.seats, selectedStudentId]
  );

  const spotlightSeat = useMemo(
    () =>
      spotlightStudentId
        ? sceneData.seats.find((s) => s.student.id === spotlightStudentId) || null
        : null,
    [sceneData.seats, spotlightStudentId]
  );

  // Mode Sorot Kamera Otomatis Acak (berjeda otomatis saat drawer siswa / modal token terbuka)
  const seatsRef = useRef(sceneData.seats);
  seatsRef.current = sceneData.seats;

  useEffect(() => {
    if (!autoTourEnabled) {
      setSpotlightStudentId(null);
      autoTourStepRef.current = 0;
      return;
    }
    if (selectedStudentId || showTokenModal) return;

    const advanceSpotlight = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const currentSeats = seatsRef.current;
      if (currentSeats.length === 0) return;

      autoTourStepRef.current += 1;
      const target = pickNextAutoTourTarget({
        seats: currentSeats,
        lastStudentId: lastSpotlightIdRef.current,
        stepCount: autoTourStepRef.current,
      });
      if (!target) return;

      if (target.kind === "overview") {
        setSpotlightStudentId(null);
        setCameraPreset((p) => ({ kind: "isometric", seq: p.seq + 1 }));
      } else {
        lastSpotlightIdRef.current = target.seat.student.id;
        setSpotlightStudentId(target.seat.student.id);
        setFocusRequest((f) => ({
          studentId: target.seat.student.id,
          seq: (f?.seq || 0) + 1,
        }));
      }
    };

    advanceSpotlight();
    const id = setInterval(advanceSpotlight, AUTO_TOUR_INTERVAL_MS);
    return () => clearInterval(id);
  }, [autoTourEnabled, selectedStudentId, showTokenModal]);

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

  const activeDisplayToken = selectedExam?.token || scheduleAlert?.token || "";
  const activeTokenTitle =
    selectedExam?.judul || scheduleAlert?.examTitle || "Ujian Aktif";
  const isSelectedExamNonIslamic = isNonIslamicReligionExam(
    selectedExam?.judul,
    selectedExam?.subjects?.nama
  );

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
    <div className="flex flex-col gap-3 h-[calc(100dvh-5.5rem)] min-h-[620px]">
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
                : "cbt-surface"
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
      <div className="cbt-surface rounded-2xl border p-3 flex flex-col gap-2.5 shrink-0">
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
              <h1 className="text-base sm:text-lg font-bold truncate">
                Live 3D Monitoring Ujian
              </h1>
              <p
                className="text-[11px] hidden sm:block"
                style={{ color: "var(--cbt-muted)" }}
              >
                Ketuk meja siswa di ruang kelas 3D untuk memeriksa jawaban & aksi pengawas.{" "}
                <span className="font-semibold" style={{ color: "var(--cbt-text)" }}>
                  Pengawas ({todayAsnUniform.dayName}): {todayAsnUniform.label}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setShowTokenModal(true)}
              disabled={!activeDisplayToken}
              aria-label="Tampilkan token ujian ukuran besar (tekan T)"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer disabled:opacity-45 transition hover:opacity-90"
              style={{
                backgroundColor: "var(--cbt-accent-soft)",
                color: "var(--cbt-accent)",
                borderColor: "var(--cbt-nav-active-ring)",
              }}
              title="Tampilkan token ujian dengan ukuran besar untuk proyektor (pintasan: T)"
            >
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              <span>Token</span>
            </button>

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
                  : "cbt-surface-subtle hover:opacity-90"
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
              onClick={toggle3DFullscreen}
              aria-pressed={is3DFullscreen}
              aria-label={
                is3DFullscreen
                  ? "Keluar mode layar penuh 3D"
                  : "Buka mode layar penuh 3D (tekan F)"
              }
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface-subtle hover:opacity-90 border text-xs font-semibold cursor-pointer"
              title="Buka ruang kelas 3D dalam mode layar penuh (pintasan: F)"
            >
              {is3DFullscreen ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">Layar Penuh 3D</span>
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
        <div className="flex flex-col xl:flex-row xl:items-center gap-2">
          <div className="flex flex-col sm:flex-row flex-1 gap-2 min-w-0">
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                setSelectedStudentId(null);
              }}
              aria-label="Pilih ujian"
              className="w-full sm:flex-1 sm:min-w-[220px] min-h-[44px] px-3 py-1.5 rounded-xl border text-xs sm:text-sm cbt-surface"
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
              className="w-full sm:w-48 min-h-[44px] px-3 py-1.5 rounded-xl border text-xs sm:text-sm cbt-surface"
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
                aria-label="Cari nama siswa di ruang 3D"
                className="w-full min-h-[44px] pl-9 pr-3 py-1.5 rounded-xl border text-xs sm:text-sm cbt-surface"
              />
              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 cbt-surface border rounded-xl shadow-lg z-30 overflow-hidden">
                  {searchResults.map((s) => (
                    <button
                      key={s.student.id}
                      type="button"
                      onClick={() => focusStudent(s.student.id)}
                      className="w-full text-left px-3 py-2.5 text-xs hover:bg-slate-50 flex items-center justify-between gap-2 border-b last:border-b-0 border-slate-100 cursor-pointer"
                    >
                      <span className="font-semibold truncate">
                        {s.student.nama}
                      </span>
                      <span
                        className="text-[11px] shrink-0"
                        style={{ color: "var(--cbt-muted)" }}
                      >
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
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-45 border border-rose-200 text-rose-800 text-xs font-bold cursor-pointer"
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
              aria-pressed={cameraPreset.kind === "isometric"}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition"
              style={
                cameraPreset.kind === "isometric"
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
              title="Sudut pandang di dalam ruang kelas"
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dalam Kelas</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setCameraPreset((p) => ({ kind: "top", seq: p.seq + 1 }))
              }
              aria-pressed={cameraPreset.kind === "top"}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition"
              style={
                cameraPreset.kind === "top"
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
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Denah</span>
            </button>

            <button
              type="button"
              onClick={triggerManualPatrol}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl cbt-surface-subtle hover:opacity-90 border text-xs font-semibold cursor-pointer"
              title="Minta pengawas berdiri keliling ruangan sekarang (otomatis tiap 5 menit, dan langsung menghampiri jika ada pelanggaran)"
            >
              <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Patroli</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoTourEnabled((v) => !v)}
              disabled={sceneData.seats.length === 0}
              aria-pressed={autoTourEnabled}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer disabled:opacity-45 transition"
              style={
                autoTourEnabled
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
              title="Sorot kamera otomatis secara acak ke siswa tiap 7 detik (prioritas siswa terkunci)"
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{autoTourEnabled ? "Sorot: Aktif" : "Sorot Acak"}</span>
            </button>

            <button
              type="button"
              onClick={toggleLowPerfMode}
              aria-pressed={lowPerfMode}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition"
              style={
                lowPerfMode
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
              title="Aktifkan Mode Ringan (matikan bayangan & turunkan beban GPU untuk laptop standar)"
            >
              <Gauge className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lowPerfMode ? "Ringan: Aktif" : "Mode Ringan"}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setLabelMode((m) => (m === "all" ? "selected" : "all"))
              }
              aria-pressed={labelMode === "all"}
              className="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-xl cbt-surface-subtle hover:opacity-90 border text-xs font-semibold cursor-pointer"
              title="Ubah tampilan label nama di atas meja 3D"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{labelMode === "all" ? "Label: Semua" : "Label: Dipilih"}</span>
            </button>

            <button
              type="button"
              onClick={loadMonitoring}
              aria-label="Segarkan data monitoring"
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-2.5 py-1.5 rounded-xl cbt-surface border hover:opacity-90 text-xs font-medium cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>

      {/* Area Utama 3D (mendukung mode Layar Penuh 3D 100% viewport) */}
      <div
        ref={canvasStageRef}
        className={
          is3DFullscreen
            ? "fixed inset-0 z-[60] w-screen h-dvh cbt-canvas overflow-hidden"
            : "relative flex-1 min-h-[420px] rounded-2xl border cbt-canvas overflow-hidden shadow-xs"
        }
        style={is3DFullscreen ? undefined : { borderColor: "var(--cbt-border)" }}
      >
        <Monitoring3DScene
          seats={sceneData.seats}
          zones={sceneData.zones}
          examTitle={selectedExam?.judul}
          patrolTriggerSeq={patrolTriggerSeq}
          performanceMode={lowPerfMode ? "light" : "balanced"}
          nonHijabStudentIds={nonHijabStudentIds}
          isNonIslamicExam={isSelectedExamNonIslamic}
          selectedStudentId={selectedStudentId}
          spotlightStudentId={spotlightStudentId}
          labelMode={labelMode}
          cameraPreset={cameraPreset}
          focusRequest={focusRequest}
          onSelectStudent={setSelectedStudentId}
        />

        {/* Strip Status Tunggal Interaktif (klik status untuk menyorot siswa di peta 3D) */}
        <div
          role="region"
          aria-label="Ringkasan status peserta"
          className="absolute top-3 left-3 right-16 sm:right-auto cbt-surface border rounded-xl shadow-xs px-2 py-1 flex flex-wrap items-center gap-1 sm:gap-1.5 z-10"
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
                className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                  count > 0
                    ? "hover:bg-slate-100/80 cursor-pointer"
                    : "opacity-60 cursor-default"
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${dot}`}
                  aria-hidden="true"
                />
                <span>{meta.label}:</span>
                <strong>{count}</strong>
              </button>
            );
          })}
        </div>

        {/* Kontrol Mengambang Layar Penuh 3D di Pojok Kanan Atas Kanvas */}
        <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center justify-end gap-1.5">
          {is3DFullscreen && (
            <>
              {alertSeats.length > 0 && (
                <button
                  type="button"
                  onClick={handleCycleAlert}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm cursor-pointer"
                  title="Lompat kamera ke siswa terkunci atau idle"
                >
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Alert ({alertSeats.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setCameraPreset((p) => ({
                    kind: p.kind === "top" ? "isometric" : "top",
                    seq: p.seq + 1,
                  }))
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border shadow-xs text-xs font-semibold cursor-pointer"
                title="Ganti sudut kamera Dalam Kelas / Denah"
              >
                {cameraPreset.kind === "top" ? (
                  <>
                    <Compass className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Dalam Kelas</span>
                  </>
                ) : (
                  <>
                    <Layers className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Denah</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={triggerManualPatrol}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border shadow-xs text-xs font-semibold cursor-pointer"
                title="Minta pengawas berkeliling mengecek ruangan"
              >
                <Footprints className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Patroli</span>
              </button>

              <button
                type="button"
                onClick={() => setAutoTourEnabled((v) => !v)}
                disabled={sceneData.seats.length === 0}
                aria-pressed={autoTourEnabled}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border shadow-xs text-xs font-semibold cursor-pointer disabled:opacity-45"
                style={
                  autoTourEnabled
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
                title="Sorot kamera otomatis acak ke tiap siswa"
              >
                <Video className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {autoTourEnabled ? "Sorot: Aktif" : "Sorot Acak"}
                </span>
              </button>

              {activeDisplayToken && (
                <button
                  type="button"
                  onClick={() => setShowTokenModal(true)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border shadow-xs text-xs font-bold cursor-pointer"
                  style={{
                    backgroundColor: "var(--cbt-accent-soft)",
                    color: "var(--cbt-accent)",
                    borderColor: "var(--cbt-nav-active-ring)",
                  }}
                  title="Tampilkan token ujian ukuran besar (T)"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Token</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleLowPerfMode}
                aria-pressed={lowPerfMode}
                aria-label={
                  lowPerfMode ? "Matikan mode ringan 3D" : "Aktifkan mode ringan 3D"
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border shadow-xs text-xs font-semibold cursor-pointer"
                style={
                  lowPerfMode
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
                title="Mode Ringan untuk hemat GPU"
              >
                <Gauge className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Ringan</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSound}
                aria-pressed={soundEnabled}
                aria-label={
                  soundEnabled ? "Matikan suara pengawas" : "Aktifkan suara pengawas"
                }
                className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-2.5 py-1.5 rounded-xl border shadow-xs text-xs font-semibold cursor-pointer ${
                  soundEnabled
                    ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                    : "cbt-surface"
                }`}
                title={soundEnabled ? "Suara pengawas aktif" : "Aktifkan suara pengawas"}
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={toggle3DFullscreen}
            aria-pressed={is3DFullscreen}
            aria-label={
              is3DFullscreen
                ? "Keluar mode layar penuh 3D"
                : "Perbesar kanvas 3D ke layar penuh"
            }
            className="inline-flex items-center gap-1.5 min-w-[44px] min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border shadow-xs text-xs font-semibold cursor-pointer hover:opacity-95"
            title={
              is3DFullscreen
                ? "Keluar layar penuh (Esc)"
                : "Buka layar penuh 3D (F)"
            }
          >
            {is3DFullscreen ? (
              <>
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
                <span>Keluar</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
                <span className="hidden md:inline">Full Screen</span>
              </>
            )}
          </button>
        </div>

        {/* Empty State Eksplisit saat belum ada peserta pada ujian/kelas terpilih (R-27) */}
        {!loading && sceneData.seats.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-4 pointer-events-none">
            <div className="pointer-events-auto cbt-surface border rounded-2xl shadow-md max-w-md w-full p-5 text-center space-y-2.5">
              <p className="text-sm font-bold">
                {selectedExamId
                  ? "Belum ada peserta ujian pada kelas ini"
                  : "Pilih jadwal ujian untuk mulai memantau"}
              </p>
              <p className="text-xs" style={{ color: "var(--cbt-muted)" }}>
                {selectedExamId
                  ? "Tidak ada siswa terdaftar yang cocok dengan filter kelas saat ini. Ubah filter ke Semua Kelas atau pilih ujian lain."
                  : "Pilih salah satu ujian pada menu di atas agar denah ruang kelas 3D dan posisi peserta dapat ditampilkan."}
              </p>
              {selectedKelasId && (
                <button
                  type="button"
                  onClick={() => setSelectedKelasId("")}
                  className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl cbt-btn-primary text-xs font-semibold cursor-pointer"
                >
                  Tampilkan Semua Kelas
                </button>
              )}
            </div>
          </div>
        )}

        {/* Feed Kejadian Terbaru di Pojok Kiri Bawah */}
        {recentFeed.length > 0 && !selectedSeat && (
          <div className="hidden sm:block absolute bottom-3 left-3 w-80 cbt-surface border rounded-2xl shadow-md p-3 space-y-1.5 z-10">
            <div className="text-[11px] font-bold">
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
                    className="w-full text-left text-[11px] px-2 py-1.5 rounded-lg hover:bg-slate-100/80 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">
                      <strong>{seat.student.nama.split(" ")[0]}</strong>:{" "}
                      {log.jenis === "buka_kunci"
                        ? "Kunci dibuka"
                        : log.jenis === "reset_login"
                        ? "Reset login"
                        : log.jenis.replaceAll("_", " ")}
                    </span>
                    <span
                      className="text-[10px] shrink-0"
                      style={{ color: "var(--cbt-muted)" }}
                    >
                      {formatDateTime(log.waktu).split(",")[1]?.trim() || ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Modal Token Ukuran Besar (tampil baik di mode normal maupun Full Screen 3D) */}
        {showTokenModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Token Ujian Ukuran Besar"
            onClick={() => setShowTokenModal(false)}
            className="absolute inset-0 z-30 bg-slate-950/65 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="cbt-surface border rounded-3xl shadow-2xl max-w-2xl w-full p-6 sm:p-8 text-center space-y-5 relative"
            >
              <button
                type="button"
                onClick={() => setShowTokenModal(false)}
                aria-label="Tutup tampilan token"
                className="absolute top-4 right-4 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl cbt-surface-subtle border cursor-pointer hover:opacity-90"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>

              <div className="space-y-1 pr-8 pl-8">
                <p
                  className="text-xs sm:text-sm font-bold uppercase tracking-wider"
                  style={{ color: "var(--cbt-muted)" }}
                >
                  Token Ujian CBT SMKN 3 Kotamobagu
                </p>
                <h2 className="text-lg sm:text-2xl font-bold break-words">
                  {activeTokenTitle}
                </h2>
                {selectedExam?.subjects?.nama && (
                  <p className="text-xs sm:text-sm" style={{ color: "var(--cbt-muted)" }}>
                    Mata Pelajaran: {selectedExam.subjects.nama}
                  </p>
                )}
              </div>

              <div className="cbt-surface-subtle border rounded-2xl px-4 py-6 sm:py-8">
                {activeDisplayToken ? (
                  <div
                    className="font-mono font-black tracking-[0.22em] text-5xl sm:text-7xl md:text-8xl select-all break-all"
                    style={{ color: "var(--cbt-accent)" }}
                  >
                    {activeDisplayToken}
                  </div>
                ) : (
                  <p className="text-sm font-medium" style={{ color: "var(--cbt-muted)" }}>
                    Belum ada token aktif pada ujian yang dipilih.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {activeDisplayToken && (
                  <button
                    type="button"
                    onClick={() => copyScheduleToken(activeDisplayToken)}
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl cbt-btn-primary text-sm font-bold cursor-pointer"
                  >
                    {tokenCopied ? (
                      <>
                        <Check className="w-4 h-4" aria-hidden="true" />
                        <span>Token Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" aria-hidden="true" />
                        <span>Salin Token</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTokenModal(false)}
                  className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl cbt-surface-subtle border text-sm font-semibold cursor-pointer hover:opacity-90"
                >
                  Tutup (Esc)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Indikator Mode Sorot Otomatis Acak + Tombol Hentikan (R-39) */}
        {autoTourEnabled && !selectedSeat && !showTokenModal && (
          <div
            role="status"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 max-w-[calc(100%-1.5rem)] cbt-surface border rounded-2xl shadow-md px-3 py-2 flex items-center gap-2.5 text-xs"
          >
            <Video
              className="w-4 h-4 shrink-0"
              style={{ color: "var(--cbt-accent)" }}
              aria-hidden="true"
            />
            {spotlightSeat ? (
              <button
                type="button"
                onClick={() => setSelectedStudentId(spotlightSeat.student.id)}
                className="text-left min-w-0 truncate hover:underline cursor-pointer"
                title="Klik untuk membuka detail & tindakan pengawas siswa ini"
              >
                <span style={{ color: "var(--cbt-muted)" }}>Menyorot:</span>{" "}
                <strong>{spotlightSeat.student.nama}</strong>{" "}
                <span style={{ color: "var(--cbt-muted)" }}>
                  ({spotlightSeat.kelasName} •{" "}
                  {SEAT_STATUS_META[spotlightSeat.status].label})
                </span>
              </button>
            ) : (
              <span className="font-semibold truncate">
                Sorot Otomatis: Tampilan Penuh Ruangan
              </span>
            )}
            <button
              type="button"
              onClick={() => setAutoTourEnabled(false)}
              className="inline-flex items-center justify-center min-h-[36px] px-2.5 py-1 rounded-xl cbt-surface-subtle border text-[11px] font-bold shrink-0 cursor-pointer hover:opacity-90"
            >
              Hentikan
            </button>
          </div>
        )}

        {/* Drawer / Bottom Sheet Detail Siswa Terpilih */}
        {selectedSeat && (
          <div className="absolute z-20 bottom-3 left-3 right-3 lg:left-auto lg:top-16 lg:bottom-3 lg:right-3 flex items-end lg:items-start justify-end pointer-events-none">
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
