import Link from "next/link";
import { createServerSupabase } from "@/lib/supabase/server";
import { getCurrentUserProfile } from "@/lib/server-auth";
import DashboardHero from "@/components/DashboardHero";
import {
  Users,
  BookOpen,
  FileText,
  CalendarClock,
  Activity,
  Download,
  Palette,
} from "lucide-react";

export default async function AdminDashboardPage() {
  const supabase = await createServerSupabase();
  const { profile } = await getCurrentUserProfile();

  const [
    { count: siswaCount },
    { count: guruCount },
    { count: kelasCount },
    { count: soalCount },
    { count: ujianCount },
    { count: activeAttempts },
    { data: activeYear },
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "siswa")
      .eq("aktif", true),
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "guru")
      .eq("aktif", true),
    supabase.from("classes").select("id", { count: "exact", head: true }),
    supabase.from("questions").select("id", { count: "exact", head: true }),
    supabase.from("exams").select("id", { count: "exact", head: true }),
    supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("status", "mengerjakan"),
    supabase
      .from("academic_years")
      .select("nama")
      .eq("aktif", true)
      .maybeSingle(),
  ]);

  const activeCount = activeAttempts || 0;
  const adminName = profile?.nama || "Admin CBT";
  const initial = adminName.trim().charAt(0).toUpperCase();

  const schoolMetrics = [
    { label: "Siswa Aktif", value: siswaCount || 0, icon: Users },
    { label: "Guru Aktif", value: guruCount || 0, icon: Users },
    { label: "Kelas", value: kelasCount || 0, icon: BookOpen },
    { label: "Bank Soal", value: soalCount || 0, icon: FileText },
    { label: "Paket Ujian", value: ujianCount || 0, icon: CalendarClock },
  ];

  return (
    <div className="space-y-6">
      <DashboardHero
        eyebrow="Panel Administrator CBT"
        title={`Selamat Datang, ${adminName}`}
        description="Pantau pelaksanaan ujian berjalan, kelola jadwal sesi, akun peserta, dan arsip nilai sekolah."
        avatarInitial={initial}
        badges={
          <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-white text-[11px] font-semibold">
            Tahun Ajaran: {activeYear?.nama || "Belum diatur"}
          </span>
        }
        actions={
          <>
            <Link
              href="/admin/monitoring"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-sm font-bold shadow-xs transition w-full sm:w-auto"
            >
              <Activity className="w-4 h-4" aria-hidden="true" />
              <span>Buka Monitoring</span>
            </Link>
            <a
              href="/api/admin/backup"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-semibold transition w-full sm:w-auto"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Backup (.sql)</span>
            </a>
          </>
        }
        floatingContent={
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-md p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: "var(--cbt-accent-soft)",
                  color: "var(--cbt-accent)",
                }}
              >
                <Activity className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-600">
                  Sedang Mengerjakan Ujian Saat Ini
                </div>
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 leading-tight mt-0.5">
                  {activeCount}{" "}
                  <span className="text-xs sm:text-sm font-medium text-slate-600">
                    peserta aktif
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Buka kunci layar terkunci, reset login, atau tambah waktu peserta langsung dari Monitoring.
                </p>
              </div>
            </div>
            <Link
              href="/admin/monitoring"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 cbt-btn-primary rounded-xl text-xs sm:text-sm font-semibold shrink-0 transition"
            >
              <span>Pantau Sekarang</span>
            </Link>
          </div>
        }
      />

      {/* Ringkasan Data Sekolah (Palet Netral, Tanpa Warna Pelangi) */}
      <section aria-label="Ringkasan data sekolah" className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-800 px-0.5">
          Ringkasan Data Sekolah
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {schoolMetrics.map((m) => {
            const Icon = m.icon;
            return (
              <div
                key={m.label}
                className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-slate-600">
                  <span className="text-xs font-medium">{m.label}</span>
                  <Icon className="w-4 h-4 opacity-75" aria-hidden="true" />
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {m.value}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pintasan Operasional Harian (Komposisi Variatif 5-4-3) */}
      <section aria-label="Pintasan operasional" className="grid lg:grid-cols-12 gap-4">
        <Link
          href="/admin/jadwal"
          className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5 hover:border-[var(--cbt-accent)] transition flex flex-col justify-between gap-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold">
              <CalendarClock
                className="w-4 h-4"
                style={{ color: "var(--cbt-accent)" }}
                aria-hidden="true"
              />
              <span>Jadwal, Token &amp; Berita Acara</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Atur sesi kelas (Jam II / Jam III), perbarui token 6 karakter, kelola susulan per siswa, dan cetak daftar hadir serta berita acara ujian.
            </p>
          </div>
          <span
            className="text-xs font-semibold"
            style={{ color: "var(--cbt-accent)" }}
          >
            Kelola jadwal ujian
          </span>
        </Link>

        <Link
          href="/admin/pengguna"
          className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/90 p-5 hover:border-[var(--cbt-accent)] transition flex flex-col justify-between gap-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold">
              <Users
                className="w-4 h-4"
                style={{ color: "var(--cbt-accent)" }}
                aria-hidden="true"
              />
              <span>Siswa, Guru &amp; Kartu Login</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Impor akun dari Excel, atur mapel ampu guru, kelola kenaikan kelas, dan cetak kartu login peserta.
            </p>
          </div>
          <span
            className="text-xs font-semibold"
            style={{ color: "var(--cbt-accent)" }}
          >
            Buka daftar pengguna
          </span>
        </Link>

        <Link
          href="/admin/pengaturan"
          className="lg:col-span-3 bg-white rounded-2xl border border-slate-200/90 p-5 hover:border-[var(--cbt-accent)] transition flex flex-col justify-between gap-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold">
              <Palette
                className="w-4 h-4"
                style={{ color: "var(--cbt-accent)" }}
                aria-hidden="true"
              />
              <span>Identitas &amp; Tema</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Ubah logo sekolah, banner pengumuman login, dan tema tampilan Mobile maupun Desktop.
            </p>
          </div>
          <span
            className="text-xs font-semibold"
            style={{ color: "var(--cbt-accent)" }}
          >
            Atur tampilan
          </span>
        </Link>
      </section>
    </div>
  );
}
