"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { compressImageFile } from "@/lib/image";
import { questionTypeLabel } from "@/lib/format";
import {
  DEFAULT_QUESTION_GROUP,
  isMissingKelompokColumnError,
  normalizeQuestionGroup,
} from "@/lib/question-groups";
import {
  WORD_IMPORT_SAMPLE_TEXT,
  parseDocxArrayBuffer,
  type ParsedWordQuestion,
} from "@/lib/question-word";
import MathText from "@/components/MathText";
import {
  AlertCircle,
  Check,
  Copy,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  X,
} from "lucide-react";

const LETTERS = ["A", "B", "C", "D", "E"] as const;

interface PreviewWordItem extends ParsedWordQuestion {
  uid: string;
  selected: boolean;
  previewImageUrl: string | null;
}

interface WordImportModalProps {
  subjectId: number;
  userId: string | null;
  defaultGroup?: string;
  existingGroups?: string[];
  onClose: () => void;
  onImported: (savedCount: number, groupLabel: string | null) => void;
}

export default function WordImportModal({
  subjectId,
  userId,
  defaultGroup = "",
  existingGroups = [],
  onClose,
  onImported,
}: WordImportModalProps) {
  const supabase = createClient();
  const [fileName, setFileName] = useState("");
  const [fallbackGroup, setFallbackGroup] = useState(defaultGroup);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState("");
  const [globalWarnings, setGlobalWarnings] = useState<string[]>([]);
  const [items, setItems] = useState<PreviewWordItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState("");
  const [showGuide, setShowGuide] = useState(false);
  const [copiedSample, setCopiedSample] = useState(false);

  // Tutup modal dengan tombol Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  // Bersihkan object URL preview gambar saat daftar berubah / modal ditutup
  useEffect(() => {
    return () => {
      items.forEach((item) => {
        if (item.previewImageUrl) URL.revokeObjectURL(item.previewImageUrl);
      });
    };
  }, [items]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setParsing(true);
    setParseError("");
    setGlobalWarnings([]);
    try {
      const buf = await file.arrayBuffer();
      const result = await parseDocxArrayBuffer(buf);

      // Bersihkan URL lama sebelum set state baru
      items.forEach((it) => {
        if (it.previewImageUrl) URL.revokeObjectURL(it.previewImageUrl);
      });

      const previewItems: PreviewWordItem[] = result.questions.map((q, idx) => {
        let previewImageUrl: string | null = null;
        if (q.image) {
          const blob = new Blob([new Uint8Array(q.image.bytes)], {
            type: q.image.mimeType,
          });
          previewImageUrl = URL.createObjectURL(blob);
        }
        return {
          ...q,
          uid: `w-${Date.now()}-${idx}`,
          selected: true,
          previewImageUrl,
        };
      });

      setFileName(file.name);
      setItems(previewItems);
      setGlobalWarnings(result.warnings);

      if (!fallbackGroup.trim()) {
        const cleanedFileBase = file.name
          .replace(/\.docx$/i, "")
          .replace(/[_-]+/g, " ")
          .trim()
          .slice(0, 60);
        if (cleanedFileBase) setFallbackGroup(cleanedFileBase);
      }
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : "Gagal membaca dokumen Word (.docx)."
      );
      setItems([]);
    } finally {
      setParsing(false);
      e.target.value = "";
    }
  }

  function toggleItemSelected(uid: string) {
    setItems((prev) =>
      prev.map((it) => (it.uid === uid ? { ...it, selected: !it.selected } : it))
    );
  }

  function removeItem(uid: string) {
    setItems((prev) => {
      const target = prev.find((it) => it.uid === uid);
      if (target?.previewImageUrl) URL.revokeObjectURL(target.previewImageUrl);
      return prev.filter((it) => it.uid !== uid);
    });
  }

  function setPgCorrectOption(uid: string, optIndex: number) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.uid !== uid) return it;
        const nextOptions = it.options.map((o, idx) => ({
          ...o,
          benar: idx === optIndex,
        }));
        const nextWarnings = it.warnings.filter(
          (w) => !w.toLowerCase().includes("kunci jawaban pg")
        );
        return { ...it, options: nextOptions, warnings: nextWarnings };
      })
    );
  }

  async function copySampleFormat() {
    await navigator.clipboard.writeText(WORD_IMPORT_SAMPLE_TEXT);
    setCopiedSample(true);
    window.setTimeout(() => setCopiedSample(false), 2000);
  }

  const selectedItems = useMemo(
    () => items.filter((it) => it.selected),
    [items]
  );

  const missingPgKeyCount = useMemo(
    () =>
      selectedItems.filter(
        (it) => it.tipe === "pg" && !it.options.some((o) => o.benar)
      ).length,
    [selectedItems]
  );

  const imageCount = useMemo(
    () => selectedItems.filter((it) => Boolean(it.image)).length,
    [selectedItems]
  );

  async function handleSaveImported() {
    if (selectedItems.length === 0) return;
    if (missingPgKeyCount > 0) {
      const ok = confirm(
        `Ada ${missingPgKeyCount} soal PG terpilih yang belum memiliki kunci jawaban. Tetap simpan?`
      );
      if (!ok) return;
    }

    setSaving(true);
    setParseError("");
    const normalizedFallbackGroup = normalizeQuestionGroup(fallbackGroup);
    let savedCount = 0;
    let skippedKelompok = false;

    try {
      for (let i = 0; i < selectedItems.length; i++) {
        const item = selectedItems[i];
        setSaveProgress(`Menyimpan ${i + 1} / ${selectedItems.length} soal...`);

        let uploadedImageUrl: string | null = null;
        if (item.image) {
          try {
            const rawFile = new File(
              [new Uint8Array(item.image.bytes)],
              item.image.filename,
              { type: item.image.mimeType }
            );
            const compressed = await compressImageFile(rawFile, 900, 0.78);
            const fd = new FormData();
            fd.append("file", compressed);
            fd.append("folder", "questions");
            const upRes = await fetch("/api/upload-image", {
              method: "POST",
              body: fd,
            });
            if (upRes.ok) {
              const upData = await upRes.json();
              uploadedImageUrl = upData.url || null;
            }
          } catch {
            // Lanjutkan menyimpan soal meski gambar gagal terunggah
          }
        }

        const itemGroup =
          normalizeQuestionGroup(item.kelompok) ?? normalizedFallbackGroup;

        const baseInsert = {
          subject_id: subjectId,
          guru_id: userId,
          tipe: item.tipe,
          teks: item.teks.trim(),
          gambar: uploadedImageUrl,
          bobot: Number(item.bobot) || 1,
        };

        const insertPayload: Record<string, unknown> =
          !skippedKelompok && itemGroup
            ? { ...baseInsert, kelompok: itemGroup }
            : baseInsert;

        let insertRes = await supabase
          .from("questions")
          .insert(insertPayload)
          .select("id")
          .single();

        if (
          insertRes.error &&
          !skippedKelompok &&
          isMissingKelompokColumnError(insertRes.error)
        ) {
          skippedKelompok = true;
          insertRes = await supabase
            .from("questions")
            .insert(baseInsert)
            .select("id")
            .single();
        }

        if (insertRes.error || !insertRes.data) continue;

        if (item.options.length > 0) {
          await supabase.from("question_options").insert(
            item.options.map((opt) => ({
              question_id: insertRes.data.id,
              ...opt,
            }))
          );
        }
        savedCount += 1;
      }

      onImported(savedCount, normalizedFallbackGroup);
      onClose();
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat menyimpan soal dari Word."
      );
    } finally {
      setSaving(false);
      setSaveProgress("");
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="word-import-modal-title"
        className="cbt-surface border rounded-2xl max-w-4xl w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
              style={{
                backgroundColor: "var(--cbt-accent-soft)",
                color: "var(--cbt-accent)",
                borderColor: "var(--cbt-nav-active-ring)",
              }}
            >
              <FileText className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="word-import-modal-title" className="font-bold text-lg">
                Impor Bank Soal dari Microsoft Word (.docx)
              </h2>
              <p className="text-xs" style={{ color: "var(--cbt-muted)" }}>
                Mendukung naskah bernomor, daftar otomatis Word, tabel soal, rumus persamaan, dan gambar.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup modal impor Word"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100/80 cursor-pointer shrink-0 disabled:opacity-45"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Upload Bar & Folder Tujuan */}
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="flex items-center justify-center gap-2 min-h-[56px] px-4 py-3 rounded-xl border-2 border-dashed cbt-surface-subtle cursor-pointer hover:opacity-90 text-xs sm:text-sm font-semibold">
            {parsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Membaca file Word...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {fileName ? `Ganti File (${fileName})` : "Pilih File Word (.docx)"}
                </span>
              </>
            )}
            <input
              type="file"
              accept=".docx"
              className="hidden"
              disabled={parsing || saving}
              onChange={handleFileChange}
            />
          </label>

          <div>
            <label
              htmlFor="word-fallback-group"
              className="flex items-center gap-1 text-xs font-semibold mb-1"
            >
              <Folder className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Kelompok / Folder Tujuan (Default)</span>
            </label>
            <input
              id="word-fallback-group"
              type="text"
              list="word-group-suggestions"
              disabled={saving}
              value={fallbackGroup}
              onChange={(e) => setFallbackGroup(e.target.value)}
              placeholder="Contoh: Kelas X - Bab 1 (kosong = Umum)"
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border cbt-surface text-xs sm:text-sm"
            />
            <datalist id="word-group-suggestions">
              {existingGroups.map((g) => (
                <option key={g} value={g} />
              ))}
              <option value={DEFAULT_QUESTION_GROUP} />
            </datalist>
          </div>
        </div>

        {/* Panduan Format Word */}
        <div className="cbt-surface-subtle border rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              aria-expanded={showGuide}
              className="inline-flex items-center min-h-[44px] px-2 text-xs font-semibold cursor-pointer hover:underline"
              style={{ color: "var(--cbt-accent)" }}
            >
              {showGuide
                ? "Sembunyikan Panduan Format Word"
                : "Lihat Panduan Format Word yang Didukung"}
            </button>
            <button
              type="button"
              onClick={copySampleFormat}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl cbt-surface border text-xs font-semibold cursor-pointer hover:opacity-90"
            >
              {copiedSample ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copiedSample ? "Contoh Tersalin" : "Salin Contoh Format"}</span>
            </button>
          </div>

          {showGuide && (
            <div className="space-y-2 text-xs">
              <ul
                className="list-disc pl-5 space-y-1"
                style={{ color: "var(--cbt-muted)" }}
              >
                <li>
                  Tulis nomor soal (`1.`, `2.`, ...) dan opsi (`A.` s.d. `E.`), atau gunakan numbering otomatis Word.
                </li>
                <li>
                  Tandai kunci PG dengan baris `Kunci: B`, tanda bintang `*B.`, atau tebalkan/warnai opsi yang benar.
                </li>
                <li>
                  Tambahkan baris `Kelompok: Bab 2` di atas soal untuk langsung memisahkan folder dari 1 file Word.
                </li>
                <li>
                  Gambar di bawah teks soal otomatis diekstrak dan dikompres ke WebP saat disimpan.
                </li>
              </ul>
              <pre className="p-3 rounded-xl cbt-surface border text-[11px] overflow-x-auto whitespace-pre-wrap">
                {WORD_IMPORT_SAMPLE_TEXT}
              </pre>
            </div>
          )}
        </div>

        {parseError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{parseError}</span>
          </div>
        )}

        {globalWarnings.length > 0 && (
          <div
            role="status"
            className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 space-y-1"
          >
            {globalWarnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </div>
        )}

        {/* Pratinjau Hasil Ekstraksi */}
        {items.length > 0 && (
          <div className="space-y-3">
            <div className="cbt-surface-subtle border rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">
                  Terdeteksi {items.length} soal ({selectedItems.length} akan disimpan)
                </span>
                {imageCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md cbt-surface border font-semibold">
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    {imageCount} gambar
                  </span>
                )}
                {missingPgKeyCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold">
                    {missingPgKeyCount} PG belum ada kunci
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  const allSelected = selectedItems.length === items.length;
                  setItems((prev) =>
                    prev.map((it) => ({ ...it, selected: !allSelected }))
                  );
                }}
                className="inline-flex items-center min-h-[44px] px-2 font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--cbt-accent)" }}
              >
                {selectedItems.length === items.length
                  ? "Batal Pilih Semua"
                  : "Pilih Semua"}
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto space-y-2.5 pr-1">
              {items.map((item, idx) => (
                <div
                  key={item.uid}
                  className={`cbt-surface border rounded-xl p-3 space-y-2 ${
                    !item.selected ? "opacity-55" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleItemSelected(item.uid)}
                        className="mt-1 w-4 h-4 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md cbt-surface-subtle border">
                            #{idx + 1}
                          </span>
                          <span
                            className="text-[11px] font-semibold px-2 py-0.5 rounded-md border"
                            style={{
                              backgroundColor: "var(--cbt-accent-soft)",
                              color: "var(--cbt-accent)",
                              borderColor: "var(--cbt-nav-active-ring)",
                            }}
                          >
                            {questionTypeLabel(item.tipe)}
                          </span>
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-md cbt-surface-subtle border"
                            style={{ color: "var(--cbt-muted)" }}
                          >
                            {item.kelompok ||
                              normalizeQuestionGroup(fallbackGroup) ||
                              DEFAULT_QUESTION_GROUP}
                          </span>
                          <span
                            className="text-[11px]"
                            style={{ color: "var(--cbt-muted)" }}
                          >
                            Bobot {item.bobot}
                          </span>
                        </div>
                        <div className="text-xs sm:text-sm whitespace-pre-wrap break-words">
                          <MathText text={item.teks} />
                        </div>
                      </div>
                    </label>

                    <button
                      type="button"
                      onClick={() => removeItem(item.uid)}
                      aria-label={`Hapus soal pratinjau nomor ${idx + 1}`}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-rose-50 text-rose-700 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {item.previewImageUrl && (
                    <img
                      src={item.previewImageUrl}
                      alt={`Lampiran gambar soal ${idx + 1}`}
                      width={480}
                      height={270}
                      className="max-w-full w-auto h-auto max-h-40 object-contain rounded-lg border border-slate-200"
                    />
                  )}

                  {item.tipe === "pg" && item.options.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="grid sm:grid-cols-2 gap-1.5">
                        {item.options.map((o, oIdx) => (
                          <button
                            key={oIdx}
                            type="button"
                            onClick={() => setPgCorrectOption(item.uid, oIdx)}
                            className={`text-left text-xs min-h-[44px] px-2.5 py-2 rounded-xl border break-words cursor-pointer transition ${
                              o.benar
                                ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold"
                                : "cbt-surface-subtle hover:opacity-90"
                            }`}
                            title="Klik untuk menjadikan opsi ini sebagai kunci jawaban"
                          >
                            {LETTERS[oIdx] || oIdx + 1}.{" "}
                            <MathText text={o.teks} />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {item.tipe === "isian" && item.options.length > 0 && (
                    <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                      <strong>Kunci:</strong>{" "}
                      {item.options.map((o) => o.teks).join(" / ")}
                    </div>
                  )}

                  {item.tipe === "jodoh" && item.options.length > 0 && (
                    <div className="grid sm:grid-cols-2 gap-1.5 text-xs">
                      {item.options.map((o, oIdx) => (
                        <div
                          key={oIdx}
                          className="px-2.5 py-1.5 rounded-lg cbt-surface-subtle border break-words"
                        >
                          <span className="font-medium">{o.teks}</span> {"->"}{" "}
                          <span className="text-emerald-700 font-semibold">
                            {o.pasangan}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {item.warnings.length > 0 && (
                    <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">
                      {item.warnings.join(" ")} (Klik salah satu opsi A-E di atas untuk menetapkan kunci.)
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
              {saveProgress && (
                <span
                  className="text-xs font-medium mr-auto"
                  style={{ color: "var(--cbt-muted)" }}
                >
                  {saveProgress}
                </span>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl cbt-surface-subtle border text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-45"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving || selectedItems.length === 0}
                onClick={handleSaveImported}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl cbt-btn-primary text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-45"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <span>Simpan {selectedItems.length} Soal ke Bank Soal</span>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
