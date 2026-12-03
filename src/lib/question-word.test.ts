import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  WORD_IMPORT_SAMPLE_TEXT,
  parseDocxArrayBuffer,
  parsePlainWordTextToQuestions,
} from "./question-word";

async function buildMockDocx(params: {
  bodyXml: string;
  numberingXml?: string;
  relsXml?: string;
  media?: Record<string, Uint8Array>;
}): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>${params.bodyXml}</w:body>
</w:document>`
  );
  if (params.numberingXml) {
    zip.file("word/numbering.xml", params.numberingXml);
  }
  if (params.relsXml) {
    zip.file("word/_rels/document.xml.rels", params.relsXml);
  }
  if (params.media) {
    for (const [path, bytes] of Object.entries(params.media)) {
      zip.file(path, bytes);
    }
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("question-word", () => {
  it("mem-parse contoh naskah teks standar untuk 4 tipe soal dan kelompok", () => {
    const res = parsePlainWordTextToQuestions(WORD_IMPORT_SAMPLE_TEXT);
    expect(res.questions).toHaveLength(4);

    expect(res.questions[0].tipe).toBe("pg");
    expect(res.questions[0].kelompok).toBe("Kelas X - Bab 1");
    expect(res.questions[0].options).toHaveLength(5);
    expect(res.questions[0].options[1].benar).toBe(true);

    expect(res.questions[1].tipe).toBe("isian");
    expect(res.questions[1].bobot).toBe(2);
    expect(res.questions[1].options.map((o) => o.teks)).toEqual([
      "fotosintesis",
      "photosynthesis",
    ]);

    expect(res.questions[2].tipe).toBe("jodoh");
    expect(res.questions[2].options).toHaveLength(3);
    expect(res.questions[2].options[0]).toMatchObject({
      teks: "Urea",
      pasangan: "Nitrogen",
    });

    expect(res.questions[3].tipe).toBe("essay");
    expect(res.questions[3].bobot).toBe(5);
  });

  it("mendukung opsi dalam 1 baris dan tanda bintang sebagai kunci PG", () => {
    const txt = `1. Warna primer cahaya adalah...
A. Merah   *B. Hijau   C. Hitam   D. Abu`;
    const res = parsePlainWordTextToQuestions(txt);
    expect(res.questions).toHaveLength(1);
    expect(res.questions[0].options).toHaveLength(4);
    expect(res.questions[0].options[1]).toMatchObject({
      teks: "Hijau",
      benar: true,
    });
  });

  it("membaca file .docx dengan auto-numbering Word, kunci tebal (bold), rumus, dan gambar", async () => {
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const numberingXml = `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:abstractNum w:abstractNumId="1">
        <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
        <w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/></w:lvl>
      </w:abstractNum>
      <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
    </w:numbering>`;
    const relsXml = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdImg1" Target="media/gambar1.png"/>
    </Relationships>`;
    const bodyXml = `
      <w:p>
        <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr>
        <w:r><w:t>Nilai dari x</w:t></w:r>
        <w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r>
        <w:r><w:t> untuk x = 3 adalah </w:t></w:r>
        <m:oMath><m:f><m:num><m:t>18</m:t></m:num><m:den><m:t>2</m:t></m:den></m:f></m:oMath>
      </w:p>
      <w:p>
        <w:r><w:drawing><a:blip r:embed="rIdImg1"/></w:drawing></w:r>
      </w:p>
      <w:p>
        <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
        <w:r><w:t>6</w:t></w:r>
      </w:p>
      <w:p>
        <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
        <w:r><w:rPr><w:b/></w:rPr><w:t>9</w:t></w:r>
      </w:p>
      <w:p>
        <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
        <w:r><w:t>12</w:t></w:r>
      </w:p>
    `;

    const buf = await buildMockDocx({
      bodyXml,
      numberingXml,
      relsXml,
      media: { "word/media/gambar1.png": fakePng },
    });

    const result = await parseDocxArrayBuffer(buf);
    expect(result.questions).toHaveLength(1);
    const q = result.questions[0];
    expect(q.tipe).toBe("pg");
    expect(q.teks).toContain("x²");
    expect(q.teks).toContain("$\\frac{18}{2}$");
    expect(q.image?.filename).toBe("gambar1.png");
    expect(q.image?.bytes.length).toBe(8);
    expect(q.options).toHaveLength(3);
    expect(q.options[1]).toMatchObject({ teks: "9", benar: true });
  });

  it("membaca format tabel soal di dalam file .docx", async () => {
    const bodyXml = `
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Kelompok</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Pertanyaan</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Kunci</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Bab 3</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Ibu kota Sulawesi Utara adalah?</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Manado</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Kotamobagu</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `;

    const buf = await buildMockDocx({ bodyXml });
    const result = await parseDocxArrayBuffer(buf);
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0].kelompok).toBe("Bab 3");
    expect(result.questions[0].options[0]).toMatchObject({
      teks: "Manado",
      benar: true,
    });
  });
});
