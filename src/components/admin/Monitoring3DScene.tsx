"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  SEAT_STATUS_META,
  type Monitoring3DThemeId,
  type MonitoringClassZone,
  type MonitoringSeatNode,
  type MonitoringSeatStatus,
} from "@/lib/monitoring-3d";

export type CameraPreset = "isometric" | "top";

interface Monitoring3DSceneProps {
  seats: MonitoringSeatNode[];
  zones: MonitoringClassZone[];
  examTitle?: string;
  sceneTheme?: Monitoring3DThemeId;
  selectedStudentId: string | null;
  labelMode: "all" | "selected";
  cameraPreset: { kind: CameraPreset; seq: number };
  focusRequest: { studentId: string; seq: number } | null;
  onSelectStudent: (studentId: string | null) => void;
}

interface RoomThemeSpec {
  canvasHex: string | null;
  outerFloorHex: number;
  gridMajorHex: number;
  gridMinorHex: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  sunHex: number;
  sunIntensity: number;
  zoneFloorHex: number;
  zoneBorderHex: number;
  wallHex: number;
  trimHex: number;
  windowHex: number;
  windowEmissiveHex: number;
  windowEmissiveIntensity: number;
  deskTopHex: number;
  deskLegHex: number;
  chairHex: number;
  frameHex: number;
  hasWalls: boolean;
  hasDeskGlassDivider: boolean;
  screenBoost: number;
  progressBgHex: number;
}

function getRoomThemeSpec(theme: Monitoring3DThemeId): RoomThemeSpec {
  switch (theme) {
    case "lab_kayu":
      return {
        canvasHex: "#f6efe6",
        outerFloorHex: 0xe6dac8,
        gridMajorHex: 0xd1bfa6,
        gridMinorHex: 0xdfd1bd,
        hemiSkyHex: 0xfffaf0,
        hemiGroundHex: 0xd6c3a8,
        hemiIntensity: 1.14,
        sunHex: 0xfff6e5,
        sunIntensity: 1.12,
        zoneFloorHex: 0xe2ccb0,
        zoneBorderHex: 0xa68a64,
        wallHex: 0xfaf5ed,
        trimHex: 0xb5946d,
        windowHex: 0xcbeafe,
        windowEmissiveHex: 0xfef3c7,
        windowEmissiveIntensity: 0.35,
        deskTopHex: 0xc89f72,
        deskLegHex: 0x5c4738,
        chairHex: 0x4a3b32,
        frameHex: 0x1c1917,
        hasWalls: true,
        hasDeskGlassDivider: true,
        screenBoost: 1.0,
        progressBgHex: 0xd6c7b4,
      };
    case "aula":
      return {
        canvasHex: "#eef4fb",
        outerFloorHex: 0xdbe5f0,
        gridMajorHex: 0xc2d0e0,
        gridMinorHex: 0xd3dfec,
        hemiSkyHex: 0xffffff,
        hemiGroundHex: 0xcbd5e1,
        hemiIntensity: 1.18,
        sunHex: 0xffffff,
        sunIntensity: 1.04,
        zoneFloorHex: 0xf1f5f9,
        zoneBorderHex: 0x64748b,
        wallHex: 0xf8fafc,
        trimHex: 0x94a3b8,
        windowHex: 0xbae6fd,
        windowEmissiveHex: 0xe0f2fe,
        windowEmissiveIntensity: 0.3,
        deskTopHex: 0xffffff,
        deskLegHex: 0x475569,
        chairHex: 0x334155,
        frameHex: 0x0f172a,
        hasWalls: false,
        hasDeskGlassDivider: false,
        screenBoost: 1.0,
        progressBgHex: 0xe2e8f0,
      };
    case "command_dark":
      return {
        canvasHex: "#0b1120",
        outerFloorHex: 0x0f172a,
        gridMajorHex: 0x1e293b,
        gridMinorHex: 0x172033,
        hemiSkyHex: 0x94a3b8,
        hemiGroundHex: 0x0f172a,
        hemiIntensity: 0.95,
        sunHex: 0xe2e8f0,
        sunIntensity: 0.85,
        zoneFloorHex: 0x111827,
        zoneBorderHex: 0x38bdf8,
        wallHex: 0x1e293b,
        trimHex: 0x334155,
        windowHex: 0x0284c7,
        windowEmissiveHex: 0x0369a1,
        windowEmissiveIntensity: 0.28,
        deskTopHex: 0x1e293b,
        deskLegHex: 0x475569,
        chairHex: 0x334155,
        frameHex: 0x020617,
        hasWalls: true,
        hasDeskGlassDivider: false,
        screenBoost: 1.85,
        progressBgHex: 0x1e293b,
      };
    case "kelas":
    default:
      return {
        canvasHex: null,
        outerFloorHex: 0xe2e8f0,
        gridMajorHex: 0xcbd5e1,
        gridMinorHex: 0xdbe3ee,
        hemiSkyHex: 0xffffff,
        hemiGroundHex: 0xcbd5e1,
        hemiIntensity: 1.12,
        sunHex: 0xfffdf8,
        sunIntensity: 1.08,
        zoneFloorHex: 0xfefefe,
        zoneBorderHex: 0x94a3b8,
        wallHex: 0xf8fafc,
        trimHex: 0xcbd5e1,
        windowHex: 0xbae6fd,
        windowEmissiveHex: 0xe0f2fe,
        windowEmissiveIntensity: 0.35,
        deskTopHex: 0xffffff,
        deskLegHex: 0x64748b,
        chairHex: 0x475569,
        frameHex: 0x1e293b,
        hasWalls: true,
        hasDeskGlassDivider: false,
        screenBoost: 1.0,
        progressBgHex: 0xe2e8f0,
      };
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
const HAIR_TONES = [0x1e293b, 0x27272a, 0x3f2e21, 0x0f172a];

interface ThemePalette3D {
  canvasHex: string;
  primaryHex: string;
  goldHex: string;
  accentHex: string;
}

function readActiveCbtPalette(): ThemePalette3D {
  if (typeof window === "undefined") {
    return {
      canvasHex: "#f4f6fb",
      primaryHex: "#0f2b5b",
      goldHex: "#eab308",
      accentHex: "#1e3a8a",
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => {
    const val = styles.getPropertyValue(name).trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(val) ? val : fallback;
  };
  return {
    canvasHex: pick("--cbt-bg", "#f4f6fb"),
    primaryHex: pick("--cbt-exam-top", "#0f2b5b"),
    goldHex: pick("--cbt-header-accent", "#eab308"),
    accentHex: pick("--cbt-accent", "#1e3a8a"),
  };
}

function createTextSprite(
  title: string,
  subtitle: string,
  accentColor: string,
  highlighted: boolean
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 104;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const r = 18;
    const w = canvas.width - 12;
    const h = canvas.height - 16;
    const x = 6;
    const y = 6;

    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = highlighted ? "#ffffff" : "rgba(255, 255, 255, 0.94)";
    ctx.fill();
    ctx.lineWidth = highlighted ? 5 : 3;
    ctx.strokeStyle = highlighted ? "#0f172a" : accentColor;
    ctx.stroke();

    ctx.fillStyle = accentColor;
    ctx.fillRect(x + 12, y + 16, 10, h - 32);

    ctx.fillStyle = "#0f172a";
    ctx.font = "700 25px system-ui, -apple-system, sans-serif";
    const clippedTitle =
      title.length > 21 ? `${title.slice(0, 19).trim()}..` : title;
    ctx.fillText(clippedTitle, x + 34, y + 40);

    ctx.fillStyle = accentColor;
    ctx.font = "600 20px system-ui, -apple-system, sans-serif";
    ctx.fillText(subtitle, x + 34, y + 70);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.98, 0.56, 1);
  sprite.renderOrder = highlighted ? 20 : 10;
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
    ctx.roundRect(8, 8, 496, 80, 18);
    ctx.fill();

    ctx.strokeStyle = palette.goldHex;
    ctx.lineWidth = 4;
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
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.4, 0.82, 1);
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

    // Garis aksen atas papan tulis mengikuti tema CBT aktif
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

    // Jarum jam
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
  tex.needsUpdate = true;
  return tex;
}

function createProctorTagSprite(palette: ThemePalette3D): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 68;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = palette.primaryHex;
    ctx.beginPath();
    ctx.roundRect(8, 8, 224, 52, 14);
    ctx.fill();
    ctx.strokeStyle = palette.goldHex;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 22px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Pengawas Ruang", 120, 42);
  }
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 0.42, 1);
  sprite.renderOrder = 15;
  return sprite;
}

interface PersonAssets {
  headGeo: THREE.SphereGeometry;
  hairCapGeo: THREE.SphereGeometry;
  torsoGeo: THREE.BoxGeometry;
  armGeo: THREE.CylinderGeometry;
  legGeo: THREE.CylinderGeometry;
  clipboardGeo: THREE.BoxGeometry;
  whiteShirtMat: THREE.MeshStandardMaterial;
  idleShirtMat: THREE.MeshStandardMaterial;
  pantsMat: THREE.MeshStandardMaterial;
  proctorBlazerMat: THREE.MeshStandardMaterial;
  proctorPantsMat: THREE.MeshStandardMaterial;
  clipboardMat: THREE.MeshStandardMaterial;
  skinMats: THREE.MeshStandardMaterial[];
  hairMats: THREE.MeshStandardMaterial[];
}

/**
 * Membangun karakter manusia 3D ringan (Siswa atau Pengawas) dari geometri bersama.
 */
function createPersonMesh(params: {
  assets: PersonAssets;
  role: "student" | "proctor";
  status?: MonitoringSeatStatus;
  variantIdx?: number;
}): THREE.Group {
  const { assets, role, status = "mengerjakan", variantIdx = 0 } = params;
  const person = new THREE.Group();

  const skinMat = assets.skinMats[variantIdx % assets.skinMats.length];
  const hairMat = assets.hairMats[variantIdx % assets.hairMats.length];

  if (role === "proctor") {
    // Pengawas berdiri tegak memakai blazer navy, memegang papan jalan di tangan
    const leftLeg = new THREE.Mesh(assets.legGeo, assets.proctorPantsMat);
    leftLeg.position.set(-0.1, 0.38, 0);
    leftLeg.castShadow = true;
    person.add(leftLeg);

    const rightLeg = new THREE.Mesh(assets.legGeo, assets.proctorPantsMat);
    rightLeg.position.set(0.1, 0.38, 0);
    rightLeg.castShadow = true;
    person.add(rightLeg);

    const torso = new THREE.Mesh(assets.torsoGeo, assets.proctorBlazerMat);
    torso.position.set(0, 1.0, 0);
    torso.scale.set(1.08, 1.08, 1.05);
    torso.castShadow = true;
    person.add(torso);

    const leftArm = new THREE.Mesh(assets.armGeo, assets.proctorBlazerMat);
    leftArm.position.set(-0.27, 0.96, 0.06);
    leftArm.rotation.x = -0.35;
    person.add(leftArm);

    const rightArm = new THREE.Mesh(assets.armGeo, assets.proctorBlazerMat);
    rightArm.position.set(0.25, 0.98, 0.22);
    rightArm.rotation.x = -1.05;
    person.add(rightArm);

    // Papan jalan / tablet pengawas di tangan kanan
    const board = new THREE.Mesh(assets.clipboardGeo, assets.clipboardMat);
    board.position.set(0.16, 0.95, 0.42);
    board.rotation.x = -0.5;
    person.add(board);

    const head = new THREE.Mesh(assets.headGeo, skinMat);
    head.position.set(0, 1.48, 0);
    head.castShadow = true;
    person.add(head);

    const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    hair.position.set(0, 1.52, -0.02);
    person.add(hair);

    return person;
  }

  // Siswa: jika 'belum', berdiri tenang di belakang kursi; jika sudah mulai, duduk di kursi
  const isStanding = status === "belum";
  const shirtMat = isStanding ? assets.idleShirtMat : assets.whiteShirtMat;

  if (isStanding) {
    const leftLeg = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    leftLeg.position.set(-0.09, 0.36, 0);
    leftLeg.castShadow = true;
    person.add(leftLeg);

    const rightLeg = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    rightLeg.position.set(0.09, 0.36, 0);
    rightLeg.castShadow = true;
    person.add(rightLeg);

    const torso = new THREE.Mesh(assets.torsoGeo, shirtMat);
    torso.position.set(0, 0.96, 0);
    torso.castShadow = true;
    person.add(torso);

    const leftArm = new THREE.Mesh(assets.armGeo, shirtMat);
    leftArm.position.set(-0.25, 0.92, 0);
    person.add(leftArm);

    const rightArm = new THREE.Mesh(assets.armGeo, shirtMat);
    rightArm.position.set(0.25, 0.92, 0);
    person.add(rightArm);

    const head = new THREE.Mesh(assets.headGeo, skinMat);
    head.position.set(0, 1.4, 0);
    head.castShadow = true;
    person.add(head);

    const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    hair.position.set(0, 1.44, 0.02);
    person.add(hair);
  } else {
    // Duduk di kursi menghadap ke arah depan (-Z di lokal grup siswa jika sudah diputar PI)
    // Kaki tertekuk duduk
    const leftThigh = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    leftThigh.position.set(-0.09, 0.48, 0.14);
    leftThigh.rotation.x = Math.PI / 2;
    leftThigh.scale.set(0.95, 0.65, 0.95);
    person.add(leftThigh);

    const rightThigh = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    rightThigh.position.set(0.09, 0.48, 0.14);
    rightThigh.rotation.x = Math.PI / 2;
    rightThigh.scale.set(0.95, 0.65, 0.95);
    person.add(rightThigh);

    const leftShin = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    leftShin.position.set(-0.09, 0.24, 0.3);
    leftShin.scale.set(0.9, 0.68, 0.9);
    person.add(leftShin);

    const rightShin = new THREE.Mesh(assets.legGeo, assets.pantsMat);
    rightShin.position.set(0.09, 0.24, 0.3);
    rightShin.scale.set(0.9, 0.68, 0.9);
    person.add(rightShin);

    const torso = new THREE.Mesh(assets.torsoGeo, shirtMat);
    torso.position.set(0, 0.78, 0);
    if (status === "mengerjakan") {
      torso.rotation.x = 0.08; // Sedikit condong fokus menatap layar
    }
    torso.castShadow = true;
    person.add(torso);

    const leftArm = new THREE.Mesh(assets.armGeo, shirtMat);
    const rightArm = new THREE.Mesh(assets.armGeo, shirtMat);
    if (status === "terkunci") {
      // Kedua lengan sedikit terangkat sebagai tanda layar terkunci / angkat tangan
      leftArm.position.set(-0.26, 0.95, 0.12);
      leftArm.rotation.set(-2.2, 0, -0.25);
      rightArm.position.set(0.26, 0.95, 0.12);
      rightArm.rotation.set(-2.2, 0, 0.25);
    } else if (status === "selesai") {
      // Duduk santai setelah selesai
      leftArm.position.set(-0.25, 0.72, 0.04);
      leftArm.rotation.x = -0.35;
      rightArm.position.set(0.25, 0.72, 0.04);
      rightArm.rotation.x = -0.35;
    } else {
      // Tangan menjulur ke meja / keyboard
      leftArm.position.set(-0.23, 0.78, 0.22);
      leftArm.rotation.x = -1.15;
      rightArm.position.set(0.23, 0.78, 0.22);
      rightArm.rotation.x = -1.15;
    }
    person.add(leftArm);
    person.add(rightArm);

    const head = new THREE.Mesh(assets.headGeo, skinMat);
    head.position.set(0, 1.2, 0.02);
    head.castShadow = true;
    person.add(head);

    const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
    hair.position.set(0, 1.24, 0);
    person.add(hair);
  }

  return person;
}

/**
 * Kanvas WebGL Three.js bertema terang bersih dengan suasana dalam ruang kelas nyata,
 * karakter siswa di depan setiap meja, serta pengawas ruang.
 */
export default function Monitoring3DScene({
  seats,
  zones,
  examTitle,
  sceneTheme = "kelas",
  selectedStudentId,
  labelMode,
  cameraPreset,
  focusRequest,
  onSelectStudent,
}: Monitoring3DSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const floorMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const dynamicGroupRef = useRef<THREE.Group | null>(null);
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

  // Inisialisasi renderer, kamera, pencahayaan kelas terang, dan controls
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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const palette = readActiveCbtPalette();
    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(palette.canvasHex);
    scene.background = bgColor;
    scene.fog = new THREE.Fog(bgColor, 48, 110);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      45,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      220
    );
    camera.position.set(17, 14, 21);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 68;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.set(0, 0.8, 0);
    controlsRef.current = controls;

    // Lantai luar & grid bangunan sekolah
    const floorGeo = new THREE.PlaneGeometry(180, 180);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.95,
      metalness: 0.0,
    });
    floorMatRef.current = floorMat;
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(140, 70, 0xcbd5e1, 0xdbe3ee);
    grid.position.y = -0.01;
    scene.add(grid);
    gridRef.current = grid;

    // Pencahayaan ruang kelas pagi hari (hangat & merata)
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.12);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const sun = new THREE.DirectionalLight(0xfffdf8, 1.08);
    sun.position.set(20, 30, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 90;
    sun.shadow.camera.left = -32;
    sun.shadow.camera.right = 32;
    sun.shadow.camera.top = 32;
    sun.shadow.camera.bottom = -32;
    scene.add(sun);
    sunLightRef.current = sun;

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);
    dynamicGroupRef.current = dynamicGroup;

    // Interaksi klik / tap memilih meja siswa
    const raycaster = new THREE.Raycaster();
    const pointerDownPos = { x: 0, y: 0 };

    function handlePointerDown(e: PointerEvent) {
      pointerDownPos.x = e.clientX;
      pointerDownPos.y = e.clientY;
      cameraAnimRef.current.active = false;
    }

    function handlePointerUp(e: PointerEvent) {
      const dist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y
      );
      if (dist > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObjects(hitMeshesRef.current, true);
      if (intersects.length > 0) {
        let obj: THREE.Object3D | null = intersects[0].object;
        while (obj && !obj.userData?.studentId) {
          obj = obj.parent;
        }
        if (obj?.userData?.studentId) {
          onSelectRef.current(String(obj.userData.studentId));
          return;
        }
      }
      onSelectRef.current(null);
    }

    function handlePointerMove(e: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObjects(hitMeshesRef.current, true);
      renderer.domElement.style.cursor = intersects.length > 0 ? "pointer" : "grab";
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
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (cameraAnimRef.current.active) {
        camera.position.lerp(cameraAnimRef.current.targetPos, 0.12);
        controls.target.lerp(cameraAnimRef.current.targetLook, 0.12);
        if (
          camera.position.distanceTo(cameraAnimRef.current.targetPos) < 0.08 &&
          controls.target.distanceTo(cameraAnimRef.current.targetLook) < 0.08
        ) {
          cameraAnimRef.current.active = false;
        }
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
      controls.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      if (gridRef.current) {
        gridRef.current.geometry.dispose();
        const gm = gridRef.current.material;
        if (Array.isArray(gm)) gm.forEach((m) => m.dispose());
        else gm.dispose();
      }
      renderer.dispose();
    };
  }, []);

  // Bangun ulang ruang kelas nyata, pengawas, dan seluruh siswa sesuai tema 3D
  useEffect(() => {
    const group = dynamicGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => {
            const sm = m as THREE.SpriteMaterial;
            const std = m as THREE.MeshStandardMaterial;
            sm.map?.dispose();
            std.map?.dispose();
            m.dispose();
          });
        } else if (mat) {
          const sm = mat as THREE.SpriteMaterial;
          const std = mat as THREE.MeshStandardMaterial;
          sm.map?.dispose();
          std.map?.dispose();
          mat.dispose();
        }
      });
    }

    hitMeshesRef.current = [];
    seatPositionsRef.current = new Map();
    const palette = readActiveCbtPalette();
    const themeSpec = getRoomThemeSpec(sceneTheme);
    const activeBgHex = themeSpec.canvasHex ?? palette.canvasHex;

    if (sceneRef.current) {
      const bgColor = new THREE.Color(activeBgHex);
      sceneRef.current.background = bgColor;
      sceneRef.current.fog = new THREE.Fog(bgColor, 48, 110);

      if (floorMatRef.current) {
        floorMatRef.current.color.setHex(themeSpec.outerFloorHex);
      }
      if (hemiLightRef.current) {
        hemiLightRef.current.color.setHex(themeSpec.hemiSkyHex);
        hemiLightRef.current.groundColor.setHex(themeSpec.hemiGroundHex);
        hemiLightRef.current.intensity = themeSpec.hemiIntensity;
      }
      if (sunLightRef.current) {
        sunLightRef.current.color.setHex(themeSpec.sunHex);
        sunLightRef.current.intensity = themeSpec.sunIntensity;
      }
      if (gridRef.current) {
        sceneRef.current.remove(gridRef.current);
        gridRef.current.geometry.dispose();
        const oldGm = gridRef.current.material;
        if (Array.isArray(oldGm)) oldGm.forEach((m) => m.dispose());
        else oldGm.dispose();
      }
      const nextGrid = new THREE.GridHelper(
        140,
        70,
        themeSpec.gridMajorHex,
        themeSpec.gridMinorHex
      );
      nextGrid.position.y = -0.01;
      sceneRef.current.add(nextGrid);
      gridRef.current = nextGrid;
    }

    // Geometri bersama meja, kursi, dan monitor
    const deskTopGeo = new THREE.BoxGeometry(1.5, 0.08, 0.85);
    const deskLegGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8);
    const monitorFrameGeo = new THREE.BoxGeometry(0.68, 0.44, 0.05);
    const monitorScreenGeo = new THREE.PlaneGeometry(0.6, 0.36);
    const monitorStandGeo = new THREE.CylinderGeometry(0.03, 0.06, 0.16, 8);
    const deskGlassGeo = new THREE.BoxGeometry(1.42, 0.38, 0.03);
    const chairSeatGeo = new THREE.BoxGeometry(0.54, 0.06, 0.5);
    const chairBackGeo = new THREE.BoxGeometry(0.52, 0.44, 0.06);
    const chairLegGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.44, 6);
    const progressBgGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
    const beaconGeo = new THREE.CylinderGeometry(0.09, 0.13, 1.55, 12);
    const ringGeo = new THREE.RingGeometry(1.05, 1.24, 32);

    // Aset geometri & material karakter manusia (Siswa + Pengawas)
    const personAssets: PersonAssets = {
      headGeo: new THREE.SphereGeometry(0.16, 16, 14),
      hairCapGeo: new THREE.SphereGeometry(0.168, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      torsoGeo: new THREE.BoxGeometry(0.38, 0.48, 0.22),
      armGeo: new THREE.CylinderGeometry(0.055, 0.05, 0.42, 10),
      legGeo: new THREE.CylinderGeometry(0.068, 0.058, 0.7, 10),
      clipboardGeo: new THREE.BoxGeometry(0.28, 0.03, 0.36),
      whiteShirtMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 }),
      idleShirtMat: new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.8 }),
      pantsMat: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.75 }),
      proctorBlazerMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color(palette.primaryHex),
        roughness: 0.55,
      }),
      proctorPantsMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 }),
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
      color: themeSpec.deskTopHex,
      roughness: sceneTheme === "lab_kayu" ? 0.62 : 0.5,
    });
    const legMat = new THREE.MeshStandardMaterial({
      color: themeSpec.deskLegHex,
      roughness: 0.6,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: themeSpec.frameHex,
      roughness: 0.45,
    });
    const chairMat = new THREE.MeshStandardMaterial({
      color: themeSpec.chairHex,
      roughness: 0.7,
    });
    const selectRingMat = new THREE.MeshBasicMaterial({
      color:
        sceneTheme === "command_dark"
          ? 0x38bdf8
          : new THREE.Color(palette.primaryHex),
      side: THREE.DoubleSide,
    });

    const wallMat = new THREE.MeshStandardMaterial({
      color: themeSpec.wallHex,
      roughness: 0.9,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: themeSpec.trimHex,
      roughness: 0.7,
    });
    const windowGlassMat = new THREE.MeshStandardMaterial({
      color: themeSpec.windowHex,
      emissive: themeSpec.windowEmissiveHex,
      emissiveIntensity: themeSpec.windowEmissiveIntensity,
      transparent: true,
      opacity: 0.65,
      roughness: 0.15,
    });
    const deskGlassMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      emissive: 0xeff6ff,
      emissiveIntensity: 0.18,
      transparent: true,
      opacity: 0.38,
      roughness: 0.12,
    });

    // 1. Render latar ruang (kelas, lab kayu, aula terbuka, atau command center) + Pengawas Ruang
    for (const z of zones) {
      const roomWidth = Math.max(5.5, z.bounds.maxX - z.bounds.minX + 1.4);
      const roomDepth = Math.max(5.2, z.bounds.maxZ - z.bounds.minZ + 1.9);
      const roomCenterX = z.center.x;
      const roomCenterZ = z.center.z - 0.35;

      // Lantai ruang kelas / karpet zona
      const zoneGeo = new THREE.BoxGeometry(roomWidth, 0.06, roomDepth);
      const zoneMat = new THREE.MeshStandardMaterial({
        color: themeSpec.zoneFloorHex,
        roughness: sceneTheme === "lab_kayu" ? 0.65 : 0.78,
      });
      const zonePlate = new THREE.Mesh(zoneGeo, zoneMat);
      zonePlate.position.set(roomCenterX, 0.03, roomCenterZ);
      zonePlate.receiveShadow = true;
      group.add(zonePlate);

      const borderGeo = new THREE.EdgesGeometry(zoneGeo);
      const borderMat = new THREE.LineBasicMaterial({
        color: themeSpec.zoneBorderHex,
      });
      const border = new THREE.LineSegments(borderGeo, borderMat);
      border.position.copy(zonePlate.position);
      group.add(border);

      const frontWallZ = roomCenterZ - roomDepth / 2;
      const wbWidth = Math.min(roomWidth * 0.62, 5.2);
      const wbHeight = 1.65;

      if (themeSpec.hasWalls) {
        // Dinding Depan Kelas (berisi papan tulis whiteboard + jam dinding)
        const frontWallGeo = new THREE.BoxGeometry(roomWidth, 3.05, 0.16);
        const frontWall = new THREE.Mesh(frontWallGeo, wallMat);
        frontWall.position.set(roomCenterX, 1.525, frontWallZ);
        frontWall.receiveShadow = true;
        frontWall.castShadow = true;
        group.add(frontWall);

        // Plint bawah dinding depan
        const plinthGeo = new THREE.BoxGeometry(roomWidth + 0.02, 0.14, 0.19);
        const plinth = new THREE.Mesh(plinthGeo, trimMat);
        plinth.position.set(roomCenterX, 0.09, frontWallZ);
        group.add(plinth);

        // Papan Tulis Whiteboard besar di dinding depan
        const wbFrameGeo = new THREE.BoxGeometry(
          wbWidth + 0.14,
          wbHeight + 0.14,
          0.06
        );
        const wbFrame = new THREE.Mesh(wbFrameGeo, trimMat);
        wbFrame.position.set(roomCenterX, 1.75, frontWallZ + 0.1);
        group.add(wbFrame);

        const wbPlaneGeo = new THREE.PlaneGeometry(wbWidth, wbHeight);
        const wbTex = createWhiteboardTexture(z.kelasName, palette, examTitle);
        const wbMat = new THREE.MeshStandardMaterial({
          map: wbTex,
          roughness: 0.35,
          emissive: sceneTheme === "command_dark" ? 0x1e293b : 0x000000,
          emissiveIntensity: sceneTheme === "command_dark" ? 0.25 : 0,
        });
        const whiteboard = new THREE.Mesh(wbPlaneGeo, wbMat);
        whiteboard.position.set(roomCenterX, 1.75, frontWallZ + 0.135);
        group.add(whiteboard);

        // Jam Dinding bulat di sisi kanan atas papan tulis (jika dinding cukup lebar)
        if (roomWidth >= 7.2) {
          const clockGeo = new THREE.CircleGeometry(0.28, 24);
          const clockMat = new THREE.MeshStandardMaterial({
            map: createClockTexture(),
            roughness: 0.4,
          });
          const wallClock = new THREE.Mesh(clockGeo, clockMat);
          wallClock.position.set(
            roomCenterX + wbWidth / 2 + 0.65,
            2.45,
            frontWallZ + 0.1
          );
          group.add(wallClock);
        }

        // Dinding Samping Kiri dengan Jendela Kaca Terang
        const leftWallX = roomCenterX - roomWidth / 2;
        const leftWallLowerGeo = new THREE.BoxGeometry(0.16, 1.05, roomDepth);
        const leftWallLower = new THREE.Mesh(leftWallLowerGeo, wallMat);
        leftWallLower.position.set(leftWallX, 0.525, roomCenterZ);
        leftWallLower.receiveShadow = true;
        group.add(leftWallLower);

        const leftWallTopGeo = new THREE.BoxGeometry(0.16, 0.45, roomDepth);
        const leftWallTop = new THREE.Mesh(leftWallTopGeo, wallMat);
        leftWallTop.position.set(leftWallX, 2.825, roomCenterZ);
        group.add(leftWallTop);

        // Jendela kaca sepanjang dinding kiri + pilar pembatas jendela
        const glassPaneGeo = new THREE.BoxGeometry(
          0.05,
          1.55,
          Math.max(1.2, roomDepth - 0.6)
        );
        const glassPane = new THREE.Mesh(glassPaneGeo, windowGlassMat);
        glassPane.position.set(leftWallX, 1.825, roomCenterZ);
        group.add(glassPane);

        const pillarCount = Math.max(2, Math.floor(roomDepth / 2.6) + 1);
        const pillarGeo = new THREE.BoxGeometry(0.18, 1.6, 0.16);
        for (let pIdx = 0; pIdx < pillarCount; pIdx++) {
          const pz =
            roomCenterZ -
            roomDepth / 2 +
            0.1 +
            (pIdx * (roomDepth - 0.2)) / Math.max(1, pillarCount - 1);
          const pillar = new THREE.Mesh(pillarGeo, wallMat);
          pillar.position.set(leftWallX, 1.825, pz);
          pillar.castShadow = true;
          group.add(pillar);
        }

        // Papan nama zona kelas di atas dinding depan
        const sign = createZoneSignSprite(z.kelasName, z.seatCount, palette);
        sign.position.set(roomCenterX, 3.65, frontWallZ);
        group.add(sign);
      } else {
        // Mode Aula Terbuka: lis batas zona rendah & papan berdiri tanpa tembok tinggi
        const railGeo = new THREE.BoxGeometry(roomWidth, 0.14, 0.12);
        const frontRail = new THREE.Mesh(railGeo, trimMat);
        frontRail.position.set(roomCenterX, 0.11, frontWallZ);
        group.add(frontRail);

        const standBoardW = Math.min(wbWidth, 4.2);
        const standBoardH = 1.25;
        const standPostGeo = new THREE.CylinderGeometry(0.035, 0.045, 2.25, 8);
        for (const px of [-standBoardW / 2 + 0.15, standBoardW / 2 - 0.15]) {
          const post = new THREE.Mesh(standPostGeo, frameMat);
          post.position.set(roomCenterX + px, 1.15, frontWallZ);
          post.castShadow = true;
          group.add(post);
        }

        const wbFrameGeo = new THREE.BoxGeometry(
          standBoardW + 0.1,
          standBoardH + 0.1,
          0.06
        );
        const wbFrame = new THREE.Mesh(wbFrameGeo, trimMat);
        wbFrame.position.set(roomCenterX, 1.65, frontWallZ);
        group.add(wbFrame);

        const wbPlaneGeo = new THREE.PlaneGeometry(standBoardW, standBoardH);
        const wbTex = createWhiteboardTexture(z.kelasName, palette, examTitle);
        const wbMat = new THREE.MeshStandardMaterial({
          map: wbTex,
          roughness: 0.35,
        });
        const whiteboard = new THREE.Mesh(wbPlaneGeo, wbMat);
        whiteboard.position.set(roomCenterX, 1.65, frontWallZ + 0.035);
        group.add(whiteboard);

        const sign = createZoneSignSprite(z.kelasName, z.seatCount, palette);
        sign.position.set(roomCenterX, 2.85, frontWallZ);
        group.add(sign);
      }

      // Meja Pengawas & Kursi Pengawas di bagian depan kelas
      const proctorDeskZ = z.bounds.minZ + 0.18;
      const proctorDesk = new THREE.Mesh(
        deskTopGeo,
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(palette.primaryHex),
          roughness: 0.45,
        })
      );
      proctorDesk.position.set(roomCenterX, 0.76, proctorDeskZ);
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
        leg.position.set(roomCenterX + lx, 0.36, proctorDeskZ + lz);
        group.add(leg);
      }

      // Karakter Pengawas Ruang berdiri di belakang meja pengawas menghadap ke siswa (+Z)
      const proctorPerson = createPersonMesh({
        assets: personAssets,
        role: "proctor",
        variantIdx: 1,
      });
      proctorPerson.position.set(roomCenterX, 0.04, proctorDeskZ - 0.58);
      group.add(proctorPerson);

      const proctorTag = createProctorTagSprite(palette);
      proctorTag.position.set(roomCenterX, 2.05, proctorDeskZ - 0.58);
      group.add(proctorTag);
    }

    // 2. Render tiap meja siswa + kursi + karakter siswa 3D + monitor + progres
    seats.forEach((seat, idx) => {
      const isSelected = seat.student.id === selectedStudentId;
      const meta = SEAT_STATUS_META[seat.status];

      const deskGroup = new THREE.Group();
      deskGroup.position.set(seat.position.x, 0, seat.position.z);
      deskGroup.userData = { studentId: seat.student.id };
      seatPositionsRef.current.set(
        seat.student.id,
        new THREE.Vector3(seat.position.x, 0.9, seat.position.z)
      );

      // Alas meja
      const topMat = isSelected
        ? new THREE.MeshStandardMaterial({
            color: sceneTheme === "command_dark" ? 0x1e3a8a : 0xeff6ff,
            roughness: 0.4,
          })
        : deskTopMat;
      const top = new THREE.Mesh(deskTopGeo, topMat);
      top.position.y = 0.74;
      top.castShadow = true;
      top.receiveShadow = true;
      deskGroup.add(top);

      // Sekat kaca akustik tipis di depan meja untuk tema Lab Modern Kayu
      if (themeSpec.hasDeskGlassDivider) {
        const glassDivider = new THREE.Mesh(deskGlassGeo, deskGlassMat);
        glassDivider.position.set(0, 0.97, -0.4);
        deskGroup.add(glassDivider);
      }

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
        emissiveIntensity:
          (seat.status === "belum" ? 0.08 : 0.45) * themeSpec.screenBoost,
        roughness: 0.25,
      });
      const screen = new THREE.Mesh(monitorScreenGeo, screenMat);
      screen.position.set(0, 1.12, -0.123);
      deskGroup.add(screen);

      // Kursi siswa lengkap (dudukan + sandaran + kaki kursi)
      const chair = new THREE.Mesh(chairSeatGeo, chairMat);
      chair.position.set(0, 0.44, 0.56);
      chair.castShadow = true;
      deskGroup.add(chair);

      const chairBack = new THREE.Mesh(chairBackGeo, chairMat);
      chairBack.position.set(0, 0.69, 0.8);
      chairBack.castShadow = true;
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

      // Karakter Siswa 3D di depan meja (menghadap monitor pada -Z)
      const studentAvatar = createPersonMesh({
        assets: personAssets,
        role: "student",
        status: seat.status,
        variantIdx: idx,
      });
      studentAvatar.rotation.y = Math.PI;
      if (seat.status === "belum") {
        // Berdiri tenang tepat di samping belakang kursi sebelum ujian dimulai
        studentAvatar.position.set(0.36, 0.04, 0.86);
      } else {
        // Duduk di kursi menghadap ke meja/monitor
        studentAvatar.position.set(0, 0.04, 0.54);
      }
      deskGroup.add(studentAvatar);

      // Batang progres vertikal di kanan meja
      const barBg = new THREE.Mesh(
        progressBgGeo,
        new THREE.MeshStandardMaterial({
          color: themeSpec.progressBgHex,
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
        emissiveIntensity: 0.28 * themeSpec.screenBoost,
      });
      const barFill = new THREE.Mesh(barFillGeo, barFillMat);
      barFill.position.set(0.62, 0.78 + fillHeight / 2, -0.15);
      deskGroup.add(barFill);

      // Suar vertikal merah di meja yang TERKUNCI
      if (seat.status === "terkunci") {
        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xe11d48,
          emissive: 0xe11d48,
          emissiveIntensity: 0.7 * Math.min(1.5, themeSpec.screenBoost),
          transparent: true,
          opacity: 0.85,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.position.set(-0.62, 1.55, -0.15);
        deskGroup.add(beacon);
      }

      // Cincin fokus di lantai saat dipilih
      if (isSelected) {
        const ring = new THREE.Mesh(ringGeo, selectRingMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(0, 0.07, 0.12);
        deskGroup.add(ring);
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
          isSelected
        );
        label.position.set(0, 2.15, 0.1);
        deskGroup.add(label);
      }

      group.add(deskGroup);
      hitMeshesRef.current.push(deskGroup);
    });

    return () => {
      [
        deskTopGeo,
        deskLegGeo,
        monitorFrameGeo,
        monitorScreenGeo,
        monitorStandGeo,
        deskGlassGeo,
        chairSeatGeo,
        chairBackGeo,
        chairLegGeo,
        progressBgGeo,
        beaconGeo,
        ringGeo,
        personAssets.headGeo,
        personAssets.hairCapGeo,
        personAssets.torsoGeo,
        personAssets.armGeo,
        personAssets.legGeo,
        personAssets.clipboardGeo,
      ].forEach((g) => g.dispose());

      [
        deskTopMat,
        legMat,
        frameMat,
        chairMat,
        selectRingMat,
        wallMat,
        trimMat,
        windowGlassMat,
        deskGlassMat,
        personAssets.whiteShirtMat,
        personAssets.idleShirtMat,
        personAssets.pantsMat,
        personAssets.proctorBlazerMat,
        personAssets.proctorPantsMat,
        personAssets.clipboardMat,
        ...personAssets.skinMats,
        ...personAssets.hairMats,
      ].forEach((m) => m.dispose());
    };
  }, [seats, zones, examTitle, sceneTheme, selectedStudentId, labelMode]);

  // Animasi perpindahan kamera untuk preset sudut pandang
  useEffect(() => {
    if (cameraPreset.seq === 0) return;
    const spread = Math.max(15, zones.length * 7.2);
    if (cameraPreset.kind === "top") {
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(0, spread * 1.18, 0.01),
        targetLook: new THREE.Vector3(0, 0, 0),
      };
    } else {
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(spread * 0.74, spread * 0.58, spread * 0.88),
        targetLook: new THREE.Vector3(0, 0.8, 0),
      };
    }
  }, [cameraPreset, zones.length]);

  // Terbangkan kamera ke meja siswa tertentu
  useEffect(() => {
    if (!focusRequest) return;
    const pos = seatPositionsRef.current.get(focusRequest.studentId);
    if (!pos) return;
    cameraAnimRef.current = {
      active: true,
      targetPos: new THREE.Vector3(pos.x + 3.0, 4.2, pos.z + 4.8),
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
