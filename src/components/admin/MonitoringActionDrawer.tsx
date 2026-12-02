"use client";

import { formatDateTime } from "@/lib/format";
import {
  SEAT_STATUS_META,
  type MonitoringSeatNode,
} from "@/lib/monitoring-3d";
import {
  Ban,
  CheckCircle,
  CheckSquare,
  Clock,
  RefreshCw,
  Trash2,
  Unlock,
  X,
} from "lucide-react";

interface MonitoringActionDrawerProps {
  seat: MonitoringSeatNode;
  onClose: () => void;
  onAction: (
    payload: Record<string, unknown>,
    confirmMsg?: string,
    successMsg?: string
  ) => Promise<void>;
}

/**
 * Panel inspeksi detail & tombol aksi pengawas saat sebuah meja siswa diklik di scene 3D.
 */
export default function MonitoringActionDrawer({
  seat,
  onClose,
  onAction,
}: MonitoringActionDrawerProps) {
  const { student, attempt, status, answeredCount, totalQuestions, violationCount, logs } =
    seat;
  const meta = SEAT_STATUS_META[status];
  const pct =
    totalQuestions > 0
      ? Math.min(100, Math.round((answeredCount / totalQuestions) * 100))
      : 0;

  return (
    <aside
      aria-label={`Detail peserta ${student.nama}`}
      className="cbt-surface rounded-2xl border shadow-lg p-4 space-y-4 w-full lg:w-80 xl:w-96 max-h-[75dvh] overflow-y-auto"
    >
      {/* Header Siswa */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${meta.badgeBg} ${meta.badgeText}`}
            >
              {meta.label}
            </span>
            {attempt && (attempt.attempt_ke || 1) > 1 && (
              <span
                className="px-2 py-0.5 text-[11px] font-semibold rounded-full border"
                style={{
                  backgroundColor: "var(--cbt-accent-soft)",
                  color: "var(--cbt-accent)",
                  borderColor: "var(--cbt-nav-active-ring)",
                }}
              >
                Remedial #{(attempt.attempt_ke || 2) - 1}
              </span>
            )}
            {student.is_blocked && (
              <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-red-100 text-red-800">
                Akun Diblokir
              </span>
            )}
          </div>
          <h2 className="font-bold text-base mt-1.5 break-words">
            {student.nama}
          </h2>
          <p className="text-xs" style={{ color: "var(--cbt-muted)" }}>
            <span className="font-mono">{student.username}</span> •{" "}
            {seat.kelasName}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel peserta"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Ringkasan Progres */}
      <div className="p-3 rounded-xl cbt-surface-subtle border space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium" style={{ color: "var(--cbt-muted)" }}>
            Progres Jawaban
          </span>
          <span className="font-bold">
            {attempt ? `${answeredCount}/${totalQuestions || "?"} (${pct}%)` : "-"}
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${attempt ? pct : 0}%`,
              backgroundColor:
                status === "terkunci"
                  ? "#e11d48"
                  : status === "idle"
                  ? "#d97706"
                  : status === "selesai"
                  ? "#059669"
                  : "var(--cbt-accent)",
            }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 pt-1">
          <div>
            Aktif Terakhir:{" "}
            <strong className="text-slate-800">
              {attempt ? formatDateTime(attempt.last_active_at) : "-"}
            </strong>
          </div>
          <div className="text-right">
            Pelanggaran:{" "}
            <strong
              className={
                violationCount > 0 ? "text-rose-700" : "text-slate-800"
              }
            >
              {violationCount}x
            </strong>
          </div>
        </div>
        {attempt && attempt.extra_minutes > 0 && (
          <div className="text-[11px] font-semibold text-amber-800">
            Tambahan waktu aktif: +{attempt.extra_minutes} menit
          </div>
        )}
        {attempt?.locked_reason && status === "terkunci" && (
          <div className="text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 font-medium">
            Alasan kunci: {attempt.locked_reason}
          </div>
        )}
      </div>

      {/* Tombol Aksi Pengawas */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-700">Tindakan Pengawas</div>
        <div className="grid grid-cols-2 gap-2">
          {attempt?.status === "mengerjakan" && attempt.is_locked && (
            <button
              type="button"
              onClick={() =>
                onAction(
                  { action: "unlock_attempt", attempt_id: attempt.id },
                  `Buka kunci layar ujian untuk ${student.nama}? (Hitungan pelanggaran direset ke 0)`,
                  `Layar ${student.nama} telah dibuka kembali.`
                )
              }
              className="col-span-2 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer shadow-xs"
            >
              <Unlock className="w-4 h-4" aria-hidden="true" />
              <span>Buka Kunci Layar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              onAction(
                {
                  action: "reset_login",
                  student_id: student.id,
                  attempt_id: attempt?.id,
                },
                `Reset sesi login ${student.nama}? (Jawaban tersimpan tetap aman)`
              )
            }
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition hover:opacity-90"
            style={{
              backgroundColor: "var(--cbt-accent-soft)",
              color: "var(--cbt-accent)",
              borderColor: "var(--cbt-nav-active-ring)",
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Login</span>
          </button>

          {attempt?.status === "mengerjakan" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const m = prompt("Tambah waktu berapa menit?", "10");
                  if (m && Number(m) > 0) {
                    onAction({
                      action: "add_time",
                      attempt_id: attempt.id,
                      minutes: Number(m),
                    });
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>+Tambah Waktu</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction(
                    { action: "force_finish", attempt_id: attempt.id },
                    `Paksa selesai ujian untuk ${student.nama}?`
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Paksa Selesai</span>
              </button>
            </>
          )}

          {attempt && attempt.status !== "mengerjakan" && (
            <button
              type="button"
              onClick={() => {
                const m = prompt(
                  `Buka kembali ujian untuk ${student.nama}? Tambah waktu berapa menit?`,
                  "30"
                );
                if (m && Number(m) > 0) {
                  onAction({
                    action: "reopen_attempt",
                    attempt_id: attempt.id,
                    minutes: Number(m),
                  });
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition hover:opacity-90"
              style={{
                backgroundColor: "var(--cbt-accent-soft)",
                color: "var(--cbt-accent)",
                borderColor: "var(--cbt-nav-active-ring)",
              }}
            >
              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Buka Lagi</span>
            </button>
          )}

          {attempt && (
            <button
              type="button"
              onClick={() =>
                onAction(
                  {
                    action: "reset_attempt_total",
                    attempt_id: attempt.id,
                    student_id: student.id,
                  },
                  `PERINGATAN: Hapus percobaan & seluruh jawaban ${student.nama} agar siswa mengulang dari NOL?`,
                  `Percobaan ${student.nama} berhasil direset ulang dari nol.`
                )
              }
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Ulang</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              onAction({
                action: "toggle_block",
                student_id: student.id,
                is_blocked: !student.is_blocked,
              })
            }
            className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              student.is_blocked
                ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800"
                : "bg-slate-100 hover:bg-slate-200 text-slate-800"
            }`}
          >
            {student.is_blocked ? (
              <>
                <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Buka Blokir</span>
              </>
            ) : (
              <>
                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Blokir Akun</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Riwayat Log Terbaru Siswa Ini */}
      {logs.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-200/80">
          <div className="text-xs font-bold text-slate-700">
            Log Pelanggaran & Aktivitas ({logs.length})
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 text-xs">
            {logs.slice(0, 12).map((l) => (
              <div
                key={l.id}
                className="py-1.5 flex items-center justify-between gap-2"
              >
                <span className="text-slate-800 font-medium">
                  {l.jenis === "pindah_tab"
                    ? "Pindah Tab / Aplikasi"
                    : l.jenis === "keluar_layar_penuh"
                    ? "Keluar Layar Penuh"
                    : l.jenis === "split_screen"
                    ? "Split-Screen"
                    : l.jenis === "copy_paste"
                    ? "Copy / Paste"
                    : l.jenis === "buka_kunci"
                    ? "Kunci Dibuka Pengawas"
                    : "Reset Login"}
                </span>
                <span className="text-[11px] text-slate-600 shrink-0">
                  {formatDateTime(l.waktu)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
