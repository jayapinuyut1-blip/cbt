"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  buildProctorSafePath,
  buildZonePatrolWaypoints,
  getAsnProctorUniform,
  getProctorHomePosition,
  inferStudentGender,
  pickZoneProctorAlertTarget,
  PROCTOR_PATROL_INTERVAL_MS,
  SEAT_STATUS_META,
  shouldStudentWearHijab,
  type AsnUniformSpec,
  type MonitoringClassZone,
  type MonitoringSeatNode,
  type MonitoringSeatStatus,
  type PersonGender,
  type ProctorAlertTarget,
  type ProctorWaypoint,
} from "@/lib/monitoring-3d";

export type CameraPreset = "isometric" | "top";
export type PerformanceMode = "balanced" | "light";

interface Monitoring3DSceneProps {
  seats: MonitoringSeatNode[];
  zones: MonitoringClassZone[];
  examTitle?: string;
  patrolTriggerSeq?: number;
  performanceMode?: PerformanceMode;
  nonHijabStudentIds?: ReadonlySet<string>;
  isNonIslamicExam?: boolean;
  selectedStudentId: string | null;
  spotlightStudentId?: string | null;
  labelMode: "all" | "selected";
  cameraPreset: { kind: CameraPreset; seq: number };
  focusRequest: { studentId: string; seq: number } | null;
  onSelectStudent: (studentId: string | null) => void;
}

function disposeGroupChildren(
  group: THREE.Group,
  preservedTextures?: ReadonlySet<THREE.Texture>
): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      const disposeMat = (m: THREE.Material) => {
        const sm = m as THREE.SpriteMaterial;
        const std = m as THREE.MeshStandardMaterial;
        if (sm.map && !preservedTextures?.has(sm.map)) sm.map.dispose();
        if (std.map && !preservedTextures?.has(std.map)) std.map.dispose();
        m.dispose();
      };
      if (Array.isArray(mat)) mat.forEach(disposeMat);
      else if (mat) disposeMat(mat);
    });
  }
}

const STATUS_BADGE_HEX: Record<MonitoringSeatStatus, string> = {
  belum: "#64748b",
  mengerjakan: "#1d4ed8",
  idle: "#b45309",
  terkunci: "#be123c",
  selesai: "#047857",
};

const SKIN_TONES = [0xf1c27d, 0xe0ac69, 0xc68642, 0xffdbac];
const HAIR_TONES = [0x1c1917, 0x27272a, 0x3b2a1e, 0x0f172a];

interface ThemePalette3D {
  themeId: string;
  canvasHex: string;
  primaryHex: string;
  goldHex: string;
  accentHex: string;
  accentSoftHex: string;
}

function readActiveCbtPalette(): ThemePalette3D {
  if (typeof window === "undefined") {
    return {
      themeId: "navy-gold",
      canvasHex: "#dce8f4",
      primaryHex: "#0f2b5b",
      goldHex: "#eab308",
      accentHex: "#1e3a8a",
      accentSoftHex: "#eef2ff",
    };
  }
  const root = document.documentElement;
  const themeId = root.dataset.theme || "navy-gold";
  const styles = getComputedStyle(root);
  const readVar = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  return {
    themeId,
    canvasHex: themeId === "warm-paper" ? "#eae4d8" : "#dce8f4",
    primaryHex: readVar("--cbt-exam-top", "#0f2b5b"),
    goldHex: readVar("--cbt-header-accent", "#eab308"),
    accentHex: readVar("--cbt-accent", "#1e3a8a"),
    accentSoftHex: readVar("--cbt-accent-soft", "#eef2ff"),
  };
}

/**
 * Membuat tekstur lantai parket kayu hangat bergaya interior ruang kelas modern.
 */
function createWoodParquetTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = "#b98958";
    ctx.fillRect(0, 0, 512, 512);

    const plankRows = 8;
    const plankCols = 3;
    const rowH = 512 / plankRows;
    const colW = 512 / plankCols;
    const tones = ["#b88755", "#c49462", "#ad7c4b", "#c99b6a", "#b3814f", "#be8d5b"];

    for (let r = 0; r < plankRows; r++) {
      const offsetX = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= plankCols; c++) {
        const px = c * colW + offsetX;
        const py = r * rowH;
        const tone = tones[(r * 5 + c + 12) % tones.length];
        ctx.fillStyle = tone;
        ctx.fillRect(px, py, colW, rowH);

        // Serat kayu halus horizontal
        ctx.strokeStyle = "rgba(84, 52, 24, 0.14)";
        ctx.lineWidth = 1;
        for (let g = 6; g < rowH; g += 9) {
          ctx.beginPath();
          ctx.moveTo(px, py + g);
          ctx.bezierCurveTo(
            px + colW * 0.35,
            py + g + ((r + g) % 3) - 1,
            px + colW * 0.7,
            py + g - ((c + g) % 3) + 1,
            px + colW,
            py + g
          );
          ctx.stroke();
        }

        // Nat antar papan kayu
        ctx.strokeStyle = "rgba(74, 46, 20, 0.32)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px + 0.5, py + 0.5, colW - 1, rowH - 1);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Tekstur kemeja putih seragam SMK lengkap dengan kerah, dasi abu-abu, dan badge saku.
 */
function createSmkShirtTexture(isIdle = false): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = isIdle ? "#eef2f6" : "#f8fafc";
    ctx.fillRect(0, 0, 128, 128);

    // Garis kancing tengah
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(61, 18, 6, 110);

    // Kerah kemeja
    ctx.fillStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(64, 20);
    ctx.lineTo(88, 0);
    ctx.closePath();
    ctx.fill();

    // Dasi abu-abu khas SMA/SMK
    ctx.fillStyle = "#64748b";
    ctx.beginPath();
    ctx.moveTo(57, 14);
    ctx.lineTo(71, 14);
    ctx.lineTo(68, 86);
    ctx.lineTo(64, 96);
    ctx.lineTo(60, 86);
    ctx.closePath();
    ctx.fill();

    // Saku kiri & badge OSIS kecil
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2;
    ctx.strokeRect(78, 34, 24, 26);
    ctx.fillStyle = "#eab308";
    ctx.fillRect(85, 41, 10, 10);
    ctx.fillStyle = "#1d4ed8";
    ctx.fillRect(87, 43, 6, 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Tekstur seragam pengawas ASN sesuai jadwal hari:
 * Senin-Selasa: PDH Keki | Rabu: Putih Hitam | Kamis: Batik | Jumat: Kostum Sepakbola
 */
function createAsnUniformTexture(spec: AsnUniformSpec): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    if (spec.kind === "keki") {
      ctx.fillStyle = "#b89d6b";
      ctx.fillRect(0, 0, 256, 256);
      // Lipatan kancing tengah & kerah PDH
      ctx.fillStyle = "#a38756";
      ctx.fillRect(122, 24, 12, 232);
      // Epaulette bahu
      ctx.fillStyle = "#8a6f42";
      ctx.fillRect(0, 0, 62, 18);
      ctx.fillRect(194, 0, 62, 18);
      // Dua saku dada PDH + papan nama hitam + pin Korpri emas
      ctx.fillStyle = "#ab8f5d";
      ctx.strokeStyle = "#7c6238";
      ctx.lineWidth = 3;
      ctx.fillRect(36, 64, 58, 62);
      ctx.strokeRect(36, 64, 58, 62);
      ctx.fillRect(162, 64, 58, 62);
      ctx.strokeRect(162, 64, 58, 62);
      // Papan nama dada kanan
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(42, 46, 46, 12);
      // Pin Korpri emas di dada kiri
      ctx.fillStyle = "#eab308";
      ctx.beginPath();
      ctx.arc(190, 50, 8, 0, Math.PI * 2);
      ctx.fill();
      // Ikat pinggang bawah
      ctx.fillStyle = "#292524";
      ctx.fillRect(0, 232, 256, 24);
      ctx.fillStyle = "#d97706";
      ctx.fillRect(114, 234, 28, 20);
    } else if (spec.kind === "putih_hitam") {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(122, 26, 12, 230);
      // Kerah putih rapi
      ctx.fillStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.moveTo(86, 0);
      ctx.lineTo(128, 34);
      ctx.lineTo(170, 0);
      ctx.closePath();
      ctx.fill();
      // Papan nama hitam & saku
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(42, 54, 48, 13);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 3;
      ctx.strokeRect(162, 70, 54, 58);
      ctx.fillStyle = "#eab308";
      ctx.beginPath();
      ctx.arc(189, 54, 8, 0, Math.PI * 2);
      ctx.fill();
      // Sabuk hitam
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 234, 256, 22);
    } else if (spec.kind === "sepakbola") {
      // Kostum sepakbola bergaris biru-navy dengan aksen kuning emas & nomor dada
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = "#1e3a8a";
      for (let x = 0; x < 256; x += 44) {
        ctx.fillRect(x, 0, 20, 256);
      }
      // Garis kerah V-neck & bahu kuning emas
      ctx.fillStyle = "#facc15";
      ctx.fillRect(0, 0, 256, 14);
      ctx.beginPath();
      ctx.moveTo(92, 10);
      ctx.lineTo(128, 46);
      ctx.lineTo(164, 10);
      ctx.lineTo(150, 10);
      ctx.lineTo(128, 32);
      ctx.lineTo(106, 10);
      ctx.closePath();
      ctx.fill();
      // Lambang klub / sekolah di dada kiri
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(186, 66, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1e3a8a";
      ctx.beginPath();
      ctx.arc(186, 66, 10, 0, Math.PI * 2);
      ctx.fill();
      // Garis sponsor & nomor dada/punggung putih
      ctx.fillStyle = "#ffffff";
      ctx.font = "900 76px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("10", 128, 178);
      // List emas bawah jersey
      ctx.fillStyle = "#facc15";
      ctx.fillRect(0, 238, 256, 18);
    } else {
      // Batik ASN motif parang & kawung soga-emas-navy
      ctx.fillStyle = "#3b2316";
      ctx.fillRect(0, 0, 256, 256);

      // Motif diagonal parang emas & krem
      for (let y = -64; y < 320; y += 36) {
        ctx.strokeStyle = "#d99b38";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y + 84);
        ctx.stroke();

        ctx.strokeStyle = "#1e3a5f";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(0, y + 18);
        ctx.lineTo(256, y + 102);
        ctx.stroke();
      }

      // Motif cecek bunga kawung
      for (let gx = 18; gx < 256; gx += 36) {
        for (let gy = 18; gy < 256; gy += 36) {
          ctx.fillStyle = "#f5d796";
          ctx.beginPath();
          ctx.arc(gx, gy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#d97706";
          ctx.beginPath();
          ctx.arc(gx + 10, gy + 10, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Kancing tengah batik
      ctx.fillStyle = "rgba(30, 20, 14, 0.65)";
      ctx.fillRect(123, 0, 10, 256);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTextSprite(
  title: string,
  subtitle: string,
  badgeHex: string,
  highlighted: boolean,
  palette: ThemePalette3D
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = highlighted
      ? palette.accentSoftHex
      : "rgba(255, 255, 255, 0.96)";
    ctx.strokeStyle = highlighted ? palette.accentHex : "#cbd5e1";
    ctx.lineWidth = highlighted ? 5 : 2.5;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = badgeHex;
    ctx.beginPath();
    ctx.roundRect(14, 16, 12, canvas.height - 32, 6);
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    ctx.font = "700 24px system-ui, -apple-system, sans-serif";
    ctx.textBaseline = "middle";
    const safeTitle = title.length > 18 ? `${title.slice(0, 17).trim()}..` : title;
    ctx.fillText(safeTitle, 38, 36);

    ctx.fillStyle = "#475569";
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(subtitle, 38, 66);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.35, 0.72, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createZoneSignSprite(
  kelasName: string,
  count: number,
  palette: ThemePalette3D
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = palette.primaryHex;
    ctx.beginPath();
    ctx.roundRect(12, 12, canvas.width - 24, canvas.height - 24, 22);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 28px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    const label =
      kelasName.length > 26
        ? `${kelasName.slice(0, 24).trim()}..`
        : kelasName;
    ctx.fillText(`${label} (${count})`, 256, 58);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.2, 0.78, 1);
  return sprite;
}

function createWhiteboardTexture(
  kelasName: string,
  palette: ThemePalette3D,
  examTitle?: string
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 280;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = palette.primaryHex;
    ctx.fillRect(0, 0, canvas.width, 28);
    ctx.fillStyle = palette.goldHex;
    ctx.fillRect(0, 28, canvas.width, 6);

    ctx.fillStyle = palette.accentHex;
    ctx.font = "700 24px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("RUANG UJIAN CBT SMKN 3 KOTAMOBAGU", 320, 82);

    ctx.fillStyle = "#0f172a";
    ctx.font = "700 28px system-ui, -apple-system, sans-serif";
    const kLabel =
      kelasName.length > 32 ? `${kelasName.slice(0, 30)}..` : kelasName;
    ctx.fillText(kLabel, 320, 134);

    if (examTitle) {
      ctx.fillStyle = "#334155";
      ctx.font = "600 21px system-ui, -apple-system, sans-serif";
      const eLabel =
        examTitle.length > 42 ? `${examTitle.slice(0, 40)}..` : examTitle;
      ctx.fillText(eLabel, 320, 178);
    }

    ctx.fillStyle = "#475569";
    ctx.font = "500 18px system-ui, -apple-system, sans-serif";
    ctx.fillText("Harap tenang dan kerjakan secara mandiri", 320, 228);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createClockTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#1e293b";
    ctx.stroke();

    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(64, 28);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(90, 56);
    ctx.stroke();

    ctx.fillStyle = "#e11d48";
    ctx.beginPath();
    ctx.arc(64, 64, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProctorTagTexture(
  bgHex: string,
  borderHex: string,
  text: string
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = bgHex;
    ctx.beginPath();
    ctx.roundRect(8, 8, 344, 56, 14);
    ctx.fill();
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 19px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    const safe = text.length > 30 ? `${text.slice(0, 28).trim()}..` : text;
    ctx.fillText(safe, 180, 43);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createProctorTagSprite(
  palette: ThemePalette3D,
  uniformLabel: string
): THREE.Sprite {
  const tex = createProctorTagTexture(
    palette.primaryHex,
    palette.goldHex,
    `Pengawas • ${uniformLabel}`
  );
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.15, 0.44, 1);
  sprite.renderOrder = 15;
  return sprite;
}

function updateProctorTagSprite(
  sprite: THREE.Sprite,
  bgHex: string,
  borderHex: string,
  text: string
): void {
  const mat = sprite.material as THREE.SpriteMaterial;
  mat.map?.dispose();
  mat.map = createProctorTagTexture(bgHex, borderHex, text);
  mat.needsUpdate = true;
}

interface ProctorRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftLeg?: THREE.Mesh;
  rightLeg?: THREE.Mesh;
  skirt?: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  clipboard: THREE.Mesh;
  tagSprite: THREE.Sprite;
  inspectRing: THREE.Mesh;
  isFemale: boolean;
}

type ProctorMode =
  | "seated"
  | "patrol"
  | "alert_walk"
  | "alert_inspect"
  | "returning";

interface ProctorRuntimeState {
  kelasKey: string;
  x: number;
  z: number;
  rotY: number;
  walkPhase: number;
  mode: ProctorMode;
  waypoints: ProctorWaypoint[];
  waypointIdx: number;
  pauseRemainingSec: number;
  nextPatrolAtMs: number;
  activeAlert: ProctorAlertTarget | null;
  currentTagKey: string;
  uniformLabel: string;
  palette: ThemePalette3D;
  home: ProctorWaypoint;
  zone: MonitoringClassZone;
  rig: ProctorRig | null;
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}

/**
 * Membangun karakter Pengawas Ruang berartikulasi (bisa duduk di kursi pengawas,
 * berdiri keliling tiap 5 menit, dan menghampiri siswa terindikasi pelanggaran).
 */
function createProctorRig(params: {
  assets: PersonAssets;
  gender: PersonGender;
  variantIdx: number;
  palette: ThemePalette3D;
  uniformLabel: string;
  ringGeo: THREE.RingGeometry;
}): ProctorRig {
  const { assets, gender, variantIdx, palette, uniformLabel, ringGeo } = params;
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const skinMat = assets.skinMats[variantIdx % assets.skinMats.length];
  const hairMat = assets.hairMats[variantIdx % assets.hairMats.length];
  const isFemale = gender === "P";

  let leftLeg: THREE.Mesh | undefined;
  let rightLeg: THREE.Mesh | undefined;
  let skirt: THREE.Mesh | undefined;

  if (isFemale) {
    skirt = new THREE.Mesh(assets.standingSkirtGeo, assets.proctorPantsMat);
    skirt.position.set(0, 0.38, 0);
    skirt.scale.set(1.06, 1.05, 1.06);
    skirt.castShadow = true;
    bodyGroup.add(skirt);
  } else {
    leftLeg = new THREE.Mesh(assets.legGeo, assets.proctorPantsMat);
    leftLeg.position.set(-0.1, 0.38, 0);
    leftLeg.castShadow = true;
    bodyGroup.add(leftLeg);

    rightLeg = new THREE.Mesh(assets.legGeo, assets.proctorPantsMat);
    rightLeg.position.set(0.1, 0.38, 0);
    rightLeg.castShadow = true;
    bodyGroup.add(rightLeg);
  }

  const torso = new THREE.Mesh(assets.torsoGeo, assets.proctorUniformMat);
  torso.position.set(0, 1.0, 0);
  torso.scale.set(1.08, 1.08, 1.05);
  torso.castShadow = true;
  bodyGroup.add(torso);

  const leftArm = new THREE.Mesh(assets.armGeo, assets.proctorUniformMat);
  leftArm.position.set(-0.27, 0.96, 0.06);
  leftArm.rotation.x = -0.35;
  bodyGroup.add(leftArm);

  const rightArm = new THREE.Mesh(assets.armGeo, assets.proctorUniformMat);
  rightArm.position.set(0.25, 0.98, 0.22);
  rightArm.rotation.x = -1.05;
  bodyGroup.add(rightArm);

  const clipboard = new THREE.Mesh(assets.clipboardGeo, assets.clipboardMat);
  clipboard.position.set(0.16, 0.95, 0.42);
  clipboard.rotation.x = -0.5;
  bodyGroup.add(clipboard);

  const head = new THREE.Mesh(assets.headGeo, skinMat);
  head.position.set(0, 1.48, 0);
  head.castShadow = true;
  bodyGroup.add(head);

  if (isFemale) {
    const wrap = new THREE.Mesh(assets.hijabWrapGeo, assets.proctorHijabMat);
    wrap.position.set(0, 1.495, -0.028);
    wrap.castShadow = true;
    bodyGroup.add(wrap);

    const drape = new THREE.Mesh(assets.hijabDrapeGeo, assets.proctorHijabMat);
    drape.position.set(0, 1.29, -0.01);
    drape.castShadow = true;
    bodyGroup.add(drape);
  } else {
    const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    hair.position.set(0, 1.52, -0.01);
    bodyGroup.add(hair);
  }

  const tagSprite = createProctorTagSprite(palette, uniformLabel);
  tagSprite.position.set(0, 2.04, 0);
  root.add(tagSprite);

  const inspectRingMat = new THREE.MeshBasicMaterial({
    color: 0xe11d48,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.78,
  });
  const inspectRing = new THREE.Mesh(ringGeo, inspectRingMat);
  inspectRing.rotation.x = -Math.PI / 2;
  inspectRing.visible = false;

  return {
    root,
    bodyGroup,
    leftLeg,
    rightLeg,
    skirt,
    leftArm,
    rightArm,
    clipboard,
    tagSprite,
    inspectRing,
    isFemale,
  };
}

function applyProctorPose(
  rig: ProctorRig,
  pose: "seated" | "walking" | "standing",
  walkPhase: number
): void {
  if (pose === "seated") {
    rig.bodyGroup.position.y = -0.22;
    rig.tagSprite.position.y = 1.88;
    if (rig.isFemale && rig.skirt) {
      rig.skirt.position.set(0, 0.36, 0.1);
      rig.skirt.rotation.x = -0.35;
    } else if (rig.leftLeg && rig.rightLeg) {
      rig.leftLeg.position.set(-0.1, 0.34, 0.16);
      rig.leftLeg.rotation.x = -1.15;
      rig.rightLeg.position.set(0.1, 0.34, 0.16);
      rig.rightLeg.rotation.x = -1.15;
    }
    rig.leftArm.position.set(-0.26, 0.94, 0.14);
    rig.leftArm.rotation.x = -0.82;
    rig.rightArm.position.set(0.24, 0.95, 0.22);
    rig.rightArm.rotation.x = -0.92;
    rig.clipboard.position.set(0.14, 0.94, 0.4);
    return;
  }

  if (pose === "walking") {
    const swing = Math.sin(walkPhase);
    rig.bodyGroup.position.y = Math.abs(swing) * 0.035;
    rig.tagSprite.position.y = 2.08;
    if (rig.isFemale && rig.skirt) {
      rig.skirt.position.set(0, 0.38, 0);
      rig.skirt.rotation.x = swing * 0.14;
    } else if (rig.leftLeg && rig.rightLeg) {
      rig.leftLeg.position.set(-0.1, 0.38, swing * 0.06);
      rig.leftLeg.rotation.x = swing * 0.48;
      rig.rightLeg.position.set(0.1, 0.38, -swing * 0.06);
      rig.rightLeg.rotation.x = -swing * 0.48;
    }
    rig.leftArm.position.set(-0.27, 0.96, 0.04);
    rig.leftArm.rotation.x = -swing * 0.42;
    rig.rightArm.position.set(0.25, 0.98, 0.22);
    rig.rightArm.rotation.x = -1.02 + swing * 0.08;
    rig.clipboard.position.set(0.16, 0.96, 0.42);
    return;
  }

  // Berdiri tenang / memeriksa meja siswa
  rig.bodyGroup.position.y = 0;
  rig.tagSprite.position.y = 2.08;
  if (rig.isFemale && rig.skirt) {
    rig.skirt.position.set(0, 0.38, 0);
    rig.skirt.rotation.x = 0;
  } else if (rig.leftLeg && rig.rightLeg) {
    rig.leftLeg.position.set(-0.1, 0.38, 0);
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.position.set(0.1, 0.38, 0);
    rig.rightLeg.rotation.x = 0;
  }
  rig.leftArm.position.set(-0.27, 0.96, 0.08);
  rig.leftArm.rotation.x = -0.35;
  rig.rightArm.position.set(0.25, 1.0, 0.24);
  rig.rightArm.rotation.x = -1.18;
  rig.clipboard.position.set(0.16, 0.98, 0.43);
}

/**
 * Tanaman hias pot hijau bergaya interior modern untuk sudut dan tepi ruangan.
 */
function createPottedPlantMesh(assets: {
  potGeo: THREE.CylinderGeometry;
  soilGeo: THREE.CylinderGeometry;
  leafGeo: THREE.ConeGeometry;
  potMat: THREE.MeshStandardMaterial;
  soilMat: THREE.MeshStandardMaterial;
  leafMats: THREE.MeshStandardMaterial[];
}, scale = 1): THREE.Group {
  const plant = new THREE.Group();

  const pot = new THREE.Mesh(assets.potGeo, assets.potMat);
  pot.position.y = 0.28;
  pot.receiveShadow = true;
  plant.add(pot);

  const soil = new THREE.Mesh(assets.soilGeo, assets.soilMat);
  soil.position.y = 0.54;
  plant.add(soil);

  // Daun bertingkat membentuk rumpun palem / monstera indoor (tanpa castShadow agar ringan di GPU)
  const leafCount = 7;
  for (let i = 0; i < leafCount; i++) {
    const angle = (i / leafCount) * Math.PI * 2 + (i % 2) * 0.2;
    const tier = i % 3;
    const leaf = new THREE.Mesh(
      assets.leafGeo,
      assets.leafMats[i % assets.leafMats.length]
    );
    const height = 0.85 + tier * 0.26;
    const tilt = 0.28 + tier * 0.14;
    leaf.position.set(
      Math.cos(angle) * (0.12 + tier * 0.06),
      0.56 + height * 0.42,
      Math.sin(angle) * (0.12 + tier * 0.06)
    );
    leaf.scale.set(0.85 + tier * 0.12, height, 0.28);
    leaf.rotation.y = -angle;
    leaf.rotation.z = -tilt;
    plant.add(leaf);
  }

  plant.scale.setScalar(scale);
  return plant;
}

interface PersonAssets {
  headGeo: THREE.SphereGeometry;
  hairCapGeo: THREE.SphereGeometry;
  femaleHairBackGeo: THREE.CylinderGeometry;
  hijabWrapGeo: THREE.SphereGeometry;
  hijabDrapeGeo: THREE.ConeGeometry;
  torsoGeo: THREE.BoxGeometry;
  hipGeo: THREE.BoxGeometry;
  armGeo: THREE.CylinderGeometry;
  handGeo: THREE.SphereGeometry;
  legGeo: THREE.CylinderGeometry;
  shoeGeo: THREE.BoxGeometry;
  standingSkirtGeo: THREE.CylinderGeometry;
  sittingSkirtGeo: THREE.BoxGeometry;
  sittingSkirtFrontGeo: THREE.BoxGeometry;
  clipboardGeo: THREE.BoxGeometry;
  studentShirtMat: THREE.MeshStandardMaterial;
  studentIdleShirtMat: THREE.MeshStandardMaterial;
  studentGreyPantsMat: THREE.MeshStandardMaterial;
  studentHijabMat: THREE.MeshStandardMaterial;
  shoeMat: THREE.MeshStandardMaterial;
  proctorUniformMat: THREE.MeshStandardMaterial;
  proctorPantsMat: THREE.MeshStandardMaterial;
  proctorHijabMat: THREE.MeshStandardMaterial;
  clipboardMat: THREE.MeshStandardMaterial;
  skinMats: THREE.MeshStandardMaterial[];
  hairMats: THREE.MeshStandardMaterial[];
}

interface StudentRig {
  root: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  status: MonitoringSeatStatus;
  phase: number;
}

/**
 * Membangun karakter siswa SMK berseragam putih abu-abu dalam posisi duduk natural di kursi:
 * - Panggul & paha menempel rapi di dudukan kursi, kaki menekuk ke lantai lengkap dengan sepatu
 * - Perempuan berhijab putih (atau rambut panjang rapi tanpa hijab untuk siswi Agama Kristen)
 * - Sendi pinggang, bahu, dan leher terartikulasi untuk gerakan mengetik/menoleh natural.
 */
function createSeatedStudentRig(params: {
  assets: PersonAssets;
  gender: PersonGender;
  wearsHijab: boolean;
  status: MonitoringSeatStatus;
  variantIdx: number;
}): StudentRig {
  const { assets, gender, wearsHijab, status, variantIdx } = params;
  const root = new THREE.Group();

  const skinMat = assets.skinMats[variantIdx % assets.skinMats.length];
  const hairMat = assets.hairMats[variantIdx % assets.hairMats.length];
  const isFemale = gender === "P";
  const shirtMat =
    status === "belum" ? assets.studentIdleShirtMat : assets.studentShirtMat;
  const bottomMat = assets.studentGreyPantsMat;

  // 1. Bagian bawah duduk menempel pada kursi (castShadow hanya di torso agar shadow pass sangat ringan)
  if (isFemale) {
    const skirtLap = new THREE.Mesh(assets.sittingSkirtGeo, bottomMat);
    skirtLap.position.set(0, 0.51, 0.1);
    root.add(skirtLap);

    const skirtFront = new THREE.Mesh(assets.sittingSkirtFrontGeo, bottomMat);
    skirtFront.position.set(0, 0.31, 0.28);
    root.add(skirtFront);

    for (const sx of [-0.09, 0.09]) {
      const shoe = new THREE.Mesh(assets.shoeGeo, assets.shoeMat);
      shoe.position.set(sx, 0.06, 0.31);
      root.add(shoe);
    }
  } else {
    const hip = new THREE.Mesh(assets.hipGeo, bottomMat);
    hip.position.set(0, 0.51, -0.02);
    root.add(hip);

    for (const sx of [-0.095, 0.095]) {
      const thigh = new THREE.Mesh(assets.legGeo, bottomMat);
      thigh.position.set(sx, 0.51, 0.13);
      thigh.rotation.x = Math.PI / 2;
      thigh.scale.set(0.92, 0.58, 0.92);
      root.add(thigh);

      const shin = new THREE.Mesh(assets.legGeo, bottomMat);
      shin.position.set(sx, 0.27, 0.29);
      shin.scale.set(0.86, 0.62, 0.86);
      root.add(shin);

      const shoe = new THREE.Mesh(assets.shoeGeo, assets.shoeMat);
      shoe.position.set(sx, 0.06, 0.33);
      root.add(shoe);
    }
  }

  // 2. Tubuh bagian atas berporos di pinggang agar gerak condong & napas natural
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.54, -0.03);
  root.add(upperBody);

  const torso = new THREE.Mesh(assets.torsoGeo, shirtMat);
  torso.position.set(0, 0.24, 0);
  torso.castShadow = true;
  upperBody.add(torso);

  // Lengan kiri & kanan berporos di bahu
  const makeArmPivot = (sideX: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX, 0.41, 0.02);
    const arm = new THREE.Mesh(assets.armGeo, shirtMat);
    arm.position.set(0, -0.19, 0);
    pivot.add(arm);

    const hand = new THREE.Mesh(assets.handGeo, skinMat);
    hand.position.set(0, -0.4, 0);
    pivot.add(hand);

    upperBody.add(pivot);
    return pivot;
  };

  const leftArmPivot = makeArmPivot(-0.23);
  const rightArmPivot = makeArmPivot(0.23);

  // 3. Kepala berporos di leher (berhijab vs rambut perempuan non-hijab vs rambut laki-laki)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.56, 0.02);
  upperBody.add(headGroup);

  const head = new THREE.Mesh(assets.headGeo, skinMat);
  head.position.set(0, 0.09, 0);
  headGroup.add(head);

  if (isFemale && wearsHijab) {
    const wrap = new THREE.Mesh(assets.hijabWrapGeo, assets.studentHijabMat);
    wrap.position.set(0, 0.105, -0.028);
    headGroup.add(wrap);

    const drape = new THREE.Mesh(assets.hijabDrapeGeo, assets.studentHijabMat);
    drape.position.set(0, -0.1, -0.01);
    headGroup.add(drape);
  } else if (isFemale) {
    // Siswi tanpa hijab (Agama Kristen / non-Islam): rambut rapi sebahu tanpa kerudung
    const crownHair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    crownHair.position.set(0, 0.13, -0.01);
    crownHair.scale.set(1.04, 1.04, 1.06);
    headGroup.add(crownHair);

    const backHair = new THREE.Mesh(assets.femaleHairBackGeo, hairMat);
    backHair.position.set(0, -0.01, -0.055);
    headGroup.add(backHair);
  } else {
    const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    hair.position.set(0, 0.13, -0.01);
    headGroup.add(hair);
  }

  const rig: StudentRig = {
    root,
    upperBody,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    status,
    phase: variantIdx * 1.37,
  };
  applyStudentSeatedMotion(rig, 0, true);
  return rig;
}

/**
 * Menerapkan postur duduk & gerakan mikro natural siswa sesuai status ujian.
 */
function applyStudentSeatedMotion(
  rig: StudentRig,
  elapsedSec: number,
  staticOnly: boolean
): void {
  const t = staticOnly ? 0 : elapsedSec;
  const p = rig.phase;
  const breath = staticOnly ? 0 : Math.sin(t * 1.85 + p) * 0.007;
  rig.upperBody.position.y = 0.54 + breath;

  if (rig.status === "terkunci") {
    rig.upperBody.rotation.x = 0.04;
    rig.leftArmPivot.rotation.set(-0.92, 0, 0.06);
    const wave = staticOnly ? 0 : Math.sin(t * 2.2 + p) * 0.05;
    rig.rightArmPivot.rotation.set(-2.45 + wave, 0, -0.18);
    rig.headGroup.rotation.set(
      -0.04,
      staticOnly ? 0 : Math.sin(t * 0.9 + p) * 0.18,
      0
    );
    return;
  }

  if (rig.status === "selesai") {
    rig.upperBody.rotation.x = -0.06;
    rig.leftArmPivot.rotation.set(-0.56, 0, 0.08);
    rig.rightArmPivot.rotation.set(-0.56, 0, -0.08);
    rig.headGroup.rotation.set(
      0.02,
      staticOnly ? 0 : Math.sin(t * 0.45 + p) * 0.22,
      0
    );
    return;
  }

  if (rig.status === "idle") {
    rig.upperBody.rotation.x = 0.03;
    rig.leftArmPivot.rotation.set(-0.76, 0, 0.06);
    rig.rightArmPivot.rotation.set(-0.76, 0, -0.06);
    rig.headGroup.rotation.set(
      0.06,
      staticOnly ? 0.12 : Math.sin(t * 0.38 + p) * 0.3,
      staticOnly ? 0 : Math.sin(t * 0.3 + p) * 0.04
    );
    return;
  }

  if (rig.status === "belum") {
    rig.upperBody.rotation.x = 0.02;
    rig.leftArmPivot.rotation.set(-0.82, 0, 0.12);
    rig.rightArmPivot.rotation.set(-0.82, 0, -0.12);
    rig.headGroup.rotation.set(
      -0.02,
      staticOnly ? 0 : Math.sin(t * 0.5 + p) * 0.16,
      0
    );
    return;
  }

  // Status 'mengerjakan': mengetik halus bergantian dengan jeda baca layar natural
  rig.upperBody.rotation.x = 0.11;
  const typingBurst = staticOnly ? 0 : Math.max(0, Math.sin(t * 0.72 + p));
  const leftType = staticOnly ? 0 : Math.sin(t * 5.2 + p) * 0.045 * typingBurst;
  const rightType = staticOnly ? 0 : Math.cos(t * 4.6 + p) * 0.045 * typingBurst;
  rig.leftArmPivot.rotation.set(-1.08 + leftType, 0, 0.12);
  rig.rightArmPivot.rotation.set(-1.08 + rightType, 0, -0.12);
  rig.headGroup.rotation.set(
    0.05 + (staticOnly ? 0 : Math.sin(t * 0.85 + p) * 0.055),
    staticOnly ? 0 : Math.sin(t * 0.52 + p) * 0.09,
    0
  );
}

/**
 * Kanvas WebGL Three.js dengan ruang interior aula kelas modern berlantai parket kayu,
 * jendela kaca penuh berbingkai hitam, plafon lampu LED, tanaman indoor,
 * siswa SMK berseragam putih abu-abu (L/P berhijab), serta pengawas ASN sesuai jadwal hari.
 */
export default function Monitoring3DScene({
  seats,
  zones,
  examTitle,
  patrolTriggerSeq = 0,
  performanceMode = "balanced",
  nonHijabStudentIds,
  isNonIslamicExam = false,
  selectedStudentId,
  spotlightStudentId = null,
  labelMode,
  cameraPreset,
  focusRequest,
  onSelectStudent,
}: Monitoring3DSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);
  const [themeRevision, setThemeRevision] = useState(0);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const hallGroupRef = useRef<THREE.Group | null>(null);
  const dynamicGroupRef = useRef<THREE.Group | null>(null);
  const ceilingGroupRef = useRef<THREE.Group | null>(null);
  const selectRingMeshRef = useRef<THREE.Mesh | null>(null);
  const proctorAgentsRef = useRef<Map<string, ProctorRuntimeState>>(new Map());
  const studentRigsRef = useRef<StudentRig[]>([]);
  const reducedMotionRef = useRef(false);
  const performanceModeRef = useRef<PerformanceMode>(performanceMode);
  performanceModeRef.current = performanceMode;

  // Cache tekstur kanvas bersama agar tidak digambar & di-upload ulang ke GPU setiap refresh data
  const sharedTexturesRef = useRef<{
    smkShirt?: THREE.CanvasTexture;
    smkIdleShirt?: THREE.CanvasTexture;
    clock?: THREE.CanvasTexture;
    asnUniform?: THREE.CanvasTexture;
    asnUniformKind?: string;
    set: Set<THREE.Texture>;
  }>({ set: new Set() });

  const hallBounds = useMemo(() => {
    let minX = -6;
    let maxX = 6;
    let minZ = -6;
    let maxZ = 6;
    if (zones.length > 0) {
      minX = Math.min(...zones.map((z) => z.bounds.minX - 1.2));
      maxX = Math.max(...zones.map((z) => z.bounds.maxX + 1.2));
      minZ = Math.min(...zones.map((z) => z.bounds.minZ - 2.1));
      maxZ = Math.max(...zones.map((z) => z.bounds.maxZ + 1.4));
    }
    const hallMinX = minX - 4.4;
    const hallMaxX = maxX + 4.8;
    const hallMinZ = minZ - 4.2;
    const hallMaxZ = maxZ + 4.8;
    const width = Math.max(22, hallMaxX - hallMinX);
    const depth = Math.max(18, hallMaxZ - hallMinZ);
    const centerX = (hallMinX + hallMaxX) / 2;
    const centerZ = (hallMinZ + hallMaxZ) / 2;
    const height = Math.max(7.4, Math.min(9.2, width * 0.26));
    return {
      width,
      depth,
      centerX,
      centerZ,
      height,
      maxZ: hallMaxZ,
      hasZones: zones.length > 0,
      signature: `${hallMinX.toFixed(1)}:${hallMaxX.toFixed(1)}:${hallMinZ.toFixed(1)}:${hallMaxZ.toFixed(1)}`,
    };
  }, [zones]);

  // Sinkronisasi langsung ketika tema CBT (data-theme) berubah di documentElement
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const onMqChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
    };
    mq.addEventListener("change", onMqChange);

    const observer = new MutationObserver(() => {
      setThemeRevision((v) => v + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => {
      mq.removeEventListener("change", onMqChange);
      observer.disconnect();
    };
  }, []);
  const hallMetricsRef = useRef({
    centerX: 0,
    centerZ: 0,
    width: 24,
    depth: 20,
    height: 7.2,
    maxZ: 10,
  });
  const hasFramedInitialRef = useRef(false);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const hitMeshesRef = useRef<THREE.Object3D[]>([]);
  const seatPositionsRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const cameraAnimRef = useRef<{
    active: boolean;
    targetPos: THREE.Vector3;
    targetLook: THREE.Vector3;
  }>({
    active: false,
    targetPos: new THREE.Vector3(),
    targetLook: new THREE.Vector3(),
  });
  const onSelectRef = useRef(onSelectStudent);
  onSelectRef.current = onSelectStudent;

  // Inisialisasi renderer, kamera, pencahayaan alami interior, dan OrbitControls
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.setPixelRatio(
      performanceModeRef.current === "light"
        ? 1
        : Math.min(window.devicePixelRatio || 1, 1.5)
    );
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = performanceModeRef.current !== "light";
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    rendererRef.current = renderer;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const skyColor = new THREE.Color("#dbe7f3");
    scene.background = skyColor;
    scene.fog = new THREE.Fog(skyColor, 55, 130);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      240
    );
    camera.position.set(1.5, 5.4, 15.5);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 3.5;
    controls.maxDistance = 64;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.target.set(0, 1.1, -1.5);
    // Hentikan animasi kamera otomatis bila user menggerakkan kamera manual
    const handleControlStart = () => {
      cameraAnimRef.current.active = false;
    };
    controls.addEventListener("start", handleControlStart);
    controlsRef.current = controls;

    // Pencahayaan interior modern hangat (shadow map 1024px hemat GPU)
    const hemi = new THREE.HemisphereLight(0xfffaf0, 0x9c7b56, 1.15);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e0, 1.25);
    sun.position.set(28, 22, 14);
    sun.castShadow = performanceModeRef.current !== "light";
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.bias = -0.0006;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 110;
    sun.shadow.camera.left = -36;
    sun.shadow.camera.right = 36;
    sun.shadow.camera.top = 36;
    sun.shadow.camera.bottom = -36;
    scene.add(sun);
    sunLightRef.current = sun;

    const fillLight = new THREE.DirectionalLight(0xeef6ff, 0.42);
    fillLight.position.set(-20, 14, -12);
    scene.add(fillLight);

    const hallGroup = new THREE.Group();
    scene.add(hallGroup);
    hallGroupRef.current = hallGroup;

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);
    dynamicGroupRef.current = dynamicGroup;

    // Cincin seleksi tunggal yang dipindah instan tanpa rebuild scene 3D saat klik siswa
    const selectRingGeo = new THREE.RingGeometry(1.05, 1.24, 32);
    const selectRingMat = new THREE.MeshBasicMaterial({
      color: 0x1e3a8a,
      side: THREE.DoubleSide,
    });
    const selectRingMesh = new THREE.Mesh(selectRingGeo, selectRingMat);
    selectRingMesh.rotation.x = -Math.PI / 2;
    selectRingMesh.visible = false;
    scene.add(selectRingMesh);
    selectRingMeshRef.current = selectRingMesh;

    // Interaksi klik / tap memilih meja siswa (hover raycast di-throttle tiap 60ms)
    const raycaster = new THREE.Raycaster();
    const pointerDownPos = { x: 0, y: 0 };
    let isPointerDown = false;
    let lastHoverRaycastMs = 0;

    function handlePointerDown(e: PointerEvent) {
      isPointerDown = true;
      pointerDownPos.x = e.clientX;
      pointerDownPos.y = e.clientY;
    }

    function handlePointerUp(e: PointerEvent) {
      isPointerDown = false;
      const moved = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y
      );
      if (moved > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(hitMeshesRef.current, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData?.studentId) {
          obj = obj.parent;
        }
        if (obj?.userData?.studentId) {
          onSelectRef.current(obj.userData.studentId as string);
          return;
        }
      }
      onSelectRef.current(null);
    }

    function handlePointerMove(e: PointerEvent) {
      if (isPointerDown) return;
      const now = performance.now();
      if (now - lastHoverRaycastMs < 60) return;
      lastHoverRaycastMs = now;

      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(hitMeshesRef.current, true);
      renderer.domElement.style.cursor = hits.length > 0 ? "pointer" : "grab";
    }

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    let prevFrameMs = performance.now();
    let lastRenderMs = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (typeof document !== "undefined" && document.hidden) return;

      const perfNow = performance.now();
      if (performanceModeRef.current === "light" && perfNow - lastRenderMs < 32) {
        return;
      }
      lastRenderMs = perfNow;

      const dt = Math.min(0.05, Math.max(0.001, (perfNow - prevFrameMs) / 1000));
      prevFrameMs = perfNow;
      const wallNow = Date.now();

      if (cameraAnimRef.current.active) {
        if (reducedMotionRef.current) {
          camera.position.copy(cameraAnimRef.current.targetPos);
          controls.target.copy(cameraAnimRef.current.targetLook);
          cameraAnimRef.current.active = false;
        } else {
          camera.position.lerp(cameraAnimRef.current.targetPos, 0.11);
          controls.target.lerp(cameraAnimRef.current.targetLook, 0.11);
          if (
            camera.position.distanceTo(cameraAnimRef.current.targetPos) < 0.08 &&
            controls.target.distanceTo(cameraAnimRef.current.targetLook) < 0.08
          ) {
            cameraAnimRef.current.active = false;
          }
        }
      }

      // Perbarui animasi pengawas tiap kelas (duduk -> patroli tiap 5 menit -> respon cepat pelanggaran)
      proctorAgentsRef.current.forEach((agent) => {
        const rig = agent.rig;
        if (!rig) return;

        let pose: "seated" | "walking" | "standing" = "seated";

        if (agent.mode === "seated") {
          if (wallNow >= agent.nextPatrolAtMs) {
            agent.mode = "patrol";
            agent.waypoints = buildZonePatrolWaypoints(agent.zone);
            agent.waypointIdx = 0;
            agent.pauseRemainingSec = 0;
            agent.nextPatrolAtMs = wallNow + PROCTOR_PATROL_INTERVAL_MS;
          } else {
            agent.x = agent.home.x;
            agent.z = agent.home.z;
            agent.rotY = lerpAngle(agent.rotY, 0, dt * 6);
            pose = "seated";
          }
        }

        if (
          agent.mode === "patrol" ||
          agent.mode === "alert_walk" ||
          agent.mode === "returning"
        ) {
          const wp = agent.waypoints[agent.waypointIdx];
          if (!wp) {
            if (agent.mode === "alert_walk" && agent.activeAlert) {
              agent.mode = "alert_inspect";
              pose = "standing";
            } else {
              agent.x = agent.home.x;
              agent.z = agent.home.z;
              agent.mode = "seated";
              agent.nextPatrolAtMs = wallNow + PROCTOR_PATROL_INTERVAL_MS;
              pose = "seated";
            }
          } else if (agent.pauseRemainingSec > 0) {
            agent.pauseRemainingSec = Math.max(0, agent.pauseRemainingSec - dt);
            // Saat berhenti mengecek di lorong, hadap ke tengah barisan siswa
            const lookAngle = Math.atan2(
              agent.zone.center.x - agent.x,
              agent.zone.center.z - agent.z
            );
            agent.rotY = lerpAngle(agent.rotY, lookAngle, dt * 5);
            pose = "standing";
          } else {
            const dx = wp.x - agent.x;
            const dz = wp.z - agent.z;
            const dist = Math.hypot(dx, dz);
            const speed = agent.mode === "alert_walk" ? 2.65 : 1.55;
            const step = speed * dt;

            if (dist <= step + 0.04) {
              agent.x = wp.x;
              agent.z = wp.z;
              agent.waypointIdx += 1;
              if (wp.pauseSec && wp.pauseSec > 0) {
                agent.pauseRemainingSec = wp.pauseSec;
                pose = "standing";
              } else {
                pose = "walking";
              }
            } else {
              agent.x += (dx / dist) * step;
              agent.z += (dz / dist) * step;
              const moveAngle = Math.atan2(dx, dz);
              agent.rotY = lerpAngle(agent.rotY, moveAngle, dt * 8);
              agent.walkPhase += dt * (agent.mode === "alert_walk" ? 9.5 : 6.8);
              pose = "walking";
            }
          }
        } else if (agent.mode === "alert_inspect" && agent.activeAlert) {
          const lookAngle = Math.atan2(
            agent.activeAlert.seatX - agent.x,
            agent.activeAlert.seatZ - agent.z
          );
          agent.rotY = lerpAngle(agent.rotY, lookAngle, dt * 6);
          pose = "standing";
        }

        rig.root.position.set(agent.x, 0.08, agent.z);
        rig.root.rotation.y = agent.rotY;
        applyProctorPose(rig, pose, agent.walkPhase);

        // Sinkronisasi cincin sorot di bawah siswa yang sedang didatangi pengawas
        const showRing =
          (agent.mode === "alert_walk" || agent.mode === "alert_inspect") &&
          agent.activeAlert !== null;
        rig.inspectRing.visible = showRing;
        if (showRing && agent.activeAlert) {
          rig.inspectRing.position.set(
            agent.activeAlert.seatX,
            0.1,
            agent.activeAlert.seatZ
          );
          const ringScale = reducedMotionRef.current
            ? 1
            : 1 + Math.sin(perfNow * 0.005) * 0.04;
          rig.inspectRing.scale.setScalar(ringScale);
          const ringMat = rig.inspectRing.material as THREE.MeshBasicMaterial;
          ringMat.color.setHex(
            agent.activeAlert.priority === "terkunci" ? 0xe11d48 : 0xd97706
          );
        }

        // Perbarui teks tag status di atas pengawas hanya saat status berubah
        let nextTagKey = "standby";
        let tagBg = agent.palette.primaryHex;
        let tagBorder = agent.palette.goldHex;
        let tagText = `Pengawas • ${agent.uniformLabel}`;

        if (
          (agent.mode === "alert_walk" || agent.mode === "alert_inspect") &&
          agent.activeAlert
        ) {
          const isLocked = agent.activeAlert.priority === "terkunci";
          nextTagKey = `alert:${agent.activeAlert.studentId}:${agent.activeAlert.priority}`;
          tagBg = isLocked ? "#be123c" : "#b45309";
          tagBorder = "#fef08a";
          tagText = isLocked
            ? `Cek ${agent.activeAlert.studentName} (TERKUNCI)`
            : `Cek ${agent.activeAlert.studentName}`;
        } else if (agent.mode === "patrol") {
          nextTagKey = "patrol";
          tagBg = "#047857";
          tagBorder = "#a7f3d0";
          tagText = "Pengawas • Patroli Keliling";
        }

        if (agent.currentTagKey !== nextTagKey) {
          agent.currentTagKey = nextTagKey;
          updateProctorTagSprite(rig.tagSprite, tagBg, tagBorder, tagText);
        }
      });

      // Perbarui gerakan mikro natural siswa duduk sesuai status ujian
      const elapsedSec = perfNow * 0.001;
      for (const sRig of studentRigsRef.current) {
        applyStudentSeatedMotion(sRig, elapsedSec, reducedMotionRef.current);
      }

      // Sembunyikan plafon otomatis ketika kamera naik tinggi (misal mode Denah)
      if (ceilingGroupRef.current) {
        ceilingGroupRef.current.visible =
          camera.position.y < hallMetricsRef.current.height - 0.35;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      controls.removeEventListener("start", handleControlStart);
      selectRingGeo.dispose();
      selectRingMat.dispose();
      sharedTexturesRef.current.set.forEach((t) => t.dispose());
      sharedTexturesRef.current.set.clear();
      controls.dispose();
      renderer.dispose();
      rendererRef.current = null;
      sunLightRef.current = null;
    };
  }, []);

  // Perbarui pengaturan beban GPU secara instan saat Mode Ringan diubah
  useEffect(() => {
    const renderer = rendererRef.current;
    const sun = sunLightRef.current;
    if (!renderer) return;
    const isLight = performanceMode === "light";
    renderer.setPixelRatio(
      isLight ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
    );
    renderer.shadowMap.enabled = !isLight;
    renderer.shadowMap.needsUpdate = true;
    if (sun) {
      sun.castShadow = !isLight;
    }
  }, [performanceMode]);

  // 1. Bangun cangkang gedung aula statis (HANYA saat ukuran zona, tema, atau Mode Ringan berubah)
  useEffect(() => {
    const hallGroup = hallGroupRef.current;
    if (!hallGroup) return;

    disposeGroupChildren(hallGroup);
    ceilingGroupRef.current = null;

    const palette = readActiveCbtPalette();
    if (sceneRef.current) {
      const nextSky = new THREE.Color(palette.canvasHex);
      sceneRef.current.background = nextSky;
      sceneRef.current.fog = new THREE.Fog(nextSky, 55, 130);
    }

    const {
      width: hallWidth,
      depth: hallDepth,
      centerX: hallCenterX,
      centerZ: hallCenterZ,
      height: hallH,
      maxZ: hallMaxZ,
      hasZones,
    } = hallBounds;

    hallMetricsRef.current = {
      centerX: hallCenterX,
      centerZ: hallCenterZ,
      width: hallWidth,
      depth: hallDepth,
      height: hallH,
      maxZ: hallMaxZ,
    };

    // Bingkai kamera awal begitu zona kelas termuat agar langsung berada di dalam ruangan
    if (
      !hasFramedInitialRef.current &&
      hasZones &&
      cameraRef.current &&
      controlsRef.current
    ) {
      hasFramedInitialRef.current = true;
      const camY = Math.min(hallH - 1.2, Math.max(5.0, hallDepth * 0.27));
      cameraRef.current.position.set(
        hallCenterX + hallWidth * 0.06,
        camY,
        hallMaxZ + 1.4
      );
      controlsRef.current.target.set(
        hallCenterX,
        1.1,
        hallCenterZ - hallDepth * 0.06
      );
      controlsRef.current.update();
    }

    const isLight = performanceMode === "light";
    const hallFloorTex = createWoodParquetTexture(
      Math.max(4, Math.round(hallWidth / 3.4)),
      Math.max(4, Math.round(hallDepth / 3.4))
    );
    const hallFloorMat = new THREE.MeshStandardMaterial({
      map: hallFloorTex,
      roughness: 0.46,
      metalness: 0.04,
    });
    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.45,
      metalness: 0.3,
    });
    const architecturalGlassMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      emissive: 0xf0f9ff,
      emissiveIntensity: 0.16,
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
    });
    const corridorWallMat = new THREE.MeshStandardMaterial({
      color: 0xeae4da,
      roughness: 0.88,
    });
    const woodBeamMat = new THREE.MeshStandardMaterial({
      color: 0x8f6642,
      roughness: 0.58,
    });
    const ceilingPlasterMat = new THREE.MeshStandardMaterial({
      color: 0xf4efe8,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const ledLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff8e7,
      emissiveIntensity: 1.05,
      roughness: 0.2,
    });

    // Lantai parket kayu utama seluruh aula + koridor luar
    const mainFloorGeo = new THREE.PlaneGeometry(hallWidth + 10, hallDepth + 10);
    const mainFloor = new THREE.Mesh(mainFloorGeo, hallFloorMat);
    mainFloor.rotation.x = -Math.PI / 2;
    mainFloor.position.set(hallCenterX, 0, hallCenterZ);
    mainFloor.receiveShadow = true;
    hallGroup.add(mainFloor);

    // Dinding Kanan: Jendela Kaca Tinggi Penuh Berbingkai Hitam
    const rightX = hallCenterX + hallWidth / 2;
    const rightGlassGeo = new THREE.BoxGeometry(0.06, hallH - 0.5, hallDepth);
    const rightGlass = new THREE.Mesh(rightGlassGeo, architecturalGlassMat);
    rightGlass.position.set(rightX, hallH / 2, hallCenterZ);
    hallGroup.add(rightGlass);

    const rightSillGeo = new THREE.BoxGeometry(0.28, 0.28, hallDepth + 0.3);
    const rightSill = new THREE.Mesh(rightSillGeo, darkFrameMat);
    rightSill.position.set(rightX, 0.14, hallCenterZ);
    hallGroup.add(rightSill);

    const rightHeader = new THREE.Mesh(rightSillGeo, darkFrameMat);
    rightHeader.position.set(rightX, hallH - 0.14, hallCenterZ);
    hallGroup.add(rightHeader);

    const rightTransomGeo = new THREE.BoxGeometry(0.14, 0.12, hallDepth);
    for (const ty of [hallH * 0.42, hallH * 0.74]) {
      const tr = new THREE.Mesh(rightTransomGeo, darkFrameMat);
      tr.position.set(rightX, ty, hallCenterZ);
      hallGroup.add(tr);
    }

    const rightBays = Math.max(4, Math.round(hallDepth / 3.6));
    const rightMullionGeo = new THREE.BoxGeometry(0.24, hallH, 0.18);
    for (let i = 0; i <= rightBays; i++) {
      const mz = hallCenterZ - hallDepth / 2 + (i * hallDepth) / rightBays;
      const mullion = new THREE.Mesh(rightMullionGeo, darkFrameMat);
      mullion.position.set(rightX, hallH / 2, mz);
      hallGroup.add(mullion);
    }

    // Dinding Kiri: Partisi Kaca Koridor
    const leftX = hallCenterX - hallWidth / 2;
    const leftGlass = new THREE.Mesh(rightGlassGeo, architecturalGlassMat);
    leftGlass.position.set(leftX, hallH / 2, hallCenterZ);
    hallGroup.add(leftGlass);

    const leftSill = new THREE.Mesh(rightSillGeo, darkFrameMat);
    leftSill.position.set(leftX, 0.14, hallCenterZ);
    hallGroup.add(leftSill);

    const leftHeader = new THREE.Mesh(rightSillGeo, darkFrameMat);
    leftHeader.position.set(leftX, hallH - 0.14, hallCenterZ);
    hallGroup.add(leftHeader);

    const leftMidRail = new THREE.Mesh(rightTransomGeo, darkFrameMat);
    leftMidRail.position.set(leftX, hallH * 0.56, hallCenterZ);
    hallGroup.add(leftMidRail);

    const leftBays = Math.max(4, Math.round(hallDepth / 3.6));
    for (let i = 0; i <= leftBays; i++) {
      const mz = hallCenterZ - hallDepth / 2 + (i * hallDepth) / leftBays;
      const mullion = new THREE.Mesh(rightMullionGeo, darkFrameMat);
      mullion.position.set(leftX, hallH / 2, mz);
      hallGroup.add(mullion);
    }

    const outerLeftWallGeo = new THREE.BoxGeometry(0.25, hallH, hallDepth + 6);
    const outerLeftWall = new THREE.Mesh(outerLeftWallGeo, corridorWallMat);
    outerLeftWall.position.set(leftX - 4.2, hallH / 2, hallCenterZ);
    hallGroup.add(outerLeftWall);

    // Dinding Belakang: Partisi Kaca Penuh
    const backZ = hallCenterZ - hallDepth / 2;
    const backGlassGeo = new THREE.BoxGeometry(hallWidth, hallH - 0.5, 0.06);
    const backGlass = new THREE.Mesh(backGlassGeo, architecturalGlassMat);
    backGlass.position.set(hallCenterX, hallH / 2, backZ);
    hallGroup.add(backGlass);

    const backSillGeo = new THREE.BoxGeometry(hallWidth + 0.3, 0.28, 0.28);
    const backSill = new THREE.Mesh(backSillGeo, darkFrameMat);
    backSill.position.set(hallCenterX, 0.14, backZ);
    hallGroup.add(backSill);

    const backHeader = new THREE.Mesh(backSillGeo, darkFrameMat);
    backHeader.position.set(hallCenterX, hallH - 0.14, backZ);
    hallGroup.add(backHeader);

    const backMidRailGeo = new THREE.BoxGeometry(hallWidth, 0.12, 0.14);
    const backMidRail = new THREE.Mesh(backMidRailGeo, darkFrameMat);
    backMidRail.position.set(hallCenterX, hallH * 0.56, backZ);
    hallGroup.add(backMidRail);

    const backBays = Math.max(5, Math.round(hallWidth / 3.8));
    const backMullionGeo = new THREE.BoxGeometry(0.18, hallH, 0.24);
    for (let i = 0; i <= backBays; i++) {
      const mx = hallCenterX - hallWidth / 2 + (i * hallWidth) / backBays;
      const mullion = new THREE.Mesh(backMullionGeo, darkFrameMat);
      mullion.position.set(mx, hallH / 2, backZ);
      hallGroup.add(mullion);
    }

    const outerBackWallGeo = new THREE.BoxGeometry(hallWidth + 10, hallH, 0.25);
    const outerBackWall = new THREE.Mesh(outerBackWallGeo, corridorWallMat);
    outerBackWall.position.set(hallCenterX, hallH / 2, backZ - 3.8);
    hallGroup.add(outerBackWall);

    // Plafon Balok Kayu + Lampu Panel LED (disederhanakan pada Mode Ringan)
    const ceilingGroup = new THREE.Group();
    const ceilingPlateGeo = new THREE.PlaneGeometry(hallWidth + 9, hallDepth + 9);
    const ceilingPlate = new THREE.Mesh(ceilingPlateGeo, ceilingPlasterMat);
    ceilingPlate.rotation.x = Math.PI / 2;
    ceilingPlate.position.set(hallCenterX, hallH, hallCenterZ);
    ceilingGroup.add(ceilingPlate);

    if (!isLight) {
      const beamCount = Math.max(4, Math.round(hallDepth / 4.4));
      const beamGeo = new THREE.BoxGeometry(hallWidth + 0.4, 0.34, 0.24);
      const ledStripGeo = new THREE.BoxGeometry(
        Math.min(5.2, hallWidth * 0.22),
        0.08,
        0.52
      );
      for (let b = 0; b <= beamCount; b++) {
        const bz = hallCenterZ - hallDepth / 2 + (b * hallDepth) / beamCount;
        const beam = new THREE.Mesh(beamGeo, woodBeamMat);
        beam.position.set(hallCenterX, hallH - 0.18, bz);
        ceilingGroup.add(beam);

        if (b < beamCount) {
          const panelZ = bz + hallDepth / beamCount / 2;
          for (const frac of [-0.28, 0, 0.28]) {
            const led = new THREE.Mesh(ledStripGeo, ledLightMat);
            led.position.set(hallCenterX + hallWidth * frac, hallH - 0.06, panelZ);
            ceilingGroup.add(led);
          }
        }
      }
    }
    hallGroup.add(ceilingGroup);
    ceilingGroupRef.current = ceilingGroup;

    // Tanaman Hias Pot Indoor (dilewati saat Mode Ringan untuk memangkas ~70 draw call)
    if (!isLight) {
      const plantAssets = {
        potGeo: new THREE.CylinderGeometry(0.32, 0.24, 0.56, 10),
        soilGeo: new THREE.CylinderGeometry(0.29, 0.29, 0.06, 10),
        leafGeo: new THREE.ConeGeometry(0.24, 1.0, 5),
        potMat: new THREE.MeshStandardMaterial({ color: 0xe7e5e4, roughness: 0.72 }),
        soilMat: new THREE.MeshStandardMaterial({ color: 0x3f2e21, roughness: 0.95 }),
        leafMats: [
          new THREE.MeshStandardMaterial({ color: 0x2d6a4f, roughness: 0.65 }),
          new THREE.MeshStandardMaterial({ color: 0x40916c, roughness: 0.6 }),
          new THREE.MeshStandardMaterial({ color: 0x52b788, roughness: 0.62 }),
        ],
      };

      const plantCoords: Array<[number, number, number]> = [
        [rightX - 1.05, backZ + 1.15, 1.25],
        [rightX - 1.05, hallCenterZ, 1.15],
        [rightX - 1.05, hallCenterZ + hallDepth * 0.34, 1.2],
        [leftX + 1.05, backZ + 1.15, 1.2],
        [leftX + 1.05, hallCenterZ + hallDepth * 0.24, 1.05],
        [hallCenterX - hallWidth * 0.16, backZ + 0.95, 1.0],
        [hallCenterX + hallWidth * 0.18, backZ + 0.95, 1.0],
      ];
      for (const [px, pz, sc] of plantCoords) {
        const p = createPottedPlantMesh(plantAssets, sc);
        p.position.set(px, 0, pz);
        hallGroup.add(p);
      }
    }

    return () => {
      disposeGroupChildren(hallGroup);
      ceilingGroupRef.current = null;
    };
  }, [hallBounds, performanceMode, themeRevision]);

  // 2. Bangun zona kelas, pengawas ASN, dan siswa SMK (hanya saat data siswa/status berubah)
  const selectedIdForLabel = labelMode === "selected" ? selectedStudentId : null;
  useEffect(() => {
    const group = dynamicGroupRef.current;
    if (!group) return;

    const shared = sharedTexturesRef.current;
    disposeGroupChildren(group, shared.set);

    hitMeshesRef.current = [];
    seatPositionsRef.current = new Map();
    studentRigsRef.current = [];

    const palette = readActiveCbtPalette();
    const asnUniform = getAsnProctorUniform(new Date());

    // Ambil / buat tekstur prosedural yang di-cache agar tidak digambar ulang tiap 15 detik
    if (!shared.smkShirt) {
      shared.smkShirt = createSmkShirtTexture(false);
      shared.set.add(shared.smkShirt);
    }
    if (!shared.smkIdleShirt) {
      shared.smkIdleShirt = createSmkShirtTexture(true);
      shared.set.add(shared.smkIdleShirt);
    }
    if (!shared.clock) {
      shared.clock = createClockTexture();
      shared.set.add(shared.clock);
    }
    if (!shared.asnUniform || shared.asnUniformKind !== asnUniform.kind) {
      if (shared.asnUniform) {
        shared.set.delete(shared.asnUniform);
        shared.asnUniform.dispose();
      }
      shared.asnUniform = createAsnUniformTexture(asnUniform);
      shared.asnUniformKind = asnUniform.kind;
      shared.set.add(shared.asnUniform);
    }

    const podWallMat = new THREE.MeshStandardMaterial({
      color: 0xedeae3,
      roughness: 0.85,
    });
    const podCopingMat = new THREE.MeshStandardMaterial({
      color: 0x333840,
      roughness: 0.5,
      metalness: 0.2,
    });

    // Geometri bersama meja, kursi, monitor, dan karakter manusia
    const deskTopGeo = new THREE.BoxGeometry(1.5, 0.08, 0.85);
    const deskLegGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8);
    const monitorFrameGeo = new THREE.BoxGeometry(0.68, 0.44, 0.05);
    const monitorScreenGeo = new THREE.PlaneGeometry(0.6, 0.36);
    const monitorStandGeo = new THREE.CylinderGeometry(0.03, 0.06, 0.16, 8);
    const chairSeatGeo = new THREE.BoxGeometry(0.54, 0.06, 0.5);
    const chairBackGeo = new THREE.BoxGeometry(0.52, 0.44, 0.06);
    const chairLegGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.44, 6);
    const progressBgGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
    const beaconGeo = new THREE.CylinderGeometry(0.09, 0.13, 1.55, 10);
    const ringGeo = new THREE.RingGeometry(1.05, 1.24, 24);

    const smkShirtTex = shared.smkShirt;
    const smkIdleShirtTex = shared.smkIdleShirt;
    const asnUniformTex = shared.asnUniform;
    const clockTex = shared.clock;

    const personAssets: PersonAssets = {
      headGeo: new THREE.SphereGeometry(0.155, 16, 14),
      hairCapGeo: new THREE.SphereGeometry(
        0.166,
        14,
        12,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.58
      ),
      femaleHairBackGeo: new THREE.CylinderGeometry(0.162, 0.185, 0.28, 14),
      hijabWrapGeo: new THREE.SphereGeometry(0.178, 16, 14),
      hijabDrapeGeo: new THREE.ConeGeometry(0.22, 0.34, 14),
      torsoGeo: new THREE.BoxGeometry(0.38, 0.48, 0.22),
      hipGeo: new THREE.BoxGeometry(0.34, 0.12, 0.26),
      armGeo: new THREE.CylinderGeometry(0.052, 0.048, 0.4, 10),
      handGeo: new THREE.SphereGeometry(0.045, 8, 8),
      legGeo: new THREE.CylinderGeometry(0.068, 0.058, 0.7, 10),
      shoeGeo: new THREE.BoxGeometry(0.09, 0.06, 0.18),
      standingSkirtGeo: new THREE.CylinderGeometry(0.16, 0.24, 0.7, 12),
      sittingSkirtGeo: new THREE.BoxGeometry(0.36, 0.13, 0.36),
      sittingSkirtFrontGeo: new THREE.BoxGeometry(0.34, 0.38, 0.12),
      clipboardGeo: new THREE.BoxGeometry(0.28, 0.03, 0.36),
      studentShirtMat: new THREE.MeshStandardMaterial({
        map: smkShirtTex,
        roughness: 0.7,
      }),
      studentIdleShirtMat: new THREE.MeshStandardMaterial({
        map: smkIdleShirtTex,
        roughness: 0.78,
      }),
      // Abu-abu seragam SMA/SMK
      studentGreyPantsMat: new THREE.MeshStandardMaterial({
        color: 0x64748b,
        roughness: 0.72,
      }),
      studentHijabMat: new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.65,
      }),
      shoeMat: new THREE.MeshStandardMaterial({
        color: 0x1c1917,
        roughness: 0.6,
      }),
      proctorUniformMat: new THREE.MeshStandardMaterial({
        map: asnUniformTex,
        roughness: 0.62,
      }),
      proctorPantsMat: new THREE.MeshStandardMaterial({
        color: asnUniform.pantsHex,
        roughness: 0.72,
      }),
      proctorHijabMat: new THREE.MeshStandardMaterial({
        color: asnUniform.hijabHex,
        roughness: 0.65,
      }),
      clipboardMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color(palette.goldHex),
        roughness: 0.4,
      }),
      skinMats: SKIN_TONES.map(
        (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 })
      ),
      hairMats: HAIR_TONES.map(
        (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 })
      ),
    };

    const deskTopMat = new THREE.MeshStandardMaterial({
      color: 0xc29362,
      roughness: 0.52,
    });
    const legMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      roughness: 0.55,
      metalness: 0.25,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.42,
    });
    const chairMat = new THREE.MeshStandardMaterial({
      color: 0x44403c,
      roughness: 0.68,
    });
    const selectRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(palette.primaryHex),
      side: THREE.DoubleSide,
    });

    // 7. Render tiap pod ruang kelas di dalam aula (panggung kayu + dinding sekat lis gelap + Pengawas ASN)
    zones.forEach((z, zoneIdx) => {
      const roomWidth = Math.max(5.5, z.bounds.maxX - z.bounds.minX + 1.4);
      const roomDepth = Math.max(5.2, z.bounds.maxZ - z.bounds.minZ + 1.9);
      const roomCenterX = z.center.x;
      const roomCenterZ = z.center.z - 0.35;

      // Panggung lantai kayu tipis per zona kelas
      const podTex = createWoodParquetTexture(
        Math.max(2, Math.round(roomWidth / 2.6)),
        Math.max(2, Math.round(roomDepth / 2.6))
      );
      const zoneGeo = new THREE.BoxGeometry(roomWidth, 0.08, roomDepth);
      const zoneMat = new THREE.MeshStandardMaterial({
        map: podTex,
        color: 0xf7e6d0,
        roughness: 0.5,
      });
      const zonePlate = new THREE.Mesh(zoneGeo, zoneMat);
      zonePlate.position.set(roomCenterX, 0.04, roomCenterZ);
      zonePlate.receiveShadow = true;
      group.add(zonePlate);

      const borderGeo = new THREE.EdgesGeometry(zoneGeo);
      const borderMat = new THREE.LineBasicMaterial({ color: 0x6b4c30 });
      const border = new THREE.LineSegments(borderGeo, borderMat);
      border.position.copy(zonePlate.position);
      group.add(border);

      // Dinding sekat depan kelas dengan lis coping gelap modern (height 2.55m agar ruangan terasa lega)
      const podWallH = 2.55;
      const frontWallZ = roomCenterZ - roomDepth / 2;
      const frontWallGeo = new THREE.BoxGeometry(roomWidth, podWallH, 0.16);
      const frontWall = new THREE.Mesh(frontWallGeo, podWallMat);
      frontWall.position.set(roomCenterX, podWallH / 2 + 0.04, frontWallZ);
      frontWall.receiveShadow = true;
      frontWall.castShadow = true;
      group.add(frontWall);

      const frontCopingGeo = new THREE.BoxGeometry(roomWidth + 0.06, 0.09, 0.22);
      const frontCoping = new THREE.Mesh(frontCopingGeo, podCopingMat);
      frontCoping.position.set(roomCenterX, podWallH + 0.08, frontWallZ);
      group.add(frontCoping);

      // Dinding sekat samping kiri pod kelas (juga berlis coping gelap)
      const leftWallX = roomCenterX - roomWidth / 2;
      const leftPodWallGeo = new THREE.BoxGeometry(0.16, podWallH, roomDepth);
      const leftPodWall = new THREE.Mesh(leftPodWallGeo, podWallMat);
      leftPodWall.position.set(leftWallX, podWallH / 2 + 0.04, roomCenterZ);
      leftPodWall.receiveShadow = true;
      leftPodWall.castShadow = true;
      group.add(leftPodWall);

      const leftCopingGeo = new THREE.BoxGeometry(0.22, 0.09, roomDepth + 0.06);
      const leftCoping = new THREE.Mesh(leftCopingGeo, podCopingMat);
      leftCoping.position.set(leftWallX, podWallH + 0.08, roomCenterZ);
      group.add(leftCoping);

      // Papan Tulis Whiteboard modern di dinding depan pod
      const wbWidth = Math.min(roomWidth * 0.62, 5.0);
      const wbHeight = 1.5;
      const wbFrameGeo = new THREE.BoxGeometry(wbWidth + 0.14, wbHeight + 0.14, 0.06);
      const wbFrame = new THREE.Mesh(wbFrameGeo, podCopingMat);
      wbFrame.position.set(roomCenterX, 1.56, frontWallZ + 0.1);
      group.add(wbFrame);

      const wbPlaneGeo = new THREE.PlaneGeometry(wbWidth, wbHeight);
      const wbTex = createWhiteboardTexture(z.kelasName, palette, examTitle);
      const wbMat = new THREE.MeshStandardMaterial({
        map: wbTex,
        roughness: 0.32,
      });
      const whiteboard = new THREE.Mesh(wbPlaneGeo, wbMat);
      whiteboard.position.set(roomCenterX, 1.56, frontWallZ + 0.135);
      group.add(whiteboard);

      // Jam Dinding bulat di kanan atas papan tulis (pakai tekstur clock ter-cache)
      if (roomWidth >= 7.0) {
        const clockGeo = new THREE.CircleGeometry(0.25, 20);
        const clockMat = new THREE.MeshStandardMaterial({
          map: clockTex,
          roughness: 0.4,
        });
        const wallClock = new THREE.Mesh(clockGeo, clockMat);
        wallClock.position.set(
          roomCenterX + wbWidth / 2 + 0.6,
          2.1,
          frontWallZ + 0.1
        );
        group.add(wallClock);
      }

      // Papan nama zona kelas di atas dinding sekat depan
      const sign = createZoneSignSprite(z.kelasName, z.seatCount, palette);
      sign.position.set(roomCenterX, podWallH + 0.62, frontWallZ);
      group.add(sign);

      // Meja Pengawas Ruang di depan kelas
      const proctorDeskZ = z.bounds.minZ + 0.18;
      const proctorDesk = new THREE.Mesh(
        deskTopGeo,
        new THREE.MeshStandardMaterial({
          color: 0x8f6239,
          roughness: 0.48,
        })
      );
      proctorDesk.position.set(roomCenterX, 0.78, proctorDeskZ);
      proctorDesk.scale.set(1.3, 1, 0.88);
      proctorDesk.castShadow = true;
      group.add(proctorDesk);

      for (const [lx, lz] of [
        [-0.82, -0.28],
        [0.82, -0.28],
        [-0.82, 0.28],
        [0.82, 0.28],
      ] as Array<[number, number]>) {
        const leg = new THREE.Mesh(deskLegGeo, legMat);
        leg.position.set(roomCenterX + lx, 0.38, proctorDeskZ + lz);
        group.add(leg);
      }

      // Kursi Pengawas di belakang meja depan (menghadap ke siswa +Z)
      const proctorHome = getProctorHomePosition(z);
      const pChairSeat = new THREE.Mesh(chairSeatGeo, chairMat);
      pChairSeat.position.set(proctorHome.x, 0.48, proctorHome.z);
      pChairSeat.castShadow = true;
      group.add(pChairSeat);

      const pChairBack = new THREE.Mesh(chairBackGeo, chairMat);
      pChairBack.position.set(proctorHome.x, 0.73, proctorHome.z - 0.24);
      pChairBack.castShadow = true;
      group.add(pChairBack);

      for (const [cx, cz] of [
        [-0.22, -0.2],
        [0.22, -0.2],
        [-0.22, 0.2],
        [0.22, 0.2],
      ] as Array<[number, number]>) {
        const cLeg = new THREE.Mesh(chairLegGeo, legMat);
        cLeg.position.set(proctorHome.x + cx, 0.26, proctorHome.z + cz);
        group.add(cLeg);
      }

      // Pengawas Ruang berartikulasi memakai seragam ASN sesuai hari (bergantian L/P berhijab antar kelas)
      const proctorGender: PersonGender = zoneIdx % 2 === 0 ? "P" : "L";
      const proctorRig = createProctorRig({
        assets: personAssets,
        gender: proctorGender,
        variantIdx: zoneIdx + 1,
        palette,
        uniformLabel: asnUniform.label,
        ringGeo,
      });
      group.add(proctorRig.root);
      group.add(proctorRig.inspectRing);

      // Pertahankan posisi & timer 5 menit pengawas lintas polling, namun langsung interupsi bila ada pelanggaran
      const nowMs = Date.now();
      const alertTarget = pickZoneProctorAlertTarget(z, seats, nowMs);
      const prev = proctorAgentsRef.current.get(z.kelasKey);

      const nextState: ProctorRuntimeState = prev
        ? {
            ...prev,
            home: proctorHome,
            zone: z,
            palette,
            uniformLabel: asnUniform.label,
            currentTagKey: "standby",
            rig: proctorRig,
          }
        : {
            kelasKey: z.kelasKey,
            x: proctorHome.x,
            z: proctorHome.z,
            rotY: 0,
            walkPhase: 0,
            mode: "seated",
            waypoints: [],
            waypointIdx: 0,
            pauseRemainingSec: 0,
            nextPatrolAtMs: nowMs + PROCTOR_PATROL_INTERVAL_MS + zoneIdx * 15000,
            activeAlert: null,
            currentTagKey: "standby",
            uniformLabel: asnUniform.label,
            palette,
            home: proctorHome,
            zone: z,
            rig: proctorRig,
          };

      if (alertTarget) {
        const sameTarget =
          nextState.activeAlert?.studentId === alertTarget.studentId &&
          (nextState.mode === "alert_walk" || nextState.mode === "alert_inspect");
        if (!sameTarget) {
          nextState.activeAlert = alertTarget;
          nextState.mode = "alert_walk";
          nextState.waypoints = buildProctorSafePath(
            z,
            { x: nextState.x, z: nextState.z },
            { x: alertTarget.inspectX, z: alertTarget.inspectZ }
          );
          nextState.waypointIdx = 0;
          nextState.pauseRemainingSec = 0;
        } else {
          nextState.activeAlert = alertTarget;
        }
      } else if (
        nextState.mode === "alert_walk" ||
        nextState.mode === "alert_inspect"
      ) {
        nextState.activeAlert = null;
        nextState.mode = "returning";
        nextState.waypoints = buildProctorSafePath(
          z,
          { x: nextState.x, z: nextState.z },
          proctorHome
        );
        nextState.waypointIdx = 0;
        nextState.pauseRemainingSec = 0;
      }

      proctorRig.root.position.set(nextState.x, 0.08, nextState.z);
      proctorRig.root.rotation.y = nextState.rotY;
      applyProctorPose(
        proctorRig,
        nextState.mode === "seated"
          ? "seated"
          : nextState.mode === "alert_inspect"
          ? "standing"
          : "walking",
        nextState.walkPhase
      );
      proctorAgentsRef.current.set(z.kelasKey, nextState);
    });

    // Hapus state pengawas untuk kelas yang tidak lagi tampil pada filter aktif
    const activeZoneKeys = new Set(zones.map((z) => z.kelasKey));
    proctorAgentsRef.current.forEach((_val, key) => {
      if (!activeZoneKeys.has(key)) {
        proctorAgentsRef.current.delete(key);
      }
    });

    // 8. Render tiap meja siswa + kursi + siswa SMK seragam putih abu-abu (L / P berhijab) + monitor
    seats.forEach((seat, idx) => {
      const isSelected = seat.student.id === selectedIdForLabel;
      const meta = SEAT_STATUS_META[seat.status];
      const studentGender = inferStudentGender(seat.student.nama);

      const deskGroup = new THREE.Group();
      deskGroup.position.set(seat.position.x, 0.04, seat.position.z);
      deskGroup.userData = { studentId: seat.student.id };
      seatPositionsRef.current.set(
        seat.student.id,
        new THREE.Vector3(seat.position.x, 0.95, seat.position.z)
      );

      // Alas meja kayu
      const top = new THREE.Mesh(deskTopGeo, deskTopMat);
      top.position.y = 0.74;
      top.castShadow = true;
      top.receiveShadow = true;
      deskGroup.add(top);

      // 4 Kaki meja
      for (const [lx, lz] of [
        [-0.65, -0.34],
        [0.65, -0.34],
        [-0.65, 0.34],
        [0.65, 0.34],
      ] as Array<[number, number]>) {
        const leg = new THREE.Mesh(deskLegGeo, legMat);
        leg.position.set(lx, 0.36, lz);
        deskGroup.add(leg);
      }

      // Monitor
      const stand = new THREE.Mesh(monitorStandGeo, frameMat);
      stand.position.set(0, 0.85, -0.15);
      deskGroup.add(stand);

      const frame = new THREE.Mesh(monitorFrameGeo, frameMat);
      frame.position.set(0, 1.12, -0.15);
      frame.castShadow = true;
      deskGroup.add(frame);

      const screenMat = new THREE.MeshStandardMaterial({
        color: meta.screenHex,
        emissive: meta.colorHex,
        emissiveIntensity: seat.status === "belum" ? 0.08 : 0.48,
        roughness: 0.25,
      });
      const screen = new THREE.Mesh(monitorScreenGeo, screenMat);
      screen.position.set(0, 1.12, -0.123);
      deskGroup.add(screen);

      // Kursi siswa (tanpa castShadow agar shadow map ringan)
      const chair = new THREE.Mesh(chairSeatGeo, chairMat);
      chair.position.set(0, 0.44, 0.56);
      deskGroup.add(chair);

      const chairBack = new THREE.Mesh(chairBackGeo, chairMat);
      chairBack.position.set(0, 0.69, 0.8);
      deskGroup.add(chairBack);

      for (const [cx, cz] of [
        [-0.22, 0.36],
        [0.22, 0.36],
        [-0.22, 0.76],
        [0.22, 0.76],
      ] as Array<[number, number]>) {
        const cLeg = new THREE.Mesh(chairLegGeo, legMat);
        cLeg.position.set(cx, 0.22, cz);
        deskGroup.add(cLeg);
      }

      // Karakter Siswa SMK 3D duduk rapi di kursi (Putih Abu-Abu, L/P berhijab, non-hijab untuk siswi Agama Kristen)
      const wearsHijab = shouldStudentWearHijab({
        gender: studentGender,
        studentId: seat.student.id,
        nonHijabStudentIds,
        isNonIslamicExam,
      });
      const studentRig = createSeatedStudentRig({
        assets: personAssets,
        gender: studentGender,
        wearsHijab,
        status: seat.status,
        variantIdx: idx,
      });
      studentRig.root.rotation.y = Math.PI;
      studentRig.root.position.set(0, 0, 0.6);
      deskGroup.add(studentRig.root);
      studentRigsRef.current.push(studentRig);

      // Batang progres vertikal di kanan meja
      const barBg = new THREE.Mesh(
        progressBgGeo,
        new THREE.MeshStandardMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.65,
        })
      );
      barBg.position.set(0.62, 1.28, -0.15);
      deskGroup.add(barBg);

      const fillHeight = Math.max(0.08, seat.progressRatio * 1.0);
      const barFillGeo = new THREE.BoxGeometry(0.145, fillHeight, 0.145);
      const barFillMat = new THREE.MeshStandardMaterial({
        color: meta.colorHex,
        emissive: meta.colorHex,
        emissiveIntensity: 0.3,
      });
      const barFill = new THREE.Mesh(barFillGeo, barFillMat);
      barFill.position.set(0.62, 0.78 + fillHeight / 2, -0.15);
      deskGroup.add(barFill);

      // Suar vertikal merah di meja yang TERKUNCI
      if (seat.status === "terkunci") {
        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xe11d48,
          emissive: 0xe11d48,
          emissiveIntensity: 0.75,
          transparent: true,
          opacity: 0.85,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.position.set(-0.62, 1.55, -0.15);
        deskGroup.add(beacon);
      }

      // Label nama mengambang di atas siswa & monitor
      if (labelMode === "all" || isSelected || seat.status === "terkunci") {
        const firstTwoWords = seat.student.nama
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join(" ");
        const subText =
          seat.status === "terkunci"
            ? `TERKUNCI (${seat.violationCount}x)`
            : seat.status === "belum"
            ? "Belum Mulai"
            : `${seat.answeredCount}/${seat.totalQuestions || "?"} • ${meta.label}`;
        const label = createTextSprite(
          firstTwoWords,
          subText,
          STATUS_BADGE_HEX[seat.status],
          isSelected,
          palette
        );
        label.position.set(0, 2.18, 0.1);
        deskGroup.add(label);
      }

      group.add(deskGroup);
      hitMeshesRef.current.push(deskGroup);
    });

    return () => {
      disposeGroupChildren(group, shared.set);
      [
        deskTopGeo,
        deskLegGeo,
        monitorFrameGeo,
        monitorScreenGeo,
        monitorStandGeo,
        chairSeatGeo,
        chairBackGeo,
        chairLegGeo,
        progressBgGeo,
        beaconGeo,
        ringGeo,
        personAssets.headGeo,
        personAssets.hairCapGeo,
        personAssets.femaleHairBackGeo,
        personAssets.hijabWrapGeo,
        personAssets.hijabDrapeGeo,
        personAssets.torsoGeo,
        personAssets.hipGeo,
        personAssets.armGeo,
        personAssets.handGeo,
        personAssets.legGeo,
        personAssets.shoeGeo,
        personAssets.standingSkirtGeo,
        personAssets.sittingSkirtGeo,
        personAssets.sittingSkirtFrontGeo,
        personAssets.clipboardGeo,
      ].forEach((g) => g.dispose());

      [
        podWallMat,
        podCopingMat,
        deskTopMat,
        legMat,
        frameMat,
        chairMat,
        selectRingMat,
        personAssets.studentShirtMat,
        personAssets.studentIdleShirtMat,
        personAssets.studentGreyPantsMat,
        personAssets.studentHijabMat,
        personAssets.shoeMat,
        personAssets.proctorUniformMat,
        personAssets.proctorPantsMat,
        personAssets.proctorHijabMat,
        personAssets.clipboardMat,
        ...personAssets.skinMats,
        ...personAssets.hairMats,
      ].forEach((m) => m.dispose());
    };
  }, [
    seats,
    zones,
    examTitle,
    nonHijabStudentIds,
    isNonIslamicExam,
    selectedIdForLabel,
    labelMode,
    themeRevision,
  ]);

  // Pindahkan cincin sorot meja siswa secara instan (0ms, tanpa rebuild scene 3D)
  useEffect(() => {
    const ring = selectRingMeshRef.current;
    if (!ring) return;
    const activeHighlightId = selectedStudentId || spotlightStudentId;
    if (!activeHighlightId) {
      ring.visible = false;
      return;
    }
    const seat = seats.find((s) => s.student.id === activeHighlightId);
    if (!seat) {
      ring.visible = false;
      return;
    }
    const palette = readActiveCbtPalette();
    (ring.material as THREE.MeshBasicMaterial).color.set(palette.accentHex);
    ring.position.set(seat.position.x, 0.11, seat.position.z + 0.12);
    ring.visible = true;
  }, [selectedStudentId, spotlightStudentId, seats, themeRevision]);

  // Animasi perpindahan kamera untuk preset sudut pandang
  useEffect(() => {
    if (cameraPreset.seq === 0) return;
    const m = hallMetricsRef.current;
    if (cameraPreset.kind === "top") {
      const topHeight = Math.max(18, Math.max(m.width, m.depth) * 0.92);
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(m.centerX, topHeight, m.centerZ + 0.01),
        targetLook: new THREE.Vector3(m.centerX, 0, m.centerZ),
      };
    } else {
      const camY = Math.min(m.height - 1.2, Math.max(5.0, m.depth * 0.27));
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(
          m.centerX + m.width * 0.06,
          camY,
          m.maxZ + 1.4
        ),
        targetLook: new THREE.Vector3(
          m.centerX,
          1.1,
          m.centerZ - m.depth * 0.06
        ),
      };
    }
  }, [cameraPreset, zones.length]);

  // Picu patroli keliling manual untuk seluruh pengawas yang sedang duduk standby
  useEffect(() => {
    if (patrolTriggerSeq === 0) return;
    const nowMs = Date.now();
    proctorAgentsRef.current.forEach((agent) => {
      if (agent.mode === "seated") {
        agent.mode = "patrol";
        agent.waypoints = buildZonePatrolWaypoints(agent.zone);
        agent.waypointIdx = 0;
        agent.pauseRemainingSec = 0;
        agent.nextPatrolAtMs = nowMs + PROCTOR_PATROL_INTERVAL_MS;
      }
    });
  }, [patrolTriggerSeq]);

  // Terbangkan kamera ke meja siswa tertentu dengan variasi sudut kiri/kanan halus
  useEffect(() => {
    if (!focusRequest) return;
    const pos = seatPositionsRef.current.get(focusRequest.studentId);
    if (!pos) return;
    const sideOffset = focusRequest.seq % 2 === 0 ? 2.2 : -2.2;
    cameraAnimRef.current = {
      active: true,
      targetPos: new THREE.Vector3(pos.x + sideOffset, 3.45, pos.z + 3.9),
      targetLook: new THREE.Vector3(pos.x, 1.0, pos.z),
    };
  }, [focusRequest]);

  if (webglError) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center bg-slate-50 border border-slate-200 rounded-2xl">
        <p className="text-sm font-bold text-slate-900">
          Browser Anda tidak mendukung tampilan WebGL 3D.
        </p>
        <p className="text-xs text-slate-600 mt-1 max-w-md">
          Gunakan browser modern (Chrome, Edge, Safari terbaru) atau beralih ke halaman Monitoring Tabel.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="w-full h-full touch-none select-none"
      aria-label="Kanvas Monitoring Ujian 3D"
    />
  );
}
