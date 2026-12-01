/**
 * Generator notifikasi suara ringan untuk Posko / Pengawas CBT menggunakan Web Audio API.
 * Tidak membutuhkan file audio eksternal dan aman bila browser memblokir AudioContext.
 */

export type ProctorSoundEvent =
  | "test_ping"
  | "pre_start"
  | "exam_open"
  | "student_locked"
  | "closing_soon"
  | "all_done";

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = "sine"
) {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Mengaktifkan AudioContext dari interaksi klik tombol pengguna dan membunyikan nada uji singkat.
 */
export function unlockAndTestProctorAudio(): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    playProctorSound("test_ping");
    return true;
  } catch {
    return false;
  }
}

export function playProctorSound(event: ProctorSoundEvent): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    switch (event) {
      case "test_ping":
        scheduleTone(ctx, 660, 0, 0.16, 0.14, "sine");
        scheduleTone(ctx, 880, 0.11, 0.22, 0.14, "sine");
        break;
      case "pre_start":
        // Chime 3 nada pengingat T-1 menit sebelum ujian dibuka
        scheduleTone(ctx, 523.25, 0, 0.22, 0.18, "triangle");
        scheduleTone(ctx, 659.25, 0.18, 0.22, 0.18, "triangle");
        scheduleTone(ctx, 783.99, 0.36, 0.4, 0.2, "triangle");
        break;
      case "exam_open":
        // Lonceng konfirmasi ujian resmi dibuka
        scheduleTone(ctx, 587.33, 0, 0.2, 0.18, "sine");
        scheduleTone(ctx, 880.0, 0.16, 0.45, 0.2, "sine");
        break;
      case "student_locked":
        // Nada peringatan tegas singkat ketika ada peserta baru TERKUNCI
        scheduleTone(ctx, 440, 0, 0.16, 0.2, "square");
        scheduleTone(ctx, 349.23, 0.18, 0.24, 0.2, "square");
        break;
      case "closing_soon":
        // Pengingat halus 5 menit sebelum ujian selesai
        scheduleTone(ctx, 659.25, 0, 0.22, 0.16, "triangle");
        scheduleTone(ctx, 523.25, 0.2, 0.32, 0.16, "triangle");
        break;
      case "all_done":
        // Nada selebrasi lembut saat 100% peserta selesai
        scheduleTone(ctx, 523.25, 0, 0.16, 0.15, "sine");
        scheduleTone(ctx, 659.25, 0.12, 0.16, 0.15, "sine");
        scheduleTone(ctx, 783.99, 0.24, 0.18, 0.15, "sine");
        scheduleTone(ctx, 1046.5, 0.38, 0.38, 0.18, "sine");
        break;
    }
  } catch {
    // Abaikan error Web Audio pada lingkungan headless/terbatas
  }
}
