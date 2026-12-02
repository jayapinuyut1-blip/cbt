import { describe, expect, it } from "vitest";
import {
  AUTO_TOUR_INTERVAL_MS,
  buildLatestAttemptMap,
  buildMonitoring3DSceneData,
  buildProctorSafePath,
  buildZonePatrolWaypoints,
  classifyMonitoringSeatStatus,
  evaluateScheduleAlert,
  formatShortDuration,
  getAsnProctorUniform,
  getProctorHomePosition,
  IDLE_THRESHOLD_MS,
  inferStudentGender,
  isNonIslamicReligionExam,
  pickNextAutoTourTarget,
  pickZoneProctorAlertTarget,
  PROCTOR_PATROL_INTERVAL_MS,
  shouldStudentWearHijab,
  type MonitoringAttemptLite,
} from "./monitoring-3d";
import type { Profile } from "@/types/cbt";

function makeStudent(id: string, nama: string, kelasId: number, kelasNama: string): Profile {
  return {
    id,
    username: `00${id}`,
    nama,
    role: "siswa",
    kelas_id: kelasId,
    wajib_ganti_sandi: false,
    kata_sandi_awal: null,
    active_session_id: null,
    is_blocked: false,
    aktif: true,
    created_at: "2026-11-01T00:00:00Z",
    classes: { id: kelasId, nama: kelasNama },
  };
}

function makeAttempt(
  overrides: Partial<MonitoringAttemptLite> & { id: number; student_id: string }
): MonitoringAttemptLite {
  return {
    exam_id: 5,
    attempt_ke: 1,
    mulai: "2026-12-02T00:00:00Z",
    selesai: null,
    status: "mengerjakan",
    nilai: null,
    nilai_sementara: null,
    extra_minutes: 0,
    pelanggaran_count: 0,
    is_locked: false,
    locked_reason: null,
    question_order: [1, 2, 3, 4],
    last_active_at: "2026-12-02T00:10:00Z",
    ...overrides,
  };
}

describe("classifyMonitoringSeatStatus", () => {
  const nowMs = new Date("2026-12-02T00:12:00Z").getTime();

  it("membedakan belum, mengerjakan, idle (>3 menit), terkunci, dan selesai", () => {
    expect(classifyMonitoringSeatStatus(null, nowMs)).toBe("belum");
    expect(
      classifyMonitoringSeatStatus(
        makeAttempt({ id: 1, student_id: "s1", last_active_at: new Date(nowMs - 30_000).toISOString() }),
        nowMs
      )
    ).toBe("mengerjakan");
    expect(
      classifyMonitoringSeatStatus(
        makeAttempt({
          id: 2,
          student_id: "s2",
          last_active_at: new Date(nowMs - IDLE_THRESHOLD_MS - 5000).toISOString(),
        }),
        nowMs
      )
    ).toBe("idle");
    expect(
      classifyMonitoringSeatStatus(
        makeAttempt({ id: 3, student_id: "s3", is_locked: true }),
        nowMs
      )
    ).toBe("terkunci");
    expect(
      classifyMonitoringSeatStatus(
        makeAttempt({ id: 4, student_id: "s4", status: "menunggu_koreksi", is_locked: true }),
        nowMs
      )
    ).toBe("selesai");
  });
});

describe("buildLatestAttemptMap & buildMonitoring3DSceneData", () => {
  it("mengambil attempt_ke terbaru dan memetakan zona kelas 3D tanpa tabrakan posisi", () => {
    const nowMs = new Date("2026-12-02T00:10:00Z").getTime();
    const students = [
      makeStudent("1", "Andi", 1, "X ATPH"),
      makeStudent("2", "Budi", 1, "X ATPH"),
      makeStudent("3", "Citra", 2, "X Geologi"),
    ];
    const attempts: MonitoringAttemptLite[] = [
      makeAttempt({ id: 10, student_id: "1", attempt_ke: 1, status: "selesai" }),
      makeAttempt({
        id: 11,
        student_id: "1",
        attempt_ke: 2,
        status: "mengerjakan",
        is_locked: true,
        last_active_at: new Date(nowMs - 5000).toISOString(),
      }),
      makeAttempt({
        id: 12,
        student_id: "2",
        status: "mengerjakan",
        last_active_at: new Date(nowMs - 10_000).toISOString(),
      }),
    ];

    const latest = buildLatestAttemptMap(attempts);
    expect(latest.get("1")?.id).toBe(11);

    const scene = buildMonitoring3DSceneData({
      students,
      attempts,
      answerCounts: { 11: 2, 12: 4 },
      logs: [],
      fallbackTotalQuestions: 4,
      nowMs,
    });

    expect(scene.zones).toHaveLength(2);
    expect(scene.counts).toEqual({
      belum: 1,
      mengerjakan: 1,
      idle: 0,
      terkunci: 1,
      selesai: 0,
    });

    const coords = new Set(
      scene.seats.map((s) => `${s.position.x.toFixed(2)},${s.position.z.toFixed(2)}`)
    );
    expect(coords.size).toBe(3);

    const andiSeat = scene.seats.find((s) => s.student.id === "1");
    expect(andiSeat?.status).toBe("terkunci");
    expect(andiSeat?.progressRatio).toBe(0.5);
  });
});

describe("evaluateScheduleAlert", () => {
  it("mendeteksi fase pre_start (T-1 menit), live, dan closing_soon (<=5 menit)", () => {
    const startIso = "2026-12-02T01:00:00Z";
    const endIso = "2026-12-02T03:00:00Z";
    const schedules = [
      {
        exam_id: 13,
        mulai: startIso,
        selesai: endIso,
        kelasName: "X Geologi",
        examTitle: "PJOK",
        token: "4DENAQ",
      },
      {
        exam_id: 13,
        mulai: startIso,
        selesai: endIso,
        kelasName: "X ATPH",
        examTitle: "PJOK",
        token: "4DENAQ",
      },
    ];

    const tMinus45s = new Date("2026-12-02T00:59:15Z").getTime();
    const pre = evaluateScheduleAlert({ schedules, nowMs: tMinus45s });
    expect(pre?.phase).toBe("pre_start");
    expect(pre?.secondsToStart).toBe(45);
    expect(pre?.kelasNames).toEqual(["X Geologi", "X ATPH"]);

    const duringLive = new Date("2026-12-02T01:30:00Z").getTime();
    expect(evaluateScheduleAlert({ schedules, nowMs: duringLive })?.phase).toBe("live");

    const closing = new Date("2026-12-02T02:56:00Z").getTime();
    expect(evaluateScheduleAlert({ schedules, nowMs: closing })?.phase).toBe("closing_soon");
  });

  it("memformat durasi singkat dengan benar", () => {
    expect(formatShortDuration(59)).toBe("00:59");
    expect(formatShortDuration(3665)).toBe("1j 01m");
  });

  it("memetakan seragam pengawas ASN sesuai hari Senin-Jumat", () => {
    // 2026-11-30 = Senin, 2026-12-01 = Selasa, 2026-12-02 = Rabu, 2026-12-03 = Kamis, 2026-12-04 = Jumat
    expect(getAsnProctorUniform(new Date(2026, 10, 30)).kind).toBe("keki");
    expect(getAsnProctorUniform(new Date(2026, 11, 1)).kind).toBe("keki");
    expect(getAsnProctorUniform(new Date(2026, 11, 2)).kind).toBe("putih_hitam");
    expect(getAsnProctorUniform(new Date(2026, 11, 3)).kind).toBe("batik");
    expect(getAsnProctorUniform(new Date(2026, 11, 4)).kind).toBe("sepakbola");
    expect(getAsnProctorUniform(new Date(2026, 11, 5)).kind).toBe("batik");
  });

  it("membedakan jenis kelamin siswa dari gender eksplisit maupun nama Indonesia", () => {
    expect(inferStudentGender("Najwa Ramadhani")).toBe("P");
    expect(inferStudentGender("Siti Aisyah Putri")).toBe("P");
    expect(inferStudentGender("Bella mamuaya")).toBe("P");
    expect(inferStudentGender("Ardila mokodongan")).toBe("P");
    expect(inferStudentGender("Berlian Kalisa Pasambuna")).toBe("P");
    expect(inferStudentGender("Navzia Kohongia")).toBe("P");
    expect(inferStudentGender("Ratu barani rachel machmud")).toBe("P");
    expect(inferStudentGender("Rifki Pratama")).toBe("L");
    expect(inferStudentGender("CARLOS CHRISTIAN SUGIANTO")).toBe("L");
    expect(inferStudentGender("Haris Mokodompit")).toBe("L");
    expect(inferStudentGender("viecel yohanes tandayu")).toBe("L");
    expect(inferStudentGender("Siswa A", "P")).toBe("P");
    expect(inferStudentGender("Siswa B", "L")).toBe("L");
  });

  it("menonaktifkan hijab untuk siswi yang terdaftar mengikuti ujian Agama Kristen", () => {
    expect(
      isNonIslamicReligionExam("PAK - UAS 2026", "Pendidikan Agama Kristen")
    ).toBe(true);
    expect(
      isNonIslamicReligionExam(
        "PAS Agama Islam Semua Jurusan",
        "Pendidikan Agama Islam"
      )
    ).toBe(false);
    expect(isNonIslamicReligionExam("PAS Matematika", "Matematika")).toBe(false);

    const pakStudents = new Set(["bella-id", "ardila-id"]);
    expect(
      shouldStudentWearHijab({
        gender: "P",
        studentId: "bella-id",
        nonHijabStudentIds: pakStudents,
      })
    ).toBe(false);
    expect(
      shouldStudentWearHijab({
        gender: "P",
        studentId: "ardila-id",
        nonHijabStudentIds: pakStudents,
      })
    ).toBe(false);
    expect(
      shouldStudentWearHijab({
        gender: "P",
        studentId: "najwa-id",
        nonHijabStudentIds: pakStudents,
      })
    ).toBe(true);
    expect(
      shouldStudentWearHijab({
        gender: "P",
        studentId: "najwa-id",
        isNonIslamicExam: true,
      })
    ).toBe(false);
    expect(
      shouldStudentWearHijab({
        gender: "L",
        studentId: "carlos-id",
      })
    ).toBe(false);
  });

  it("memprioritaskan siswa terkunci dan pelanggaran terbaru untuk langsung dihampiri pengawas", () => {
    const nowMs = new Date("2026-12-02T09:00:00Z").getTime();
    const students = [
      makeStudent("s1", "Najwa Ramadhani", 1, "X RPL"),
      makeStudent("s2", "Rifki Pratama", 1, "X RPL"),
      makeStudent("s3", "Siti Aisyah", 1, "X RPL"),
    ];
    const attempts: MonitoringAttemptLite[] = [
      {
        id: 1,
        exam_id: 10,
        student_id: "s1",
        mulai: new Date(nowMs - 10 * 60000).toISOString(),
        selesai: null,
        status: "mengerjakan",
        nilai: null,
        nilai_sementara: null,
        extra_minutes: 0,
        pelanggaran_count: 1,
        is_locked: false,
        question_order: [1, 2, 3],
        last_active_at: new Date(nowMs - 15000).toISOString(),
      },
      {
        id: 2,
        exam_id: 10,
        student_id: "s2",
        mulai: new Date(nowMs - 10 * 60000).toISOString(),
        selesai: null,
        status: "mengerjakan",
        nilai: null,
        nilai_sementara: null,
        extra_minutes: 0,
        pelanggaran_count: 3,
        is_locked: true,
        question_order: [1, 2, 3],
        last_active_at: new Date(nowMs - 15000).toISOString(),
      },
      {
        id: 3,
        exam_id: 10,
        student_id: "s3",
        mulai: new Date(nowMs - 10 * 60000).toISOString(),
        selesai: null,
        status: "mengerjakan",
        nilai: null,
        nilai_sementara: null,
        extra_minutes: 0,
        pelanggaran_count: 0,
        is_locked: false,
        question_order: [1, 2, 3],
        last_active_at: new Date(nowMs - 5 * 60000).toISOString(),
      },
    ];
    const logs = [
      {
        id: 101,
        attempt_id: 1,
        jenis: "pindah_tab" as const,
        waktu: new Date(nowMs - 30000).toISOString(),
      },
    ];

    const scene = buildMonitoring3DSceneData({
      students,
      attempts,
      answerCounts: {},
      logs,
      fallbackTotalQuestions: 3,
      nowMs,
    });
    const zone = scene.zones[0];

    // Siswa terkunci (Rifki) menjadi prioritas #1
    const firstTarget = pickZoneProctorAlertTarget(zone, scene.seats, nowMs);
    expect(firstTarget?.studentId).toBe("s2");
    expect(firstTarget?.priority).toBe("terkunci");

    // Jika tidak ada yang terkunci, pelanggaran terbaru (Najwa) menjadi prioritas #2
    const withoutLocked = scene.seats.filter((s) => s.student.id !== "s2");
    const secondTarget = pickZoneProctorAlertTarget(zone, withoutLocked, nowMs);
    expect(secondTarget?.studentId).toBe("s1");
    expect(secondTarget?.priority).toBe("pelanggaran");

    // Jika hanya tersisa siswa idle (Siti), menjadi prioritas #3
    const onlyIdle = scene.seats.filter((s) => s.student.id === "s3");
    const thirdTarget = pickZoneProctorAlertTarget(zone, onlyIdle, nowMs);
    expect(thirdTarget?.studentId).toBe("s3");
    expect(thirdTarget?.priority).toBe("idle");

    // Rute patroli 5 menit & jalur aman selalu berakhir di tujuan
    expect(PROCTOR_PATROL_INTERVAL_MS).toBe(300000);
    const patrol = buildZonePatrolWaypoints(zone);
    const home = getProctorHomePosition(zone);
    expect(patrol.length).toBeGreaterThanOrEqual(8);
    expect(patrol[patrol.length - 1]).toEqual(home);

    const safePath = buildProctorSafePath(zone, home, {
      x: firstTarget!.inspectX,
      z: firstTarget!.inspectZ,
    });
    expect(safePath[safePath.length - 1]).toEqual({
      x: firstTarget!.inspectX,
      z: firstTarget!.inspectZ,
    });
  });

  it("memilih target sorot kamera otomatis acak, memprioritaskan terkunci, dan tidak mengulang siswa sama", () => {
    const nowMs = new Date("2026-12-03T08:00:00Z").getTime();
    const students = [
      makeStudent("s1", "Andini Rahmawati", 1, "X Geologi"),
      makeStudent("s2", "Bella Mamuaya", 1, "X Geologi"),
      makeStudent("s3", "Rifki Pratama", 1, "X Geologi"),
    ];
    const scene = buildMonitoring3DSceneData({
      students,
      attempts: [],
      answerCounts: {},
      logs: [],
      fallbackTotalQuestions: 10,
      nowMs,
    });

    expect(AUTO_TOUR_INTERVAL_MS).toBe(7000);
    expect(
      pickNextAutoTourTarget({ seats: [], lastStudentId: null, stepCount: 0 })
    ).toBeNull();

    // Tidak mengulang siswa s1 berturut-turut
    const pick1 = pickNextAutoTourTarget({
      seats: scene.seats,
      lastStudentId: "s1",
      stepCount: 1,
      random: () => 0,
    });
    expect(pick1?.kind).toBe("student");
    if (pick1?.kind === "student") {
      expect(pick1.seat.student.id).not.toBe("s1");
    }

    // Langkah ke-5 kembali ke tampilan overview penuh kelas
    const pickOverview = pickNextAutoTourTarget({
      seats: scene.seats,
      lastStudentId: "s2",
      stepCount: 5,
      random: () => 0.5,
    });
    expect(pickOverview).toEqual({ kind: "overview" });

    // Jika ada siswa terkunci, diprioritaskan
    const withLocked = scene.seats.map((s) =>
      s.student.id === "s3" ? { ...s, status: "terkunci" as const } : s
    );
    const pickLocked = pickNextAutoTourTarget({
      seats: withLocked,
      lastStudentId: "s1",
      stepCount: 2,
      random: () => 0.1,
    });
    expect(pickLocked?.kind).toBe("student");
    if (pickLocked?.kind === "student") {
      expect(pickLocked.seat.student.id).toBe("s3");
    }
  });
});
