"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  SEAT_STATUS_META,
  type MonitoringClassZone,
  type MonitoringSeatNode,
  type MonitoringSeatStatus,
} from "@/lib/monitoring-3d";

export type CameraPreset = "isometric" | "top";

interface Monitoring3DSceneProps {
  seats: MonitoringSeatNode[];
  zones: MonitoringClassZone[];
  selectedStudentId: string | null;
  labelMode: "all" | "selected";
  cameraPreset: { kind: CameraPreset; seq: number };
  focusRequest: { studentId: string; seq: number } | null;
  onSelectStudent: (studentId: string | null) => void;
}

const STATUS_BADGE_HEX: Record<MonitoringSeatStatus, string> = {
  belum: "#64748b",
  mengerjakan: "#1d4ed8",
  idle: "#b45309",
  terkunci: "#be123c",
  selesai: "#047857",
};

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

    // Kartu latar belakang putih bersih dengan border tegas
    const r = 18;
    const w = canvas.width - 12;
    const h = canvas.height - 16;
    const x = 6;
    const y = 6;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = highlighted ? "#ffffff" : "rgba(255, 255, 255, 0.94)";
    ctx.fill();
    ctx.lineWidth = highlighted ? 5 : 3;
    ctx.strokeStyle = highlighted ? "#0f172a" : accentColor;
    ctx.stroke();

    // Strip warna status di sisi kiri kartu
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
  sprite.scale.set(2.35, 0.68, 1);
  sprite.renderOrder = highlighted ? 20 : 10;
  return sprite;
}

function createZoneSignSprite(kelasName: string, count: number): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = "#0f2b5b";
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 80, 18);
    ctx.fill();

    ctx.strokeStyle = "#eab308";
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
  sprite.scale.set(4.6, 0.86, 1);
  return sprite;
}

/**
 * Kanvas WebGL Three.js bertema terang bersih untuk memantau kursi ujian secara live 3D.
 */
export default function Monitoring3DScene({
  seats,
  zones,
  selectedStudentId,
  labelMode,
  cameraPreset,
  focusRequest,
  onSelectStudent,
}: Monitoring3DSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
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

  // Inisialisasi renderer, kamera, pencahayaan terang, dan controls sekali saja
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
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

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f6fb);
    scene.fog = new THREE.Fog(0xf4f6fb, 42, 95);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      45,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      200
    );
    camera.position.set(16, 15, 20);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 65;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.set(0, 0.6, 0);
    controlsRef.current = controls;

    // Lantai & Grid arsitektural terang
    const floorGeo = new THREE.PlaneGeometry(160, 160);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f7,
      roughness: 0.95,
      metalness: 0.0,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(120, 60, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = -0.01;
    scene.add(grid);

    // Pencahayaan studio terang & lembut
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.05);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(18, 28, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 85;
    sun.shadow.camera.left = -28;
    sun.shadow.camera.right = 28;
    sun.shadow.camera.top = 28;
    sun.shadow.camera.bottom = -28;
    scene.add(sun);

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);
    dynamicGroupRef.current = dynamicGroup;

    // Interaksi klik / tap memilih meja siswa (bedakan tap cepat dengan drag kamera)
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
      renderer.dispose();
    };
  }, []);

  // Bangun ulang objek zona kelas & meja siswa tiap kali data monitoring diperbarui
  useEffect(() => {
    const group = dynamicGroupRef.current;
    if (!group) return;

    // Bersihkan resource lama agar memori WebGL tetap bersih saat auto-refresh
    const disposables: Array<{ dispose?: () => void }> = [];
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => {
            const spr = m as THREE.SpriteMaterial;
            spr.map?.dispose();
            m.dispose();
          });
        } else if (mat) {
          const spr = mat as THREE.SpriteMaterial;
          spr.map?.dispose();
          mat.dispose();
        }
      });
    }

    hitMeshesRef.current = [];
    seatPositionsRef.current = new Map();

    // Geometri bersama untuk seluruh meja (hemat memori)
    const deskTopGeo = new THREE.BoxGeometry(1.5, 0.08, 0.85);
    const deskLegGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8);
    const monitorFrameGeo = new THREE.BoxGeometry(0.68, 0.44, 0.05);
    const monitorScreenGeo = new THREE.PlaneGeometry(0.6, 0.36);
    const monitorStandGeo = new THREE.CylinderGeometry(0.03, 0.06, 0.16, 8);
    const chairSeatGeo = new THREE.BoxGeometry(0.56, 0.07, 0.52);
    const progressBgGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
    const beaconGeo = new THREE.CylinderGeometry(0.09, 0.13, 1.55, 12);
    const ringGeo = new THREE.RingGeometry(1.05, 1.24, 32);

    disposables.push(
      deskTopGeo,
      deskLegGeo,
      monitorFrameGeo,
      monitorScreenGeo,
      monitorStandGeo,
      chairSeatGeo,
      progressBgGeo,
      beaconGeo,
      ringGeo
    );

    const deskTopMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.5,
    });
    const legMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
    });
    const chairMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7,
    });
    const selectRingMat = new THREE.MeshBasicMaterial({
      color: 0x0f2b5b,
      side: THREE.DoubleSide,
    });

    // 1. Render zona lantai tiap kelas & papan nama di depan zona
    for (const z of zones) {
      const w = Math.max(3, z.bounds.maxX - z.bounds.minX);
      const d = Math.max(3, z.bounds.maxZ - z.bounds.minZ);

      const zoneGeo = new THREE.BoxGeometry(w, 0.05, d);
      const zoneMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.85,
      });
      const zonePlate = new THREE.Mesh(zoneGeo, zoneMat);
      zonePlate.position.set(z.center.x, 0.025, z.center.z);
      zonePlate.receiveShadow = true;
      group.add(zonePlate);

      const borderGeo = new THREE.EdgesGeometry(zoneGeo);
      const borderMat = new THREE.LineBasicMaterial({ color: 0xcbd5e1 });
      const border = new THREE.LineSegments(borderGeo, borderMat);
      border.position.copy(zonePlate.position);
      group.add(border);

      // Papan nama kelas di sisi depan zona
      const sign = createZoneSignSprite(z.kelasName, z.seatCount);
      sign.position.set(z.center.x, 2.3, z.bounds.minZ - 0.65);
      group.add(sign);

      // Meja Pengawas kecil di depan setiap zona kelas
      const proctorDesk = new THREE.Mesh(
        deskTopGeo,
        new THREE.MeshStandardMaterial({ color: 0x0f2b5b, roughness: 0.5 })
      );
      proctorDesk.position.set(z.center.x, 0.76, z.bounds.minZ + 0.35);
      proctorDesk.scale.set(1.25, 1, 0.85);
      proctorDesk.castShadow = true;
      group.add(proctorDesk);
    }

    // 2. Render tiap meja siswa + monitor + indikator progres 3D
    for (const seat of seats) {
      const isSelected = seat.student.id === selectedStudentId;
      const meta = SEAT_STATUS_META[seat.status];

      const deskGroup = new THREE.Group();
      deskGroup.position.set(seat.position.x, 0, seat.position.z);
      deskGroup.userData = { studentId: seat.student.id };
      seatPositionsRef.current.set(
        seat.student.id,
        new THREE.Vector3(seat.position.x, 0.8, seat.position.z)
      );

      // Alas meja (diwarnai sesuai status apabila sedang terpilih atau terkunci)
      const topMat = isSelected
        ? new THREE.MeshStandardMaterial({ color: 0xeff6ff, roughness: 0.4 })
        : deskTopMat;
      const top = new THREE.Mesh(deskTopGeo, topMat);
      top.position.y = 0.74;
      top.castShadow = true;
      top.receiveShadow = true;
      deskGroup.add(top);

      // 4 Kaki meja
      const legOffsets: Array<[number, number]> = [
        [-0.65, -0.34],
        [0.65, -0.34],
        [-0.65, 0.34],
        [0.65, 0.34],
      ];
      for (const [lx, lz] of legOffsets) {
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
        emissiveIntensity: seat.status === "belum" ? 0.08 : 0.45,
        roughness: 0.25,
      });
      const screen = new THREE.Mesh(monitorScreenGeo, screenMat);
      screen.position.set(0, 1.12, -0.123);
      deskGroup.add(screen);

      // Kursi siswa
      const chair = new THREE.Mesh(chairSeatGeo, chairMat);
      chair.position.set(0, 0.44, 0.56);
      chair.castShadow = true;
      deskGroup.add(chair);

      // Batang progres vertikal di kanan meja (tinggi 0.08..1.25 sesuai jawaban terjawab)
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
        emissiveIntensity: 0.28,
      });
      const barFill = new THREE.Mesh(barFillGeo, barFillMat);
      barFill.position.set(0.62, 0.78 + fillHeight / 2, -0.15);
      deskGroup.add(barFill);

      // Suar vertikal merah di meja yang TERKUNCI agar pengawas langsung melihat dari jauh
      if (seat.status === "terkunci") {
        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xe11d48,
          emissive: 0xe11d48,
          emissiveIntensity: 0.7,
          transparent: true,
          opacity: 0.85,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.position.set(-0.62, 1.55, -0.15);
        deskGroup.add(beacon);
      }

      // Cincin fokus di lantai saat kursi dipilih
      if (isSelected) {
        const ring = new THREE.Mesh(ringGeo, selectRingMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(0, 0.06, 0.05);
        deskGroup.add(ring);
      }

      // Label nama mengambang (Tampil semua ATAU hanya yang dipilih/terkunci)
      if (
        labelMode === "all" ||
        isSelected ||
        seat.status === "terkunci"
      ) {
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
        label.position.set(0, 2.02, -0.1);
        deskGroup.add(label);
      }

      group.add(deskGroup);
      hitMeshesRef.current.push(deskGroup);
    }

    return () => {
      disposables.forEach((d) => d.dispose?.());
      deskTopMat.dispose();
      legMat.dispose();
      frameMat.dispose();
      chairMat.dispose();
      selectRingMat.dispose();
    };
  }, [seats, zones, selectedStudentId, labelMode]);

  // Animasi perpindahan kamera untuk preset sudut pandang (Isometrik / Tampak Atas)
  useEffect(() => {
    if (cameraPreset.seq === 0) return;
    const spread = Math.max(14, zones.length * 7);
    if (cameraPreset.kind === "top") {
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(0, spread * 1.15, 0.01),
        targetLook: new THREE.Vector3(0, 0, 0),
      };
    } else {
      cameraAnimRef.current = {
        active: true,
        targetPos: new THREE.Vector3(spread * 0.72, spread * 0.62, spread * 0.85),
        targetLook: new THREE.Vector3(0, 0.6, 0),
      };
    }
  }, [cameraPreset, zones.length]);

  // Terbangkan kamera ke meja siswa tertentu saat dipilih dari pencarian / Next Alert / Log
  useEffect(() => {
    if (!focusRequest) return;
    const pos = seatPositionsRef.current.get(focusRequest.studentId);
    if (!pos) return;
    cameraAnimRef.current = {
      active: true,
      targetPos: new THREE.Vector3(pos.x + 3.2, 4.4, pos.z + 5.0),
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
