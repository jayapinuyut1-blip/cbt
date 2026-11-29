import type { ReactNode } from "react";

interface DashboardHeroProps {
  /** Label ringkas peran / konteks di atas judul (mis. "Portal Siswa", "Ruang Guru") */
  eyebrow: string;
  /** Judul utama atau sapaan pengguna */
  title: string;
  /** Deskripsi singkat di bawah judul */
  description: string;
  /** Inisial atau avatar untuk tampilan profil ringkas */
  avatarInitial?: string;
  /** Chip metadata nyata (mis. kelas, NIP/NISN, tahun ajaran, atau mapel) */
  badges?: ReactNode;
  /** Tombol aksi utama/sekunder di sisi kanan hero (desktop) atau bawah hero (mobile) */
  actions?: ReactNode;
  /** Kartu ringkasan melayang yang menumpuk tepat di tepi bawah lengkungan hero */
  floatingContent?: ReactNode;
}

/**
 * Tajuk beranda pengguna dengan gradien tema aktif (--cbt-header-bg),
 * siluet lengkung halus yang seragam dengan halaman Login, dan slot kartu melayang.
 */
export default function DashboardHero({
  eyebrow,
  title,
  description,
  avatarInitial,
  badges,
  actions,
  floatingContent,
}: DashboardHeroProps) {
  return (
    <section className="relative">
      {/* Banner Gradien Utama */}
      <div
        className={`cbt-hero-gradient text-white rounded-3xl border border-white/10 shadow-sm px-5 pt-5 sm:px-7 sm:pt-7 ${
          floatingContent ? "pb-14 sm:pb-16" : "pb-6 sm:pb-7"
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
            {avatarInitial && (
              <div
                aria-hidden="true"
                className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/14 border border-white/25 text-white font-bold text-lg sm:text-xl flex items-center justify-center shrink-0"
              >
                {avatarInitial}
              </div>
            )}
            <div className="min-w-0 space-y-1.5">
              <div className="text-xs font-semibold cbt-hero-accent-text tracking-wide">
                {eyebrow}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-white leading-tight break-words">
                {title}
              </h1>
              <p className="text-xs sm:text-sm text-white/80 max-w-2xl leading-relaxed">
                {description}
              </p>
              {badges && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {badges}
                </div>
              )}
            </div>
          </div>

          {actions && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {actions}
            </div>
          )}
        </div>
      </div>

      {/* Kartu Ringkasan Melayang Menumpuk Tepi Bawah Hero */}
      {floatingContent && (
        <div className="relative z-10 -mt-9 sm:-mt-10 px-2.5 sm:px-5">
          {floatingContent}
        </div>
      )}
    </section>
  );
}
