import { describe, expect, it } from "vitest";
import {
  buildLatestAttemptMap,
  buildMonitoring3DSceneData,
  classifyMonitoringSeatStatus,
  evaluateScheduleAlert,
  formatShortDuration,
  IDLE_THRESHOLD_MS,
  MONITORING_3D_THEMES,
  normalizeMonitoring3DTheme,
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

  it("memvalidasi dan menormalkan pilihan tema ruang 3D", () => {
    expect(MONITORING_3D_THEMES).toHaveLength(4);
    expect(normalizeMonitoring3DTheme("lab_kayu")).toBe("lab_kayu");
    expect(normalizeMonitoring3DTheme("command_dark")).toBe("command_dark");
    expect(normalizeMonitoring3DTheme("unknown")).toBe("kelas");
    expect(normalizeMonitoring3DTheme(null)).toBe("kelas");
  });
});
