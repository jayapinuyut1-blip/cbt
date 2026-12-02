import type { Profile } from "@/types/cbt";

export type Monitoring3DThemeId =
  | "kelas"
  | "lab_kayu"
  | "aula"
  | "command_dark";

export interface Monitoring3DThemeMeta {
  id: Monitoring3DThemeId;
  label: string;
  shortDesc: string;
  isDark: boolean;
}

export const MONITORING_3D_THEMES: Monitoring3DThemeMeta[] = [
  {
    id: "kelas",
    label: "Kelas Sekolah",
    shortDesc: "Ruang kelas putih bersih dengan whiteboard & jendela",
    isDark: false,
  },
  {
    id: "lab_kayu",
    label: "Lab Modern Kayu",
    shortDesc: "Lantai parket kayu hangat & partisi kaca lab komputer",
    isDark: false,
  },
  {
    id: "aula",
    label: "Aula Terbuka",
    shortDesc: "Hall ujian terbuka tanpa sekat dinding tinggi",
    isDark: false,
  },
  {
    id: "command_dark",
    label: "Command Center",
    shortDesc: "Mode gelap kontras tinggi untuk TV & proyektor posko",
    isDark: true,
  },
];

export function normalizeMonitoring3DTheme(
  raw: string | null | undefined
): Monitoring3DThemeId {
  if (
    raw === "kelas" ||
    raw === "lab_kayu" ||
    raw === "aula" ||
    raw === "command_dark"
  ) {
    return raw;
  }
  return "kelas";
}

export type MonitoringSeatStatus =
  | "belum"
  | "mengerjakan"
  | "idle"
  | "terkunci"
  | "selesai";

export interface MonitoringAttemptLite {
  id: number;
  exam_id: number;
  student_id: string;
  attempt_ke?: number;
  is_remedial?: boolean;
  mulai: string;
  selesai: string | null;
  status: "mengerjakan" | "menunggu_koreksi" | "selesai";
  nilai: number | null;
  nilai_sementara: number | null;
  extra_minutes: number;
  pelanggaran_count?: number;
  is_locked?: boolean;
  locked_reason?: string | null;
  question_order: unknown[];
  last_active_at: string;
}

export interface MonitoringLogLite {
  id: number;
  attempt_id: number;
  jenis:
    | "pindah_tab"
    | "keluar_layar_penuh"
    | "split_screen"
    | "copy_paste"
    | "reset_login"
    | "buka_kunci";
  waktu: string;
}

export interface MonitoringSeatNode {
  student: Profile;
  attempt: MonitoringAttemptLite | null;
  status: MonitoringSeatStatus;
  answeredCount: number;
  totalQuestions: number;
  progressRatio: number;
  violationCount: number;
  logs: MonitoringLogLite[];
  kelasName: string;
  seatIndexInClass: number;
  /** Posisi dunia 3D (satuan meter/grid Three.js) */
  position: { x: number; y: number; z: number };
}

export interface MonitoringClassZone {
  kelasKey: string;
  kelasName: string;
  seatCount: number;
  center: { x: number; z: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface ScheduleAlertState {
  phase: "pre_start" | "live" | "closing_soon" | "idle";
  examId: number;
  examTitle: string;
  token: string;
  secondsToStart: number;
  secondsToEnd: number;
  kelasNames: string[];
}

export const IDLE_THRESHOLD_MS = 3 * 60 * 1000;

export const SEAT_STATUS_META: Record<
  MonitoringSeatStatus,
  {
    label: string;
    colorHex: number;
    screenHex: number;
    badgeBg: string;
    badgeText: string;
  }
> = {
  belum: {
    label: "Belum Mulai",
    colorHex: 0x94a3b8,
    screenHex: 0xcbd5e1,
    badgeBg: "bg-slate-100 border-slate-200",
    badgeText: "text-slate-700",
  },
  mengerjakan: {
    label: "Mengerjakan",
    colorHex: 0x2563eb,
    screenHex: 0x60a5fa,
    badgeBg: "bg-blue-50 border-blue-200",
    badgeText: "text-blue-800",
  },
  idle: {
    label: "Idle > 3 Menit",
    colorHex: 0xd97706,
    screenHex: 0xfbbf24,
    badgeBg: "bg-amber-50 border-amber-200",
    badgeText: "text-amber-900",
  },
  terkunci: {
    label: "TERKUNCI",
    colorHex: 0xe11d48,
    screenHex: 0xfb7185,
    badgeBg: "bg-rose-600 border-rose-700",
    badgeText: "text-white",
  },
  selesai: {
    label: "Selesai",
    colorHex: 0x059669,
    screenHex: 0x34d399,
    badgeBg: "bg-emerald-50 border-emerald-200",
    badgeText: "text-emerald-800",
  },
};

/**
 * Menentukan status visual kursi siswa pada peta 3D secara deterministik.
 */
export function classifyMonitoringSeatStatus(
  attempt: MonitoringAttemptLite | null,
  nowMs: number = Date.now()
): MonitoringSeatStatus {
  if (!attempt) return "belum";
  if (attempt.status === "selesai" || attempt.status === "menunggu_koreksi") {
    return "selesai";
  }
  if (attempt.is_locked) return "terkunci";

  const lastActiveMs = attempt.last_active_at
    ? new Date(attempt.last_active_at).getTime()
    : 0;
  if (lastActiveMs > 0 && nowMs - lastActiveMs >= IDLE_THRESHOLD_MS) {
    return "idle";
  }
  return "mengerjakan";
}

/**
 * Mengambil percobaan terbaru (attempt_ke tertinggi) untuk setiap student_id.
 */
export function buildLatestAttemptMap(
  attempts: MonitoringAttemptLite[]
): Map<string, MonitoringAttemptLite> {
  const map = new Map<string, MonitoringAttemptLite>();
  for (const a of attempts) {
    const prev = map.get(a.student_id);
    if (!prev || (a.attempt_ke || 1) >= (prev.attempt_ke || 1)) {
      map.set(a.student_id, a);
    }
  }
  return map;
}

/**
 * Menyusun kursi siswa ke dalam zona-zona kelas 3D yang rapi (maks 5 kursi per baris).
 */
export function buildMonitoring3DSceneData(params: {
  students: Profile[];
  attempts: MonitoringAttemptLite[];
  answerCounts: Record<number, number>;
  logs: MonitoringLogLite[];
  fallbackTotalQuestions: number;
  nowMs?: number;
}): {
  seats: MonitoringSeatNode[];
  zones: MonitoringClassZone[];
  counts: Record<MonitoringSeatStatus, number>;
} {
  const {
    students,
    attempts,
    answerCounts,
    logs,
    fallbackTotalQuestions,
    nowMs = Date.now(),
  } = params;

  const latestMap = buildLatestAttemptMap(attempts);
  const logsByAttempt = new Map<number, MonitoringLogLite[]>();
  for (const lg of logs) {
    const arr = logsByAttempt.get(lg.attempt_id) || [];
    arr.push(lg);
    logsByAttempt.set(lg.attempt_id, arr);
  }

  // Kelompokkan siswa berdasarkan kelas
  const groupsMap = new Map<string, { kelasName: string; items: Profile[] }>();
  for (const st of students) {
    const kelasName = st.classes?.nama || "Tanpa Kelas";
    const key = st.kelas_id ? `kelas-${st.kelas_id}` : `kelas-${kelasName}`;
    const existing = groupsMap.get(key);
    if (existing) {
      existing.items.push(st);
    } else {
      groupsMap.set(key, { kelasName, items: [st] });
    }
  }

  const groups = Array.from(groupsMap.entries()).sort((a, b) =>
    a[1].kelasName.localeCompare(b[1].kelasName)
  );

  const COLS = 5;
  const SEAT_SPACING_X = 2.6;
  const SEAT_SPACING_Z = 2.8;
  const ZONE_GAP_X = 4.2;

  const zoneLayouts = groups.map(([kelasKey, grp]) => {
    const rows = Math.max(1, Math.ceil(grp.items.length / COLS));
    const colsUsed = Math.min(COLS, Math.max(1, grp.items.length));
    const width = (colsUsed - 1) * SEAT_SPACING_X + 2.8;
    const depth = (rows - 1) * SEAT_SPACING_Z + 3.2;
    return { kelasKey, ...grp, rows, colsUsed, width, depth };
  });

  // Susun zona berdampingan secara simetris pada sumbu X (maks 2 zona per baris agar proporsional)
  const ZONES_PER_ROW = zoneLayouts.length <= 2 ? zoneLayouts.length : 2;
  const seats: MonitoringSeatNode[] = [];
  const zones: MonitoringClassZone[] = [];
  const counts: Record<MonitoringSeatStatus, number> = {
    belum: 0,
    mengerjakan: 0,
    idle: 0,
    terkunci: 0,
    selesai: 0,
  };

  let currentZOffset = 0;
  for (let rowStart = 0; rowStart < zoneLayouts.length; rowStart += ZONES_PER_ROW) {
    const rowSlice = zoneLayouts.slice(rowStart, rowStart + ZONES_PER_ROW);
    const totalRowWidth =
      rowSlice.reduce((sum, z) => sum + z.width, 0) +
      Math.max(0, rowSlice.length - 1) * ZONE_GAP_X;
    const maxRowDepth = Math.max(...rowSlice.map((z) => z.depth), 4);

    let cursorX = -totalRowWidth / 2;
    for (const z of rowSlice) {
      const zoneCenterX = cursorX + z.width / 2;
      const zoneCenterZ = currentZOffset + maxRowDepth / 2;

      zones.push({
        kelasKey: z.kelasKey,
        kelasName: z.kelasName,
        seatCount: z.items.length,
        center: { x: zoneCenterX, z: zoneCenterZ },
        bounds: {
          minX: zoneCenterX - z.width / 2,
          maxX: zoneCenterX + z.width / 2,
          minZ: zoneCenterZ - z.depth / 2,
          maxZ: zoneCenterZ + z.depth / 2,
        },
      });

      const gridOriginX =
        zoneCenterX - ((z.colsUsed - 1) * SEAT_SPACING_X) / 2;
      const gridOriginZ =
        zoneCenterZ - ((z.rows - 1) * SEAT_SPACING_Z) / 2;

      z.items.forEach((student, idx) => {
        const col = idx % COLS;
        const row = Math.floor(idx / COLS);
        const attempt = latestMap.get(student.id) || null;
        const status = classifyMonitoringSeatStatus(attempt, nowMs);
        counts[status] += 1;

        const attLogs = attempt ? logsByAttempt.get(attempt.id) || [] : [];
        const totalQ =
          attempt && Array.isArray(attempt.question_order) && attempt.question_order.length > 0
            ? attempt.question_order.length
            : fallbackTotalQuestions;
        const answered = attempt ? answerCounts[attempt.id] || 0 : 0;
        const progressRatio =
          totalQ > 0 ? Math.min(1, Math.max(0, answered / totalQ)) : 0;
        const warnCount = attLogs.filter(
          (l) =>
            l.jenis === "pindah_tab" ||
            l.jenis === "keluar_layar_penuh" ||
            l.jenis === "split_screen" ||
            l.jenis === "copy_paste"
        ).length;

        seats.push({
          student,
          attempt,
          status,
          answeredCount: answered,
          totalQuestions: totalQ,
          progressRatio,
          violationCount: attempt?.pelanggaran_count || warnCount,
          logs: attLogs,
          kelasName: z.kelasName,
          seatIndexInClass: idx,
          position: {
            x: gridOriginX + col * SEAT_SPACING_X,
            y: 0,
            z: gridOriginZ + row * SEAT_SPACING_Z,
          },
        });
      });

      cursorX += z.width + ZONE_GAP_X;
    }

    currentZOffset += maxRowDepth + 4.5;
  }

  // Pusatkan seluruh kelompok zona pada Z = 0
  if (zones.length > 0) {
    const minZ = Math.min(...zones.map((z) => z.bounds.minZ));
    const maxZ = Math.max(...zones.map((z) => z.bounds.maxZ));
    const shiftZ = (minZ + maxZ) / 2;
    for (const z of zones) {
      z.center.z -= shiftZ;
      z.bounds.minZ -= shiftZ;
      z.bounds.maxZ -= shiftZ;
    }
    for (const s of seats) {
      s.position.z -= shiftZ;
    }
  }

  return { seats, zones, counts };
}

/**
 * Mengevaluasi jadwal ujian saat ini untuk memunculkan pengingat:
 * - pre_start: 1 menit sebelum jadwal mulai (<= 60 detik)
 * - live: ujian sedang berlangsung
 * - closing_soon: <= 5 menit sebelum jam selesai jadwal berakhir
 */
export function evaluateScheduleAlert(params: {
  schedules: Array<{
    exam_id: number;
    mulai: string;
    selesai: string;
    kelasName?: string;
    examTitle?: string;
    token?: string;
  }>;
  nowMs?: number;
}): ScheduleAlertState | null {
  const { schedules, nowMs = Date.now() } = params;
  if (schedules.length === 0) return null;

  // Gabungkan jadwal dengan exam_id + jendela mulai-selesai yang sama
  const grouped = new Map<
    string,
    {
      examId: number;
      examTitle: string;
      token: string;
      startMs: number;
      endMs: number;
      kelasNames: string[];
    }
  >();

  for (const s of schedules) {
    const startMs = new Date(s.mulai).getTime();
    const endMs = new Date(s.selesai).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const key = `${s.exam_id}|${startMs}|${endMs}`;
    const existing = grouped.get(key);
    if (existing) {
      if (s.kelasName && !existing.kelasNames.includes(s.kelasName)) {
        existing.kelasNames.push(s.kelasName);
      }
    } else {
      grouped.set(key, {
        examId: s.exam_id,
        examTitle: s.examTitle || `Ujian #${s.exam_id}`,
        token: s.token || "",
        startMs,
        endMs,
        kelasNames: s.kelasName ? [s.kelasName] : [],
      });
    }
  }

  const windows = Array.from(grouped.values()).sort(
    (a, b) => a.startMs - b.startMs
  );

  // 1. Cek apakah ada ujian yang akan dimulai dalam <= 60 detik (prioritas tertinggi untuk T-1 menit!)
  const preStart = windows.find((w) => {
    const sec = Math.ceil((w.startMs - nowMs) / 1000);
    return sec > 0 && sec <= 60;
  });
  if (preStart) {
    return {
      phase: "pre_start",
      examId: preStart.examId,
      examTitle: preStart.examTitle,
      token: preStart.token,
      secondsToStart: Math.max(0, Math.ceil((preStart.startMs - nowMs) / 1000)),
      secondsToEnd: Math.max(0, Math.ceil((preStart.endMs - nowMs) / 1000)),
      kelasNames: preStart.kelasNames,
    };
  }

  // 2. Cek apakah ada ujian yang sedang berlangsung
  const live = windows.find((w) => nowMs >= w.startMs && nowMs <= w.endMs);
  if (live) {
    const secEnd = Math.max(0, Math.ceil((live.endMs - nowMs) / 1000));
    return {
      phase: secEnd <= 300 ? "closing_soon" : "live",
      examId: live.examId,
      examTitle: live.examTitle,
      token: live.token,
      secondsToStart: 0,
      secondsToEnd: secEnd,
      kelasNames: live.kelasNames,
    };
  }

  // 3. Jadwal terdekat berikutnya (hanya bila hari ini / dalam 12 jam ke depan)
  const upcoming = windows.find(
    (w) => w.startMs > nowMs && w.startMs - nowMs <= 12 * 60 * 60 * 1000
  );
  if (upcoming) {
    return {
      phase: "idle",
      examId: upcoming.examId,
      examTitle: upcoming.examTitle,
      token: upcoming.token,
      secondsToStart: Math.max(0, Math.ceil((upcoming.startMs - nowMs) / 1000)),
      secondsToEnd: Math.max(0, Math.ceil((upcoming.endMs - nowMs) / 1000)),
      kelasNames: upcoming.kelasNames,
    };
  }

  return null;
}

export function formatShortDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}j ${String(mins).padStart(2, "0")}m`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
