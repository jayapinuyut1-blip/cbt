import type { Profile } from "@/types/cbt";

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

export type PersonGender = "L" | "P";

export type AsnUniformKind = "keki" | "putih_hitam" | "batik" | "sepakbola";

export interface AsnUniformSpec {
  kind: AsnUniformKind;
  dayName: string;
  label: string;
  shirtHex: number;
  pantsHex: number;
  hijabHex: number;
  accentHex: number;
}

const DAY_NAMES_ID = [
  "Minggu",
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
] as const;

/**
 * Menentukan seragam pengawas ASN berdasarkan hari kalender:
 * - Senin & Selasa: PDH Keki
 * - Rabu: PDH Putih Hitam
 * - Kamis: Batik ASN
 * - Jumat: Kostum Sepakbola
 * - Sabtu/Minggu: Batik ASN (fallback akhir pekan)
 */
export function getAsnProctorUniform(date: Date = new Date()): AsnUniformSpec {
  const day = date.getDay();
  const dayName = DAY_NAMES_ID[day] ?? "Senin";

  if (day === 1 || day === 2) {
    return {
      kind: "keki",
      dayName,
      label: "PDH Keki",
      shirtHex: 0xb89d6b,
      pantsHex: 0xa28757,
      hijabHex: 0x9c8254,
      accentHex: 0x785d32,
    };
  }
  if (day === 3) {
    return {
      kind: "putih_hitam",
      dayName,
      label: "Putih Hitam",
      shirtHex: 0xf8fafc,
      pantsHex: 0x1e293b,
      hijabHex: 0x1e293b,
      accentHex: 0x334155,
    };
  }
  if (day === 5) {
    return {
      kind: "sepakbola",
      dayName,
      label: "Kostum Sepakbola",
      shirtHex: 0x1d4ed8,
      pantsHex: 0x0f172a,
      hijabHex: 0x1e3a8a,
      accentHex: 0xfacc15,
    };
  }
  return {
    kind: "batik",
    dayName,
    label: "Batik ASN",
    shirtHex: 0x4a2c1d,
    pantsHex: 0x1e293b,
    hijabHex: 0x3b2316,
    accentHex: 0xd99b38,
  };
}

const FEMALE_NAME_TOKENS = new Set([
  "aisya", "aisyah", "alfiyah", "amanda", "amel", "amelia", "andini", "angela",
  "angel", "anggraini", "anggun", "anisa", "annisa", "ardila", "astuti", "aulia",
  "ayu", "azizah", "bella", "berlian", "bunga", "chelsea", "chelsi", "christin",
  "christina", "cinta", "citra", "clara", "delia", "desi", "desy", "devi", "dewi",
  "dhea", "diana", "dina", "dinda", "eka", "elisa", "elsa", "endang", "ester",
  "esther", "evelyn", "fadhilah", "fadilah", "fanny", "farah", "farida", "fatimah",
  "fatma", "febi", "febriani", "fiona", "fitri", "fitria", "ghina", "gita",
  "gladys", "gloria", "grace", "hafizah", "halimah", "hana", "handayani",
  "hartati", "hasanah", "hasna", "helen", "hijrah", "humaira", "inayah", "indah",
  "intan", "irene", "izzah", "jannah", "jennifer", "jessica", "julia", "kalisa",
  "kamila", "karina", "kartika", "kayla", "keisha", "keysha", "khadijah",
  "khairunnisa", "khansa", "kirana", "kurniawati", "laila", "latifah", "laura",
  "lestari", "lia", "lidya", "linda", "marcelina", "maria", "martha", "marwah",
  "maryam", "maulida", "maya", "mega", "melati", "melisa", "michelle", "mira",
  "monica", "mufidah", "mulyani", "mutia", "mutiara", "muzdalifa", "nabila",
  "nabilah", "nadia", "nadine", "nadya", "nafisa", "naila", "najwa", "naomi",
  "nasywa", "natalia", "natasha", "navzia", "nayla", "nia", "ningrum", "ningsih",
  "nisa", "novi", "novita", "nur", "nurul", "olivia", "patricia", "pratiwi",
  "priscilla", "purwanti", "puspa", "putri", "qonita", "rachel", "rahma",
  "rahmatia", "rahmawati", "raisa", "raisha", "ramadhani", "rani", "ratna",
  "ratu", "raudhatul", "rebecca", "regina", "reina", "rina", "rini", "riska",
  "rizka", "rohayati", "rosita", "sabrina", "safira", "safitri", "sakinah",
  "salma", "salsa", "salsabila", "santi", "sarah", "sari", "sartika", "selvi",
  "sepriyani", "septiani", "setiawati", "shafira", "shakira", "sharon", "sherly",
  "shinta", "silvia", "sinta", "siti", "sofia", "sri", "stephanie", "suci",
  "sulastri", "sumarni", "susanti", "syahira", "syakira", "syifa", "tania",
  "tasya", "tessa", "tiara", "tsabita", "utami", "vanessa", "velin", "veronica",
  "victoria", "vina", "viona", "wahyuni", "wardah", "wati", "widya", "widyawati",
  "windi", "wulan", "yanti", "yasmin", "yohana", "yulia", "yuliani", "yuni",
  "zahira", "zahra", "zakiyah", "zalfa", "zaskia",
]);

const MALE_NAME_TOKENS = new Set([
  "abdul", "adit", "aditya", "agung", "agus", "ahmad", "akbar", "aldi", "alif",
  "alvaro", "alvin", "andi", "andre", "andreas", "andrew", "angga", "arif", "arsya",
  "arya", "athar", "azzam", "bagas", "bagus", "bambang", "bayu", "bima", "budi",
  "cahyo", "carlos", "chandra", "christian", "christopher", "daffa", "dani",
  "daniel", "danish", "david", "dedi", "deni", "dimas", "dirga", "doni", "dzaky",
  "eko", "elvano", "faiz", "fajar", "farel", "farhan", "farrel", "fauzan", "fauzi",
  "febrian", "ferdi", "fery", "fikri", "gabriel", "galih", "gibran", "gilang",
  "hafiz", "haikal", "hanif", "haris", "hendra", "hendri", "heri", "herman",
  "ibnu", "ilham", "imam", "indra", "iqbal", "irfan", "irwan", "ismail", "ivan",
  "jeremy", "joko", "jonathan", "joshua", "kenzie", "kenzo", "kevin", "kurniawan",
  "lukman", "matthew", "maulana", "michael", "moh", "mohammad", "muh", "muhammad",
  "naufal", "nugroho", "panji", "pratama", "putra", "raditya", "rafa", "rafael",
  "rafi", "rahmat", "raihan", "rama", "ramadhan", "randi", "rasya", "rasyid",
  "rayhan", "rendi", "reyhan", "reza", "richard", "ridho", "ridwan", "rifki",
  "rifqi", "riki", "rio", "riski", "rizal", "rizki", "rizky", "ryan", "samuel",
  "satria", "setiawan", "slamet", "steven", "surya", "syahrul", "taufik", "tegar",
  "teguh", "timothy", "viecel", "wahyu", "wawan", "wibowo", "william", "yoga",
  "yogi", "yohanes", "yuda", "yudha", "yusuf", "zaki", "zaky", "zidan", "zidane",
]);

/**
 * Membedakan siswa laki-laki ("L") dan perempuan ("P") dari kolom gender eksplisit
 * bila tersedia, atau inferensi deterministik berdasarkan nama Indonesia.
 */
export function inferStudentGender(
  nama: string,
  explicitGender?: string | null
): PersonGender {
  const g = (explicitGender || "").trim().toLowerCase();
  if (g === "p" || g === "f" || g.startsWith("perempuan") || g.startsWith("wanita")) {
    return "P";
  }
  if (g === "l" || g === "m" || g.startsWith("laki") || g.startsWith("pria")) {
    return "L";
  }

  const tokens = nama
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const tok of tokens) {
    if (FEMALE_NAME_TOKENS.has(tok)) return "P";
    if (MALE_NAME_TOKENS.has(tok)) return "L";
  }

  // Heuristik akhiran nama depan khas Indonesia bila tidak ada di kamus
  const first = tokens[0] ?? "";
  if (
    first.length >= 4 &&
    /(ah|ia|na|ni|ra|ri|sa|si|ta|ti|wa|ya|la|in)$/.test(first) &&
    !/(dra|tra|pta|rya|gga|fqa|dza|sya)$/.test(first)
  ) {
    return "P";
  }

  return "L";
}

/**
 * Mendeteksi apakah suatu ujian/mapel adalah mata pelajaran agama non-Islam
 * (misalnya Pendidikan Agama Kristen / PAK, Katolik, Hindu, Buddha, Konghucu).
 */
export function isNonIslamicReligionExam(
  examTitle?: string | null,
  subjectName?: string | null
): boolean {
  const combined = `${examTitle || ""} ${subjectName || ""}`;
  if (/\bislam\b/i.test(combined)) return false;
  return /\b(kristen|katolik|hindu|buddha|budha|konghucu|pak)\b/i.test(combined);
}

/**
 * Menentukan apakah siswa mengenakan hijab pada avatar 3D:
 * - Laki-laki tidak berhijab
 * - Siswa perempuan yang mengikuti ujian Agama Kristen/non-Islam tidak mengenakan hijab
 *   baik pada ujian agama tersebut maupun saat mengikuti ujian mapel lain.
 */
export function shouldStudentWearHijab(params: {
  gender: PersonGender;
  studentId: string;
  nonHijabStudentIds?: ReadonlySet<string>;
  isNonIslamicExam?: boolean;
}): boolean {
  if (params.gender !== "P") return false;
  if (params.isNonIslamicExam) return false;
  if (params.nonHijabStudentIds?.has(params.studentId)) return false;
  return true;
}

export const PROCTOR_PATROL_INTERVAL_MS = 5 * 60 * 1000;
export const PROCTOR_RECENT_VIOLATION_WINDOW_MS = 2 * 60 * 1000;

export interface ProctorWaypoint {
  x: number;
  z: number;
  pauseSec?: number;
}

export interface ProctorAlertTarget {
  studentId: string;
  studentName: string;
  seatX: number;
  seatZ: number;
  inspectX: number;
  inspectZ: number;
  priority: "terkunci" | "pelanggaran" | "idle";
}

const VIOLATION_LOG_TYPES = new Set<MonitoringLogLite["jenis"]>([
  "pindah_tab",
  "keluar_layar_penuh",
  "split_screen",
  "copy_paste",
]);

function getLatestViolationMs(logs: MonitoringLogLite[]): number {
  let latestViolation = 0;
  let latestUnlock = 0;
  for (const log of logs) {
    const t = new Date(log.waktu).getTime();
    if (!Number.isFinite(t)) continue;
    if (VIOLATION_LOG_TYPES.has(log.jenis) && t > latestViolation) {
      latestViolation = t;
    } else if (log.jenis === "buka_kunci" && t > latestUnlock) {
      latestUnlock = t;
    }
  }
  return latestViolation > latestUnlock ? latestViolation : 0;
}

/**
 * Memilih siswa prioritas tertinggi yang harus langsung didatangi pengawas di suatu kelas
 * tanpa menunggu siklus patroli 5 menit:
 * 1) Siswa TERKUNCI
 * 2) Siswa aktif yang baru terindikasi pelanggaran (dalam 2 menit terakhir)
 * 3) Siswa Idle > 3 menit
 */
export function pickZoneProctorAlertTarget(
  zone: MonitoringClassZone,
  seats: MonitoringSeatNode[],
  nowMs: number = Date.now()
): ProctorAlertTarget | null {
  const zoneSeats = seats.filter((s) => s.kelasName === zone.kelasName);
  if (zoneSeats.length === 0) return null;

  const toTarget = (
    seat: MonitoringSeatNode,
    priority: ProctorAlertTarget["priority"]
  ): ProctorAlertTarget => {
    const rightSpace = zone.bounds.maxX - seat.position.x;
    const sideOffset = rightSpace >= 0.4 ? 0.96 : -0.96;
    const inspectX = Math.max(
      zone.bounds.minX - 0.35,
      Math.min(zone.bounds.maxX + 0.35, seat.position.x + sideOffset)
    );
    const inspectZ = Math.min(zone.bounds.maxZ + 0.72, seat.position.z + 0.52);
    const shortName = seat.student.nama.trim().split(/\s+/).slice(0, 2).join(" ");
    return {
      studentId: seat.student.id,
      studentName: shortName,
      seatX: seat.position.x,
      seatZ: seat.position.z,
      inspectX,
      inspectZ,
      priority,
    };
  };

  // Prioritas 1: TERKUNCI
  const locked = zoneSeats
    .filter((s) => s.status === "terkunci")
    .sort((a, b) => {
      if (b.violationCount !== a.violationCount) {
        return b.violationCount - a.violationCount;
      }
      return getLatestViolationMs(b.logs) - getLatestViolationMs(a.logs);
    });
  if (locked.length > 0) {
    return toTarget(locked[0], "terkunci");
  }

  // Prioritas 2: Pelanggaran terbaru saat ujian masih berjalan
  const recentViolators = zoneSeats
    .filter((s) => s.status === "mengerjakan" || s.status === "idle")
    .map((s) => ({ seat: s, latestMs: getLatestViolationMs(s.logs) }))
    .filter(
      (item) =>
        item.latestMs > 0 &&
        nowMs - item.latestMs <= PROCTOR_RECENT_VIOLATION_WINDOW_MS
    )
    .sort((a, b) => b.latestMs - a.latestMs);
  if (recentViolators.length > 0) {
    return toTarget(recentViolators[0].seat, "pelanggaran");
  }

  // Prioritas 3: Idle > 3 menit
  const idles = zoneSeats
    .filter((s) => s.status === "idle")
    .sort((a, b) => {
      const ta = a.attempt?.last_active_at
        ? new Date(a.attempt.last_active_at).getTime()
        : 0;
      const tb = b.attempt?.last_active_at
        ? new Date(b.attempt.last_active_at).getTime()
        : 0;
      return ta - tb;
    });
  if (idles.length > 0) {
    return toTarget(idles[0], "idle");
  }

  return null;
}

/**
 * Titik posisi duduk (home) pengawas di belakang meja pengawas ruang kelas.
 */
export function getProctorHomePosition(zone: MonitoringClassZone): ProctorWaypoint {
  return {
    x: zone.center.x,
    z: zone.bounds.minZ - 0.38,
  };
}

/**
 * Menyusun jalur patroli keliling lorong aman di dalam ruang kelas agar pengawas
 * tidak menembus meja maupun kursi siswa.
 */
export function buildZonePatrolWaypoints(
  zone: MonitoringClassZone
): ProctorWaypoint[] {
  const home = getProctorHomePosition(zone);
  const rightAisleX = zone.bounds.maxX + 0.42;
  const leftAisleX = zone.bounds.minX - 0.42;
  const frontAisleZ = zone.bounds.minZ + 0.85;
  const backAisleZ = zone.bounds.maxZ + 0.72;
  const midZ = (frontAisleZ + backAisleZ) / 2;

  return [
    { x: Math.min(rightAisleX, home.x + 1.25), z: home.z },
    { x: rightAisleX, z: frontAisleZ },
    { x: rightAisleX, z: midZ, pauseSec: 1.3 },
    { x: rightAisleX, z: backAisleZ },
    { x: zone.center.x, z: backAisleZ, pauseSec: 1.5 },
    { x: leftAisleX, z: backAisleZ },
    { x: leftAisleX, z: midZ, pauseSec: 1.3 },
    { x: leftAisleX, z: frontAisleZ },
    { x: Math.max(leftAisleX, home.x - 1.25), z: home.z },
    { x: home.x, z: home.z },
  ];
}

/**
 * Jalur cepat anti-tabrak meja dari posisi pengawas saat ini menuju titik inspeksi siswa
 * (atau kembali ke meja pengawas) melalui lorong sisi terdekat.
 */
export function buildProctorSafePath(
  zone: MonitoringClassZone,
  from: { x: number; z: number },
  dest: { x: number; z: number }
): ProctorWaypoint[] {
  const rightAisleX = zone.bounds.maxX + 0.42;
  const leftAisleX = zone.bounds.minX - 0.42;
  const aisleX =
    Math.abs(dest.x - rightAisleX) <= Math.abs(dest.x - leftAisleX)
      ? rightAisleX
      : leftAisleX;

  const home = getProctorHomePosition(zone);
  const points: ProctorWaypoint[] = [];

  // Jika pengawas masih di belakang meja depan, keluar dulu lewat samping meja pengawas
  if (from.z <= zone.bounds.minZ + 0.35 && dest.z > zone.bounds.minZ + 0.5) {
    const stepX = aisleX > home.x ? Math.min(aisleX, home.x + 1.25) : Math.max(aisleX, home.x - 1.25);
    points.push({ x: stepX, z: home.z });
  }

  // Gunakan lorong samping bila berpindah baris cukup jauh secara vertikal (Z)
  if (Math.abs(from.z - dest.z) > 1.1) {
    points.push({ x: aisleX, z: from.z > zone.bounds.minZ + 0.4 ? from.z : zone.bounds.minZ + 0.85 });
    points.push({ x: aisleX, z: dest.z });
  }

  // Jika tujuan pulang ke meja depan, masuk dari samping meja pengawas
  if (dest.z <= zone.bounds.minZ + 0.2 && from.z > zone.bounds.minZ + 0.5) {
    const entryX = aisleX > home.x ? Math.min(aisleX, home.x + 1.25) : Math.max(aisleX, home.x - 1.25);
    points.push({ x: entryX, z: home.z });
  }

  points.push({ x: dest.x, z: dest.z });
  return points;
}

export const AUTO_TOUR_INTERVAL_MS = 7000;

export type AutoTourTarget =
  | { kind: "overview" }
  | { kind: "student"; seat: MonitoringSeatNode };

/**
 * Memilih target sorot kamera otomatis berikutnya:
 * - Setiap 5 langkah sekali (bila peserta > 1) kembali sebentar ke tampilan penuh kelas
 * - Memprioritaskan siswa TERKUNCI bila ada
 * - Memilih siswa secara acak tanpa mengulang siswa yang sama berturut-turut.
 */
export function pickNextAutoTourTarget(params: {
  seats: MonitoringSeatNode[];
  lastStudentId: string | null;
  stepCount: number;
  random?: () => number;
}): AutoTourTarget | null {
  const { seats, lastStudentId, stepCount, random = Math.random } = params;
  if (seats.length === 0) return null;

  if (seats.length > 1 && stepCount > 0 && stepCount % 5 === 0) {
    return { kind: "overview" };
  }

  const locked = seats.filter((s) => s.status === "terkunci");
  const poolBase = locked.length > 0 ? locked : seats;
  const nonRepeat =
    poolBase.length > 1 && lastStudentId
      ? poolBase.filter((s) => s.student.id !== lastStudentId)
      : poolBase;
  const pool = nonRepeat.length > 0 ? nonRepeat : poolBase;

  const r = Math.min(0.999999, Math.max(0, random()));
  const idx = Math.floor(r * pool.length);
  return { kind: "student", seat: pool[idx] };
}
