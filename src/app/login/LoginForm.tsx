"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  GraduationCap,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  Megaphone,
  ShieldCheck,
} from "lucide-react";
import { getThemeMeta } from "@/lib/themes";
import type { SchoolSettings } from "@/types/cbt";

export default function LoginForm({
  settings,
  initialError,
}: {
  settings: SchoolSettings;
  initialError: string;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);

  useEffect(() => {
    const meta = getThemeMeta(settings.tema);
    document.documentElement.dataset.theme = meta.id;
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", meta.themeColor);
  }, [settings.tema]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal masuk.");
        setLoading(false);
        return;
      }
      router.push(data.redirectTo || "/");
      router.refresh();
    } catch {
      setError("Koneksi ke server terganggu. Coba lagi.");
      setLoading(false);
    }
  }

  return (
    <main className="min-h-[100dvh] cbt-canvas relative flex flex-col items-center w-full overflow-x-clip">
      {/* Latar Gradien Lengkung Atas (mengikuti gradien tema CBT aktif) */}
      <div
        aria-hidden="true"
        className="cbt-hero-curve absolute top-0 inset-x-0 h-[44vh] min-h-[290px] max-h-[380px] z-0"
      />

      {/* Kontainer Utama */}
      <div className="relative z-10 w-full max-w-[440px] px-4 sm:px-6 pt-10 sm:pt-14 md:pt-[9vh] pb-10 flex flex-col items-center">
        {/* Identitas Sekolah di Atas Kartu */}
        <div className="flex flex-col items-center text-center mb-6 sm:mb-8">
          {settings.logo ? (
            <div className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-2xl bg-white/95 border border-white/40 p-2 flex items-center justify-center mb-3.5 shadow-sm">
              <img
                src={settings.logo}
                alt={`Logo ${settings.nama_sekolah}`}
                width={56}
                height={56}
                fetchPriority="high"
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-2xl bg-white/12 border border-white/20 flex items-center justify-center mb-3.5">
              <GraduationCap
                className="w-8 h-8 sm:w-9 sm:h-9 cbt-hero-accent-text"
                aria-hidden="true"
              />
            </div>
          )}
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight leading-snug">
            {settings.nama_sekolah}
          </h1>
          <p className="text-xs sm:text-sm text-white/80 mt-1">
            Silakan masuk ke akun CBT Anda
          </p>
        </div>

        {/* Kartu Login Melayang (1 permukaan elevasi utama sesuai R-12) */}
        <div className="w-full cbt-auth-card rounded-[24px] p-5 sm:p-8 shadow-xl border border-slate-200/85 flex flex-col">
          {settings.pengumuman_login?.trim() && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm flex items-start gap-2.5">
              <Megaphone
                className="w-4 h-4 text-amber-700 mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <div className="whitespace-pre-wrap leading-relaxed">
                {settings.pengumuman_login.trim()}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm flex items-start gap-2.5"
            >
              <AlertCircle
                className="w-4 h-4 text-red-600 mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs sm:text-sm font-semibold text-slate-800 mb-1.5 px-0.5"
              >
                NISN / NIP
              </label>
              <div className="relative">
                <User
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="login-username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan NISN atau NIP"
                  className="w-full h-12 sm:h-[50px] pl-10 pr-3.5 rounded-xl bg-slate-50/90 border border-slate-200 text-base sm:text-sm text-slate-900 placeholder:text-slate-500 focus:bg-white focus:border-[var(--cbt-accent)] transition"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs sm:text-sm font-semibold text-slate-800 mb-1.5 px-0.5"
              >
                Kata Sandi
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  type={showPwd ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="w-full h-12 sm:h-[50px] pl-10 pr-12 rounded-xl bg-slate-50/90 border border-slate-200 text-base sm:text-sm text-slate-900 placeholder:text-slate-500 focus:bg-white focus:border-[var(--cbt-accent)] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(!showPwd)}
                  aria-label={
                    showPwd ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
                  }
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition"
                >
                  {showPwd ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] sm:min-h-[52px] px-5 py-3 cbt-btn-primary disabled:opacity-60 font-bold rounded-2xl text-sm sm:text-[15px] shadow-md transition flex items-center justify-center gap-2"
              >
                {loading ? "Memverifikasi..." : "Masuk Sekarang"}
              </button>
            </div>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-200/80 text-center text-xs text-slate-600 leading-relaxed">
            Gunakan NISN / NIP dari kartu login ujian. Jika lupa kata sandi, hubungi pengawas atau admin CBT.
          </div>
        </div>

        {/* Penanda Identitas Bawah */}
        <div className="mt-7 inline-flex items-center gap-2 px-4 py-1.5 rounded-full cbt-hero-gradient text-white text-xs font-semibold shadow-xs">
          <ShieldCheck
            className="w-3.5 h-3.5 cbt-hero-accent-text shrink-0"
            aria-hidden="true"
          />
          <span>CBT Resmi Sekolah</span>
        </div>
      </div>
    </main>
  );
}
