import JSZip from "jszip";
import type { QuestionType } from "@/types/cbt";
import { toUnicodeSubscript, toUnicodeSuperscript } from "@/lib/math-format";
import { normalizeQuestionGroup } from "@/lib/question-groups";

export interface ExtractedWordImage {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ParsedWordOption {
  urutan: number;
  teks: string;
  pasangan: string | null;
  benar: boolean;
}

export interface ParsedWordQuestion {
  tipe: QuestionType;
  teks: string;
  bobot: number;
  kelompok: string | null;
  options: ParsedWordOption[];
  image?: ExtractedWordImage | null;
  warnings: string[];
}

export interface WordImportResult {
  questions: ParsedWordQuestion[];
  warnings: string[];
}

export const WORD_IMPORT_SAMPLE_TEXT = `Kelompok: Kelas X - Bab 1

1. Apa tujuan utama pengolahan tanah sebelum penanaman?
A. Membunuh semua mikroba tanah
B. Menggemburkan tanah dan memperbaiki aerasi
C. Mengurangi kadar air secara drastis
D. Memadatkan lapisan tanah
E. Mengubah warna tanah
Kunci: B

2. Proses pembuatan makanan pada tumbuhan dengan bantuan cahaya matahari disebut...
Tipe: isian
Bobot: 2
Kunci: fotosintesis | photosynthesis

3. Pasangkan jenis pupuk berikut dengan unsur hara utamanya:
Tipe: jodoh
Bobot: 3
Pasangan: Urea=Nitrogen | SP-36=Fosfor | KCl=Kalium

4. Jelaskan langkah-langkah penyemaian benih tanaman hortikultura yang baik!
Tipe: essay
Bobot: 5`;

interface ParsedParagraphBlock {
  kind: "paragraph";
  text: string;
  listKind: "decimal" | "letter" | "other" | null;
  ilvl: number;
  emphasized: boolean;
  imageId: string | null;
}

interface ParsedTableBlock {
  kind: "table";
  rows: Array<Array<{ text: string; imageId: string | null }>>;
}

type DocBlock = ParsedParagraphBlock | ParsedTableBlock;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/png";
}

/**
 * Mengonversi potongan OMML (<m:oMath>...</m:oMath>) di Word XML menjadi LaTeX sederhana.
 */
function convertOmmlToLatex(omml: string): string {
  let xml = omml;

  // Pecahan <m:f><m:num>...</m:num><m:den>...</m:den></m:f>
  xml = xml.replace(
    /<m:f\b[^>]*>[\s\S]*?<m:num\b[^>]*>([\s\S]*?)<\/m:num>[\s\S]*?<m:den\b[^>]*>([\s\S]*?)<\/m:den>[\s\S]*?<\/m:f>/g,
    (_, num, den) => `\\frac{${extractMathText(num)}}{${extractMathText(den)}}`
  );

  // Pangkat <m:sSup><m:e>...</m:e><m:sup>...</m:sup></m:sSup>
  xml = xml.replace(
    /<m:sSup\b[^>]*>[\s\S]*?<m:e\b[^>]*>([\s\S]*?)<\/m:e>[\s\S]*?<m:sup\b[^>]*>([\s\S]*?)<\/m:sup>[\s\S]*?<\/m:sSup>/g,
    (_, base, sup) => `${extractMathText(base)}^{${extractMathText(sup)}}`
  );

  // Indeks <m:sSub><m:e>...</m:e><m:sub>...</m:sub></m:sSub>
  xml = xml.replace(
    /<m:sSub\b[^>]*>[\s\S]*?<m:e\b[^>]*>([\s\S]*?)<\/m:e>[\s\S]*?<m:sub\b[^>]*>([\s\S]*?)<\/m:sub>[\s\S]*?<\/m:sSub>/g,
    (_, base, sub) => `${extractMathText(base)}_{${extractMathText(sub)}}`
  );

  // Akar <m:rad><m:deg>...</m:deg><m:e>...</m:e></m:rad>
  xml = xml.replace(
    /<m:rad\b[^>]*>([\s\S]*?)<\/m:rad>/g,
    (_, inner) => {
      const degMatch = inner.match(/<m:deg\b[^>]*>([\s\S]*?)<\/m:deg>/);
      const baseMatch = inner.match(/<m:e\b[^>]*>([\s\S]*?)<\/m:e>/);
      const deg = degMatch ? extractMathText(degMatch[1]).trim() : "";
      const base = baseMatch ? extractMathText(baseMatch[1]).trim() : "";
      return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
    }
  );

  const plain = extractMathText(xml).replace(/\s+/g, " ").trim();
  return plain ? `$${plain}$` : "";
}

function extractMathText(xmlChunk: string): string {
  // Pertahankan token LaTeX yang sudah diganti dan ambil semua teks di dalam <m:t> atau <w:t>
  const stripped = xmlChunk
    .replace(/<m:t\b[^>]*>([\s\S]*?)<\/m:t>/g, (_, t) => decodeXmlEntities(t))
    .replace(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g, (_, t) => decodeXmlEntities(t))
    .replace(/<[^>]+>/g, "");
  return stripped.trim();
}

function parseNumberingFormats(numberingXml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!numberingXml) return map;

  const abstractFormats = new Map<string, Map<number, string>>();
  const absRegex =
    /<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let absMatch: RegExpExecArray | null;
  while ((absMatch = absRegex.exec(numberingXml)) !== null) {
    const absId = absMatch[1];
    const body = absMatch[2];
    const lvlMap = new Map<number, string>();
    const lvlRegex = /<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lvlMatch: RegExpExecArray | null;
    while ((lvlMatch = lvlRegex.exec(body)) !== null) {
      const ilvl = Number(lvlMatch[1]);
      const fmtMatch = lvlMatch[2].match(/<w:numFmt\b[^>]*w:val="([^"]+)"/);
      if (fmtMatch) {
        lvlMap.set(ilvl, fmtMatch[1]);
      }
    }
    abstractFormats.set(absId, lvlMap);
  }

  const numRegex = /<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numRegex.exec(numberingXml)) !== null) {
    const numId = numMatch[1];
    const refMatch = numMatch[2].match(/<w:abstractNumId\b[^>]*w:val="([^"]+)"/);
    if (!refMatch) continue;
    const lvlMap = abstractFormats.get(refMatch[1]);
    if (!lvlMap) continue;
    for (const [ilvl, fmt] of lvlMap.entries()) {
      map.set(`${numId}:${ilvl}`, fmt);
    }
  }

  return map;
}

function parseRelationships(relsXml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  const relRegex = /<Relationship\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = relRegex.exec(relsXml)) !== null) {
    const tag = match[0];
    const idMatch = tag.match(/\bId="([^"]+)"/);
    const targetMatch = tag.match(/\bTarget="([^"]+)"/);
    if (idMatch && targetMatch) {
      map.set(idMatch[1], targetMatch[1]);
    }
  }
  return map;
}

function isRunEmphasized(rPr: string): boolean {
  if (!rPr) return false;
  const hasBold =
    /<w:b(?:\s*\/>|\s+[^>]*>)/.test(rPr) &&
    !/<w:b\b[^>]*w:val="(?:0|false)"/i.test(rPr);
  const hasUnderline =
    /<w:u\b/.test(rPr) && !/<w:u\b[^>]*w:val="none"/i.test(rPr);
  const hasHighlight =
    /<w:highlight\b/.test(rPr) && !/<w:highlight\b[^>]*w:val="none"/i.test(rPr);
  const colorMatch = rPr.match(/<w:color\b[^>]*w:val="([^"]+)"/i);
  const hasColor = Boolean(
    colorMatch &&
      colorMatch[1].toLowerCase() !== "000000" &&
      colorMatch[1].toLowerCase() !== "auto"
  );
  return hasBold || hasUnderline || hasHighlight || hasColor;
}

function parseParagraphXml(
  pXml: string,
  numberingMap: Map<string, string>
): ParsedParagraphBlock {
  // Deteksi auto-numbering Word (<w:numPr>)
  let listKind: "decimal" | "letter" | "other" | null = null;
  let ilvl = 0;
  const numPrMatch = pXml.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/);
  if (numPrMatch) {
    const ilvlMatch = numPrMatch[1].match(/<w:ilvl\b[^>]*w:val="(\d+)"/);
    const numIdMatch = numPrMatch[1].match(/<w:numId\b[^>]*w:val="([^"]+)"/);
    ilvl = ilvlMatch ? Number(ilvlMatch[1]) : 0;
    const numId = numIdMatch ? numIdMatch[1] : "";
    const fmt = numberingMap.get(`${numId}:${ilvl}`) || "";
    if (fmt === "decimal" || fmt === "decimalZero") {
      listKind = "decimal";
    } else if (fmt === "lowerLetter" || fmt === "upperLetter") {
      listKind = "letter";
    } else if (numId && numId !== "0") {
      listKind = ilvl === 0 ? "decimal" : "letter";
    }
  }

  // Ambil image rId pertama bila ada di paragraf
  const blipMatch =
    pXml.match(/<a:blip\b[^>]*r:embed="([^"]+)"/) ||
    pXml.match(/<v:imagedata\b[^>]*r:id="([^"]+)"/);
  const imageId = blipMatch ? blipMatch[1] : null;

  // Ganti OMML equation menjadi marker sementara sebelum ekstrak runs
  const mathTokens: string[] = [];
  const pWithMathTokens = pXml.replace(
    /<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>/g,
    (omml) => {
      const idx = mathTokens.length;
      mathTokens.push(convertOmmlToLatex(omml));
      return `<w:r><w:t>__CBT_MATH_${idx}__</w:t></w:r>`;
    }
  );

  let text = "";
  let totalVisibleChars = 0;
  let emphasizedChars = 0;

  const runRegex = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let rMatch: RegExpExecArray | null;
  while ((rMatch = runRegex.exec(pWithMathTokens)) !== null) {
    const rBody = rMatch[1];
    const rPrMatch = rBody.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : "";
    const emphasized = isRunEmphasized(rPr);

    const vertAlignMatch = rPr.match(/<w:vertAlign\b[^>]*w:val="([^"]+)"/);
    const vertAlign = vertAlignMatch ? vertAlignMatch[1] : "";

    let runText = "";
    const tokenRegex =
      /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tokenRegex.exec(rBody)) !== null) {
      if (tMatch[0].startsWith("<w:tab")) {
        runText += "\t";
      } else if (tMatch[0].startsWith("<w:br")) {
        runText += "\n";
      } else if (tMatch[1] !== undefined) {
        runText += decodeXmlEntities(tMatch[1]);
      }
    }

    if (!runText) continue;

    if (vertAlign === "superscript") {
      const uni = toUnicodeSuperscript(runText);
      runText = uni ?? `$^{${runText.trim()}}$`;
    } else if (vertAlign === "subscript") {
      const uni = toUnicodeSubscript(runText);
      runText = uni ?? `$_{${runText.trim()}}$`;
    }

    const visibleLen = runText.replace(/\s+/g, "").length;
    totalVisibleChars += visibleLen;
    if (emphasized) emphasizedChars += visibleLen;

    text += runText;
  }

  for (let i = 0; i < mathTokens.length; i++) {
    text = text.replace(`__CBT_MATH_${i}__`, mathTokens[i]);
  }

  const trimmed = text.replace(/\r/g, "").trim();
  const emphasized =
    totalVisibleChars > 0 && emphasizedChars / totalVisibleChars >= 0.75;

  return {
    kind: "paragraph",
    text: trimmed,
    listKind,
    ilvl,
    emphasized,
    imageId,
  };
}

function parseTableXml(
  tblXml: string,
  numberingMap: Map<string, string>
): ParsedTableBlock {
  const rows: Array<Array<{ text: string; imageId: string | null }>> = [];
  const trRegex = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(tblXml)) !== null) {
    const cells: Array<{ text: string; imageId: string | null }> = [];
    const tcRegex = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
    let tcMatch: RegExpExecArray | null;
    while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
      const lines: string[] = [];
      let cellImg: string | null = null;
      const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
      let pMatch: RegExpExecArray | null;
      while ((pMatch = pRegex.exec(tcMatch[1])) !== null) {
        const parsedP = parseParagraphXml(pMatch[0], numberingMap);
        if (parsedP.text) lines.push(parsedP.text);
        if (!cellImg && parsedP.imageId) cellImg = parsedP.imageId;
      }
      cells.push({ text: lines.join("\n").trim(), imageId: cellImg });
    }
    if (cells.length > 0) rows.push(cells);
  }
  return { kind: "table", rows };
}

function extractTopLevelBlocks(
  documentXml: string,
  numberingMap: Map<string, string>
): DocBlock[] {
  const bodyMatch = documentXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const body = bodyMatch ? bodyMatch[1] : documentXml;

  const blocks: DocBlock[] = [];
  let cursor = 0;

  while (cursor < body.length) {
    const nextP = body.indexOf("<w:p", cursor);
    const nextTbl = body.indexOf("<w:tbl", cursor);

    if (nextP === -1 && nextTbl === -1) break;

    const pickTbl = nextTbl !== -1 && (nextP === -1 || nextTbl < nextP);
    if (pickTbl) {
      // Cari penutup </w:tbl> yang seimbang (tangani nested table)
      let depth = 0;
      let pos = nextTbl;
      let endIdx = -1;
      const tagRe = /<\/?w:tbl\b[^>]*>/g;
      tagRe.lastIndex = nextTbl;
      let m: RegExpExecArray | null;
      while ((m = tagRe.exec(body)) !== null) {
        if (m[0].startsWith("</w:tbl")) {
          depth -= 1;
          if (depth === 0) {
            endIdx = m.index + m[0].length;
            break;
          }
        } else if (!m[0].endsWith("/>")) {
          depth += 1;
        }
        pos = m.index + m[0].length;
      }
      if (endIdx === -1) {
        cursor = pos + 1;
        continue;
      }
      const tblXml = body.slice(nextTbl, endIdx);
      blocks.push(parseTableXml(tblXml, numberingMap));
      cursor = endIdx;
    } else {
      // Pastikan tag benar-benar <w:p> atau <w:p ...>, bukan <w:pPr>
      const chAfter = body[nextP + 4];
      if (chAfter !== ">" && chAfter !== " " && chAfter !== "/") {
        cursor = nextP + 4;
        continue;
      }
      const selfCloseEnd = body.indexOf("/>", nextP);
      const openEnd = body.indexOf(">", nextP);
      if (openEnd === -1) break;
      if (selfCloseEnd !== -1 && selfCloseEnd < openEnd) {
        cursor = selfCloseEnd + 2;
        continue;
      }
      const closeIdx = body.indexOf("</w:p>", openEnd);
      if (closeIdx === -1) break;
      const pXml = body.slice(nextP, closeIdx + 6);
      blocks.push(parseParagraphXml(pXml, numberingMap));
      cursor = closeIdx + 6;
    }
  }

  return blocks;
}

const LETTERS = ["A", "B", "C", "D", "E"] as const;

function parseQuestionTypeToken(raw: string): QuestionType | null {
  const s = raw.trim().toLowerCase();
  if (s === "pg" || s.includes("pilihan ganda") || s === "mc") return "pg";
  if (s === "isian" || s.includes("isian") || s === "short") return "isian";
  if (s === "jodoh" || s.includes("jodoh") || s.includes("pasangan")) return "jodoh";
  if (s === "essay" || s === "esai" || s === "uraian") return "essay";
  return null;
}

function parseTableBlockToQuestions(
  table: ParsedTableBlock,
  imageById: Map<string, ExtractedWordImage>,
  activeGroup: string | null
): ParsedWordQuestion[] {
  if (table.rows.length < 2) return [];
  const headerCells = table.rows[0].map((c) =>
    c.text.trim().toLowerCase().replace(/\s+/g, "_")
  );

  const findCol = (candidates: string[]): number =>
    headerCells.findIndex((h) =>
      candidates.some((c) => (c.length <= 2 ? h === c : h === c || h.includes(c)))
    );

  const qCol = findCol(["pertanyaan", "soal", "question"]);
  if (qCol === -1) return [];

  const optCols = [
    findCol(["opsi_a", "pilihan_a", "a"]),
    findCol(["opsi_b", "pilihan_b", "b"]),
    findCol(["opsi_c", "pilihan_c", "c"]),
    findCol(["opsi_d", "pilihan_d", "d"]),
    findCol(["opsi_e", "pilihan_e", "e"]),
  ];
  const keyCol = findCol(["kunci", "jawaban", "answer"]);
  const typeCol = findCol(["tipe", "jenis", "type"]);
  const bobotCol = findCol(["bobot", "skor", "poin"]);
  const groupCol = findCol(["kelompok", "folder", "bab", "paket"]);
  const pairCol = findCol(["pasangan", "jodoh", "pair"]);

  const hasOptionsCols = optCols.filter((idx) => idx !== -1).length >= 2;
  if (!hasOptionsCols && keyCol === -1 && typeCol === -1) return [];

  const results: ParsedWordQuestion[] = [];
  for (let r = 1; r < table.rows.length; r++) {
    const row = table.rows[r];
    const stemCell = row[qCol];
    const stem = stemCell?.text.trim() || "";
    if (!stem) continue;

    const rawOpts = optCols
      .map((colIdx) => (colIdx !== -1 ? row[colIdx]?.text.trim() || "" : ""))
      .filter((t) => t !== "");

    const rawKey = keyCol !== -1 ? row[keyCol]?.text.trim() || "" : "";
    const rawPairs = pairCol !== -1 ? row[pairCol]?.text.trim() || "" : "";
    const explicitType =
      typeCol !== -1 ? parseQuestionTypeToken(row[typeCol]?.text || "") : null;

    const tipe: QuestionType =
      explicitType ||
      (rawOpts.length >= 2
        ? "pg"
        : rawPairs
        ? "jodoh"
        : rawKey
        ? "isian"
        : "essay");

    const parsedBobot =
      bobotCol !== -1 ? Number(row[bobotCol]?.text.replace(",", ".")) : NaN;
    const defaultBobot =
      tipe === "essay" ? 5 : tipe === "jodoh" ? 3 : tipe === "isian" ? 2 : 1;
    const bobot =
      Number.isFinite(parsedBobot) && parsedBobot > 0 ? parsedBobot : defaultBobot;

    const rowGroup =
      groupCol !== -1 && row[groupCol]?.text.trim()
        ? normalizeQuestionGroup(row[groupCol].text)
        : activeGroup;

    const warnings: string[] = [];
    let options: ParsedWordOption[] = [];

    if (tipe === "pg") {
      const upperKey = rawKey.toUpperCase().replace(/[^A-E]/g, "");
      const keyLetter = upperKey.length === 1 ? upperKey : "";
      options = rawOpts.map((teks, idx) => ({
        urutan: idx + 1,
        teks,
        pasangan: null,
        benar:
          LETTERS[idx] === keyLetter ||
          (rawKey !== "" && teks.toLowerCase() === rawKey.toLowerCase()),
      }));
      if (options.length < 2) {
        warnings.push("Soal PG memiliki kurang dari 2 opsi.");
      } else if (!options.some((o) => o.benar)) {
        warnings.push("Kunci jawaban PG belum terdeteksi.");
      }
    } else if (tipe === "isian") {
      const keys = rawKey
        .split("|")
        .map((k) => k.trim())
        .filter(Boolean);
      options = keys.map((teks, idx) => ({
        urutan: idx + 1,
        teks,
        pasangan: null,
        benar: true,
      }));
      if (options.length === 0) {
        warnings.push("Kunci jawaban isian masih kosong.");
      }
    } else if (tipe === "jodoh") {
      const pairs = rawPairs
        .split("|")
        .map((pair) => pair.split("=").map((p) => p.trim()))
        .filter((pair) => pair.length >= 2 && pair[0] && pair[1]);
      options = pairs.map((pair, idx) => ({
        urutan: idx + 1,
        teks: pair[0],
        pasangan: pair.slice(1).join("="),
        benar: true,
      }));
      if (options.length < 2) {
        warnings.push("Minimal 2 pasangan (Kiri=Kanan) dibutuhkan.");
      }
    }

    results.push({
      tipe,
      teks: stem,
      bobot,
      kelompok: rowGroup,
      options,
      image: stemCell?.imageId ? imageById.get(stemCell.imageId) ?? null : null,
      warnings,
    });
  }

  return results;
}

interface DraftWordQuestion {
  teksLines: string[];
  explicitType: QuestionType | null;
  bobot: number | null;
  kelompok: string | null;
  rawOptions: Array<{
    letter: string;
    teks: string;
    markedCorrect: boolean;
    emphasized: boolean;
  }>;
  rawKey: string;
  rawPairs: string;
  imageId: string | null;
}

function splitInlineOptions(line: string): Array<{ letter: string; teks: string; markedCorrect: boolean }> | null {
  // Deteksi beberapa opsi dalam 1 baris, misal: "A. Merah    B. Biru    C. Hijau" atau tab-separated
  const matches = Array.from(
    line.matchAll(/(?:^|(?:\t|\s{2,}))(\*?)([A-Ea-e])[.)]\s+/g)
  );
  if (matches.length < 2) return null;

  const extracted: Array<{ letter: string; teks: string; markedCorrect: boolean }> = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const startText = (cur.index ?? 0) + cur[0].length;
    const endText = i + 1 < matches.length ? matches[i + 1].index ?? line.length : line.length;
    let body = line.slice(startText, endText).trim();
    let marked = cur[1] === "*";
    if (/\s*\*$|\s*\((?:benar|kunci)\)$/i.test(body)) {
      marked = true;
      body = body.replace(/\s*\*$|\s*\((?:benar|kunci)\)$/i, "").trim();
    }
    if (body) {
      extracted.push({
        letter: cur[2].toUpperCase(),
        teks: body,
        markedCorrect: marked,
      });
    }
  }
  return extracted.length >= 2 ? extracted : null;
}

function finalizeDraftQuestion(
  draft: DraftWordQuestion,
  imageById: Map<string, ExtractedWordImage>
): ParsedWordQuestion | null {
  const teks = draft.teksLines.join("\n").trim();
  if (!teks) return null;

  const tipe: QuestionType =
    draft.explicitType ||
    (draft.rawOptions.length >= 2
      ? "pg"
      : draft.rawPairs
      ? "jodoh"
      : draft.rawKey
      ? "isian"
      : "essay");

  const defaultBobot =
    tipe === "essay" ? 5 : tipe === "jodoh" ? 3 : tipe === "isian" ? 2 : 1;
  const bobot = draft.bobot && draft.bobot > 0 ? draft.bobot : defaultBobot;
  const warnings: string[] = [];
  let options: ParsedWordOption[] = [];

  if (tipe === "pg") {
    const cleanKey = draft.rawKey.trim();
    const keyLetterMatch = cleanKey.match(/^([A-Ea-e])(?:\b|[.)])?/);
    const keyLetter = keyLetterMatch ? keyLetterMatch[1].toUpperCase() : "";

    const emphasizedIndices = draft.rawOptions
      .map((o, idx) => (o.emphasized ? idx : -1))
      .filter((idx) => idx !== -1);
    const uniqueEmphasizedIdx =
      emphasizedIndices.length === 1 &&
      emphasizedIndices[0] < draft.rawOptions.length &&
      draft.rawOptions.length >= 2
        ? emphasizedIndices[0]
        : -1;

    options = draft.rawOptions.map((o, idx) => {
      const letter = o.letter || LETTERS[idx] || "";
      const byExplicitKey =
        (keyLetter !== "" && letter === keyLetter) ||
        (cleanKey !== "" && o.teks.toLowerCase() === cleanKey.toLowerCase());
      return {
        urutan: idx + 1,
        teks: o.teks,
        pasangan: null,
        benar:
          byExplicitKey ||
          o.markedCorrect ||
          (!keyLetter &&
            !draft.rawOptions.some((x) => x.markedCorrect) &&
            idx === uniqueEmphasizedIdx),
      };
    });

    if (options.length < 2) {
      warnings.push("Soal PG memiliki kurang dari 2 opsi.");
    } else if (!options.some((o) => o.benar)) {
      warnings.push("Kunci jawaban PG belum terdeteksi; pilih kunci sebelum simpan.");
    }
  } else if (tipe === "isian") {
    const keys = draft.rawKey
      .split("|")
      .map((k) => k.trim())
      .filter(Boolean);
    options = keys.map((k, idx) => ({
      urutan: idx + 1,
      teks: k,
      pasangan: null,
      benar: true,
    }));
    if (options.length === 0) {
      warnings.push("Kunci jawaban isian belum terisi.");
    }
  } else if (tipe === "jodoh") {
    const pairs = draft.rawPairs
      .split("|")
      .map((pair) => pair.split("=").map((p) => p.trim()))
      .filter((pair) => pair.length >= 2 && pair[0] && pair[1]);
    options = pairs.map((pair, idx) => ({
      urutan: idx + 1,
      teks: pair[0],
      pasangan: pair.slice(1).join("="),
      benar: true,
    }));
    if (options.length < 2) {
      warnings.push("Minimal 2 pasangan (Kiri=Kanan) dibutuhkan.");
    }
  }

  return {
    tipe,
    teks,
    bobot,
    kelompok: draft.kelompok,
    options,
    image: draft.imageId ? imageById.get(draft.imageId) ?? null : null,
    warnings,
  };
}

/**
 * Mengubah teks polos (atau paragraf hasil ekstraksi Word) menjadi daftar soal terstruktur.
 * Diekspor agar bisa diuji langsung pada unit test maupun dipakai parser .docx.
 */
export function parsePlainWordTextToQuestions(text: string): WordImportResult {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: DocBlock[] = lines.map((line) => ({
    kind: "paragraph",
    text: line.trim(),
    listKind: null,
    ilvl: 0,
    emphasized: false,
    imageId: null,
  }));
  return parseWordBlocksToQuestions(blocks, new Map());
}

function parseWordBlocksToQuestions(
  blocks: DocBlock[],
  imageById: Map<string, ExtractedWordImage>
): WordImportResult {
  const questions: ParsedWordQuestion[] = [];
  const warnings: string[] = [];
  let activeGroup: string | null = null;
  let current: DraftWordQuestion | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const finalized = finalizeDraftQuestion(current, imageById);
    if (finalized) questions.push(finalized);
    current = null;
  };

  for (const block of blocks) {
    if (block.kind === "table") {
      const fromTable = parseTableBlockToQuestions(block, imageById, activeGroup);
      if (fromTable.length > 0) {
        flushCurrent();
        questions.push(...fromTable);
      }
      continue;
    }

    const line = block.text;
    if (!line && !block.imageId) continue;

    // Paragraf khusus gambar (tanpa teks) -> tempel ke soal yang sedang aktif
    if (!line && block.imageId) {
      if (current && !current.imageId) {
        current.imageId = block.imageId;
      }
      continue;
    }

    // Header Kelompok/Folder: "Kelompok: Bab 1" atau "[Kelompok: Bab 1]" atau "Folder: Bab 1"
    const groupHeaderMatch = line.match(
      /^\[?\s*(?:kelompok|folder|bagian)\s*[:=-]\s*([^\]]+?)\s*\]?$/i
    );
    if (groupHeaderMatch) {
      const nextGroup = normalizeQuestionGroup(groupHeaderMatch[1]);
      if (current && current.teksLines.length > 0 && current.rawOptions.length === 0 && !current.rawKey) {
        // Metadata kelompok tepat setelah soal
        current.kelompok = nextGroup;
      } else {
        flushCurrent();
        activeGroup = nextGroup;
      }
      continue;
    }

    // Metadata soal aktif: Kunci / Jawaban / Tipe / Bobot / Pasangan
    if (current) {
      const keyMatch = line.match(/^(?:kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?|ans(?:wer)?)\s*[:=-]\s*(.+)$/i);
      if (keyMatch) {
        current.rawKey = keyMatch[1].trim();
        continue;
      }

      const typeMatch = line.match(/^(?:tipe|jenis)(?:\s+soal)?\s*[:=-]\s*(.+)$/i);
      if (typeMatch) {
        const parsedType = parseQuestionTypeToken(typeMatch[1]);
        if (parsedType) current.explicitType = parsedType;
        continue;
      }

      const bobotMatch = line.match(/^(?:bobot|skor|poin)\s*[:=-]\s*(\d+(?:[.,]\d+)?)/i);
      if (bobotMatch) {
        const val = Number(bobotMatch[1].replace(",", "."));
        if (Number.isFinite(val) && val > 0) current.bobot = val;
        continue;
      }

      const pairMatch = line.match(/^pasangan\s*[:=-]\s*(.+)$/i);
      if (pairMatch) {
        current.rawPairs = current.rawPairs
          ? `${current.rawPairs} | ${pairMatch[1].trim()}`
          : pairMatch[1].trim();
        continue;
      }
    }

    // Cek opsi PG: baik multi-opsi dalam 1 baris, 1 opsi "A. teks", maupun Word auto-numbered letter list
    if (current) {
      const inlineOpts = splitInlineOptions(line);
      if (inlineOpts) {
        inlineOpts.forEach((o) =>
          current!.rawOptions.push({
            letter: o.letter,
            teks: o.teks,
            markedCorrect: o.markedCorrect,
            emphasized: false,
          })
        );
        continue;
      }

      const optMatch = line.match(/^(\*?)([A-Ea-e])[.)]\s+(.+)$/);
      if (optMatch) {
        let body = optMatch[3].trim();
        let marked = optMatch[1] === "*";
        if (/\s*\*$|\s*\((?:benar|kunci)\)$/i.test(body)) {
          marked = true;
          body = body.replace(/\s*\*$|\s*\((?:benar|kunci)\)$/i, "").trim();
        }
        current.rawOptions.push({
          letter: optMatch[2].toUpperCase(),
          teks: body,
          markedCorrect: marked,
          emphasized: block.emphasized,
        });
        continue;
      }

      if (
        (block.listKind === "letter" || (block.listKind !== null && block.ilvl >= 1)) &&
        current.rawOptions.length < 5
      ) {
        let body = line;
        let marked = false;
        if (/^\*/.test(body)) {
          marked = true;
          body = body.replace(/^\*\s*/, "").trim();
        }
        if (/\s*\*$|\s*\((?:benar|kunci)\)$/i.test(body)) {
          marked = true;
          body = body.replace(/\s*\*$|\s*\((?:benar|kunci)\)$/i, "").trim();
        }
        current.rawOptions.push({
          letter: LETTERS[current.rawOptions.length] || "",
          teks: body,
          markedCorrect: marked,
          emphasized: block.emphasized,
        });
        continue;
      }
    }

    // Cek awal soal baru: nomor eksplisit ("1. ...", "1) ...", "Soal 1: ...") atau Word decimal list level 0
    const numberedMatch = line.match(/^(?:(?:soal|no\.?)\s*)?(\d+)[.)]\s+(.+)$/i);
    const isWordAutoQuestion =
      block.listKind === "decimal" && block.ilvl === 0;

    if (numberedMatch || isWordAutoQuestion) {
      flushCurrent();
      const firstLine = numberedMatch ? numberedMatch[2].trim() : line;
      current = {
        teksLines: [firstLine],
        explicitType: null,
        bobot: null,
        kelompok: activeGroup,
        rawOptions: [],
        rawKey: "",
        rawPairs: "",
        imageId: block.imageId,
      };
      continue;
    }

    // Baris lanjutan dari soal aktif (paragraf ke-2 pertanyaan atau lanjutan teks)
    if (current) {
      if (current.rawOptions.length === 0) {
        current.teksLines.push(line);
        if (!current.imageId && block.imageId) current.imageId = block.imageId;
      } else {
        // Lanjutan teks opsi terakhir
        const lastOpt = current.rawOptions[current.rawOptions.length - 1];
        lastOpt.teks = `${lastOpt.teks} ${line}`.trim();
      }
    }
  }

  flushCurrent();

  if (questions.length === 0) {
    warnings.push(
      "Tidak ditemukan pola soal bernomor (1., 2., ...) atau tabel soal yang valid di dokumen Word ini."
    );
  }

  return { questions, warnings };
}

/**
 * Membaca file Microsoft Word (.docx) dan mengekstrak soal, kunci, rumus, kelompok, serta gambar.
 */
export async function parseDocxArrayBuffer(
  buffer: ArrayBuffer
): Promise<WordImportResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(
      "File tidak dapat dibaca sebagai dokumen Word (.docx). Pastikan format file adalah .docx (bukan .doc lama)."
    );
  }

  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("Struktur word/document.xml tidak ditemukan di dalam file .docx.");
  }

  const documentXml = await docFile.async("string");
  const numberingFile = zip.file("word/numbering.xml");
  const numberingXml = numberingFile ? await numberingFile.async("string") : null;
  const relsFile = zip.file("word/_rels/document.xml.rels");
  const relsXml = relsFile ? await relsFile.async("string") : null;

  const numberingMap = parseNumberingFormats(numberingXml);
  const relMap = parseRelationships(relsXml);

  const blocks = extractTopLevelBlocks(documentXml, numberingMap);

  // Ekstrak hanya gambar yang benar-benar direferensikan oleh blok dokumen
  const neededRelIds = new Set<string>();
  for (const b of blocks) {
    if (b.kind === "paragraph" && b.imageId) neededRelIds.add(b.imageId);
    if (b.kind === "table") {
      for (const row of b.rows) {
        for (const cell of row) {
          if (cell.imageId) neededRelIds.add(cell.imageId);
        }
      }
    }
  }

  const imageById = new Map<string, ExtractedWordImage>();
  for (const rId of neededRelIds) {
    const target = relMap.get(rId);
    if (!target || target.startsWith("http")) continue;
    const normalizedPath = target.startsWith("word/")
      ? target
      : `word/${target.replace(/^\/+/, "")}`;
    const imgFile = zip.file(normalizedPath);
    if (!imgFile) continue;
    const bytes = await imgFile.async("uint8array");
    const filename = normalizedPath.split("/").pop() || `${rId}.png`;
    imageById.set(rId, {
      filename,
      mimeType: guessMimeType(filename),
      bytes,
    });
  }

  return parseWordBlocksToQuestions(blocks, imageById);
}
