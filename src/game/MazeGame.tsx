import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import * as THREE from "three";
import {
  canMove,
  enemyKindFor,
  makeLevel,
  stepEnemy,
  repelEnemyPosition,
  computeSpiritGuide,
  toRoman,
  type Level,
  type EnemyKind,
  type Trap,
} from "./maze";
import { supabase } from "@/lib/supabase";
import { sound } from "./audio";
import { getGameSettings } from "./settings";
import { submitPlayerScore } from "@/lib/leaderboard-submit.functions";
import {
  isNameTakenWithPublicKey,
  isUnregisteredKeyError,
  writeScoreWithPublicKey,
} from "@/lib/leaderboard-client-write";

const MOVE_SPEED = 12;
const TURN_SPEED = 10;
const WALL_H = 1.65;
const FACING: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]; // N E S W
const COMPASS_LABEL = ["NORTH", "EAST", "SOUTH", "WEST"];

function createSandstoneTextures(
  kind: "wall" | "floor" | "ceiling",
  baseHex: string,
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = colorCanvas.height = size;
  const g = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = bumpCanvas.height = size;
  const bg = bumpCanvas.getContext("2d")!;

  g.fillStyle = baseHex;
  g.fillRect(0, 0, size, size);
  bg.fillStyle = "#888888";
  bg.fillRect(0, 0, size, size);

  // Subtle sandstone sediment bands & weathered stone grain
  for (let y = 0; y < size; y += 4) {
    const band = Math.sin(y * 0.09) * 10;
    g.fillStyle = `rgba(${110 + band}, ${75 + band * 0.6}, 38, 0.08)`;
    g.fillRect(0, y, size, 3);
  }

  for (let i = 0; i < 2400; i++) {
    const px = Math.random() * size;
    const py = Math.random() * size;
    const w = 1 + Math.random() * 2.5;
    const shade = Math.random();
    g.fillStyle =
      shade > 0.5
        ? `rgba(255,225,170,${Math.random() * 0.11})`
        : `rgba(45,25,10,${Math.random() * 0.16})`;
    g.fillRect(px, py, w, w);

    const bVal = Math.floor(110 + (shade - 0.5) * 90);
    bg.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bg.fillRect(px, py, w, w);
  }

  if (kind === "wall") {
    // Ashlar stone blocks mortar seams
    g.strokeStyle = "rgba(42,24,10,0.65)";
    g.lineWidth = 4;
    bg.strokeStyle = "#222222";
    bg.lineWidth = 5;

    for (let row = 0; row < 4; row++) {
      const y = row * 64;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(size, y);
      g.stroke();
      bg.beginPath();
      bg.moveTo(0, y);
      bg.lineTo(size, y);
      bg.stroke();

      const offset = (row % 2) * 64;
      for (let col = 0; col < 2; col++) {
        const x = (col * 128 + offset) % size;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y + 64);
        g.stroke();
        bg.beginPath();
        bg.moveTo(x, y);
        bg.lineTo(x, y + 64);
        bg.stroke();
      }
    }

    // Gold-leaf frieze trim near top & carved Egyptian hieroglyphs
    g.fillStyle = "rgba(218,165,45,0.22)";
    g.fillRect(0, 14, size, 8);
    g.fillRect(0, size - 22, size, 6);

    const glyphs = ["𓂀", "𓋹", "𓆣", "𓃭", "𓅓", "𓊖", "𓇳", "𓁹"];
    g.font = "30px serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const gx = 32 + c * 64;
        const gy = 52 + r * 72;
        const glyph = glyphs[(r * 4 + c) % glyphs.length]!;
        g.fillStyle = "rgba(48,26,10,0.62)";
        g.fillText(glyph, gx, gy);
        g.fillStyle = "rgba(235,185,75,0.2)";
        g.fillText(glyph, gx - 1, gy - 1);

        bg.fillStyle = "#353535";
        bg.font = "30px serif";
        bg.textAlign = "center";
        bg.textBaseline = "middle";
        bg.fillText(glyph, gx, gy);
      }
    }
  } else if (kind === "floor") {
    // Paver grid & sand-filled cracks
    g.strokeStyle = "rgba(55,34,15,0.45)";
    g.lineWidth = 3;
    bg.strokeStyle = "#333333";
    bg.lineWidth = 4;
    for (let i = 0; i <= 4; i++) {
      const p = i * 64;
      g.beginPath();
      g.moveTo(p, 0);
      g.lineTo(p, size);
      g.moveTo(0, p);
      g.lineTo(size, p);
      g.stroke();

      bg.beginPath();
      bg.moveTo(p, 0);
      bg.lineTo(p, size);
      bg.moveTo(0, p);
      bg.lineTo(size, p);
      bg.stroke();
    }
  } else {
    // Dark carved ceiling coffers
    g.fillStyle = "rgba(18,10,5,0.55)";
    g.fillRect(0, 0, size, size);
    g.strokeStyle = "rgba(95,62,28,0.5)";
    g.lineWidth = 6;
    g.strokeRect(12, 12, size - 24, size - 24);
    bg.strokeStyle = "#d0d0d0";
    bg.lineWidth = 8;
    bg.strokeRect(12, 12, size - 24, size - 24);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

type Dir = [number, number];

interface EnemyRuntime {
  kind: EnemyKind;
  x: number;
  y: number;
  nextMoveAt: number;
  prevX?: number;
  prevY?: number;
  stunnedUntil: number; // Date.now() ms
  hitCooldownUntil: number; // Date.now() ms
}

type AchievementId = "first-chamber" | "flawless-chamber" | "swift-clear";

interface ExplorerProgress {
  relicShards: number;
  achievements: AchievementId[];
  clearedChambers: number[];
}

const ACHIEVEMENTS: {
  id: AchievementId;
  icon: string;
  title: string;
  description: string;
  reward: number;
}[] = [
  {
    id: "first-chamber",
    icon: "𓋹",
    title: "FIRST STEPS",
    description: "Escape Chamber I.",
    reward: 15,
  },
  {
    id: "flawless-chamber",
    icon: "🛡️",
    title: "UNTOUCHED",
    description: "Clear a chamber without losing a heart.",
    reward: 10,
  },
  {
    id: "swift-clear",
    icon: "⚡",
    title: "SWIFT EXPLORER",
    description: "Clear a chamber within 60% of its time limit.",
    reward: 10,
  },
];

const EMPTY_EXPLORER_PROGRESS: ExplorerProgress = {
  relicShards: 0,
  achievements: [],
  clearedChambers: [],
};

function loadExplorerProgress(playerName: string): ExplorerProgress {
  if (typeof window === "undefined" || !playerName.trim()) return EMPTY_EXPLORER_PROGRESS;
  const key = `tomb_explorer_progress_${playerName.trim().toLowerCase()}`;
  try {
    const saved = window.localStorage.getItem(key);
    if (!saved) return EMPTY_EXPLORER_PROGRESS;
    const value = JSON.parse(saved) as Partial<ExplorerProgress>;
    return {
      relicShards:
        Number.isFinite(value.relicShards) && (value.relicShards ?? -1) >= 0
          ? Math.floor(value.relicShards!)
          : 0,
      achievements: Array.isArray(value.achievements)
        ? value.achievements.filter((id): id is AchievementId =>
            ACHIEVEMENTS.some((achievement) => achievement.id === id),
          )
        : [],
      clearedChambers: Array.isArray(value.clearedChambers)
        ? value.clearedChambers.filter(
            (chamber): chamber is number => Number.isInteger(chamber) && chamber > 0,
          )
        : [],
    };
  } catch {
    return EMPTY_EXPLORER_PROGRESS;
  }
}

function saveExplorerProgress(playerName: string, progress: ExplorerProgress) {
  if (typeof window === "undefined" || !playerName.trim()) return;
  const key = `tomb_explorer_progress_${playerName.trim().toLowerCase()}`;
  try {
    window.localStorage.setItem(key, JSON.stringify(progress));
  } catch {
    // Rewards still appear for the current chamber if local storage is unavailable.
  }
}

function loadVolumeSetting(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved === null) return fallback;
    const value = Number(saved);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
  } catch {
    return fallback;
  }
}

function saveVolumeSetting(key: string, value: number) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // The sound preference still applies for this session if storage is unavailable.
  }
}

interface GameState {
  x: number;
  y: number;
  facing: number;
  collected: Set<number>;
  hasKey: boolean;
  hasShield: boolean;
  collectedOil: Set<number>;
  collectedSpiritBooks: Set<number>;
  enemies: EnemyRuntime[];
}

interface Input {
  move: Dir | null;
  turns: number;
  jump: boolean;
}

export interface LivePlayerState {
  sessionId: string;
  name: string;
  chamberIndex: number;
  seed: number;
  x: number;
  y: number;
  facing: number;
  hearts: number;
  torchOil: number;
  stepCount: number;
  hasKey: boolean;
  gateOpen: boolean;
  hasShield: boolean;
  collectedAnkhs: number[];
  collectedOil: number[];
  enemies: [number, number][];
  sentAt: number;
}

function DustMotes({ size }: { size: number }) {
  const pointsRef = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const count = Math.min(260, size * 10);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = Math.random() * size;
      arr[i * 3 + 1] = 0.15 + Math.random() * (WALL_H - 0.3);
      arr[i * 3 + 2] = Math.random() * size;
    }
    return arr;
  }, [size]);

  useFrame((state) => {
    if (!pointsRef.current) return;
    pointsRef.current.rotation.y = Math.sin(state.clock.elapsedTime * 0.08) * 0.02;
    pointsRef.current.position.y = Math.sin(state.clock.elapsedTime * 0.7) * 0.05;
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color="#ffd788"
        size={0.032}
        transparent
        opacity={0.45}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

const Scene = memo(function Scene({
  level,
  game,
  input,
  isPlayingRef,
  torchOilRef,
  isFlashingRef,
  cameraShakeUntilRef,
  guidePath,
  onCollectAnkh,
  onCollectKey,
  onCollectOil,
  onCollectGuideBook,
  onCollectShield,
  onHitTrap,
  onHitFallingRock,
  onGateBlocked,
  onHitEnemy,
  onWin,
  onLeapTrapSuccess,
  moves,
}: {
  level: Level;
  game: React.MutableRefObject<GameState>;
  input: React.MutableRefObject<Input>;
  isPlayingRef: React.MutableRefObject<boolean>;
  torchOilRef: React.MutableRefObject<number>;
  isFlashingRef: React.MutableRefObject<boolean>;
  cameraShakeUntilRef: React.MutableRefObject<number>;
  guidePath: [number, number][];
  onCollectAnkh: (total: number) => void;
  onCollectKey: () => void;
  onCollectOil: (i: number) => void;
  onCollectGuideBook: () => void;
  onCollectShield: () => void;
  onHitTrap: (trap: Trap) => void;
  onHitFallingRock: () => void;
  onGateBlocked: () => void;
  onHitEnemy: (enemyIndex: number) => void;
  onWin: () => void;
  onLeapTrapSuccess: () => void;
  moves: React.MutableRefObject<number>;
}) {
  const wallTex = useMemo(
    () => createSandstoneTextures("wall", level.theme.wallTint),
    [level.theme.wallTint],
  );
  const floorTex = useMemo(() => {
    const tex = createSandstoneTextures("floor", level.theme.floorTint);
    tex.map.repeat.set(level.size / 2, level.size / 2);
    tex.bumpMap.repeat.set(level.size / 2, level.size / 2);
    return tex;
  }, [level.size, level.theme.floorTint]);
  const ceilingTex = useMemo(() => {
    const tex = createSandstoneTextures("ceiling", level.theme.wallTint);
    tex.map.repeat.set(level.size / 2, level.size / 2);
    tex.bumpMap.repeat.set(level.size / 2, level.size / 2);
    return tex;
  }, [level.size, level.theme.wallTint]);

  useEffect(() => {
    return () => {
      wallTex.map.dispose();
      wallTex.bumpMap.dispose();
      floorTex.map.dispose();
      floorTex.bumpMap.dispose();
      ceilingTex.map.dispose();
      ceilingTex.bumpMap.dispose();
    };
  }, [wallTex, floorTex, ceilingTex]);

  const walls = useMemo(() => {
    const out: [number, number][] = [];
    level.grid.forEach((row, y) => row.forEach((c, x) => c && out.push([x, y])));
    return out;
  }, [level]);

  const inst = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = new THREE.Matrix4();
    walls.forEach(([x, y], i) => {
      m.makeTranslation(x, WALL_H / 2, y);
      inst.current?.setMatrixAt(i, m);
    });
    if (inst.current) inst.current.instanceMatrix.needsUpdate = true;
  }, [walls]);

  const player = useRef<THREE.Group>(null);
  const torch = useRef<THREE.PointLight>(null);
  const heldTorch = useRef<THREE.Group>(null);
  const flameMesh = useRef<THREE.Mesh>(null);
  const fogRef = useRef<THREE.Fog>(null);
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const stoneGateMesh = useRef<THREE.Group>(null);
  const gateSandRefs = useRef<(THREE.Mesh | null)[]>([]);
  const fallingStoneRefs = useRef<(THREE.Group | null)[]>([]);
  const fallingWarningRefs = useRef<(THREE.Mesh | null)[]>([]);
  const fallingTrapHitCycles = useRef<number[]>([]);
  const gateOpenStartedAt = useRef<number | null>(null);
  const gateHintCooldown = useRef(0);
  const keyMesh = useRef<THREE.Group>(null);
  const shieldMesh = useRef<THREE.Group>(null);
  const enemyMeshes = useRef<(THREE.Group | null)[]>([]);
  const enemyStunRings = useRef<(THREE.Mesh | null)[]>([]);
  const ankhRefs = useRef<(THREE.Group | null)[]>([]);
  const oilRefs = useRef<(THREE.Group | null)[]>([]);
  const spiritBookRefs = useRef<(THREE.Group | null)[]>([]);
  const brazierLights = useRef<(THREE.PointLight | null)[]>([]);
  const door = useRef<THREE.Mesh>(null);
  const portalHalo = useRef<THREE.Mesh>(null);

  const won = useRef(false);
  const heading = useRef(game.current.facing * (Math.PI / 2));
  const { camera, gl } = useThree();

  const enemyRenderPositions = useRef<THREE.Vector3[]>([]);
  useEffect(() => {
    enemyRenderPositions.current = level.enemies.map(([ex, ey]) => new THREE.Vector3(ex, 0.55, ey));
  }, [level]);

  const trapCooldown = useRef(0);
  const isJumping = useRef(false);
  const jumpTime = useRef(0);
  const jumpSafeUntil = useRef(0);
  const walkBobPhase = useRef(0);

  useEffect(() => {
    won.current = false;
    player.current?.position.set(level.start[0], 0.35, level.start[1]);
    gl.domElement.parentElement?.setAttribute("data-scene-ready", "true");
  }, [level, gl]);

  useFrame((state, raw) => {
    const dt = Math.min(raw, 0.05);
    const p = player.current;
    if (!p) return;
    const g = game.current;
    const gateUnlocked = g.hasKey && g.collected.size === level.ankhs.length;
    const nowMs = Date.now();
    const playing = isPlayingRef.current;

    if (gateUnlocked && gateOpenStartedAt.current === null) {
      gateOpenStartedAt.current = state.clock.elapsedTime;
      sound.gateOpen();
    }

    const near = Math.abs(p.position.x - g.x) + Math.abs(p.position.z - g.y) < 0.15;
    const turnDone = Math.abs(heading.current - g.facing * (Math.PI / 2)) < 0.12;

    // Handle Jump Trigger with Smart Forward Vault over traps
    if (playing && input.current.jump && !isJumping.current) {
      input.current.jump = false;
      isJumping.current = true;
      jumpTime.current = state.clock.elapsedTime;
      jumpSafeUntil.current = state.clock.elapsedTime + 1.05;
      sound.jump();

      // If standing in front of a clear tile (e.g. a spike trap) and not moving backward, vault 1 tile forward!
      if (!input.current.move && near && turnDone && !won.current) {
        const f = FACING[((g.facing % 4) + 4) % 4]!;
        const nx = g.x + f[0];
        const ny = g.y + f[1];
        if (canMove(level, nx, ny, gateUnlocked)) {
          g.x = nx;
          g.y = ny;
          moves.current++;
          const hit = level.traps.find((t) => t.x === nx && t.y === ny);
          if (hit) {
            trapCooldown.current = state.clock.elapsedTime + 1.1;
            onLeapTrapSuccess();
          }
        }
      }
    } else if (!playing) {
      input.current.jump = false;
    }

    let jumpHeight = 0;
    if (isJumping.current) {
      const elapsedJump = state.clock.elapsedTime - jumpTime.current;
      const jumpDuration = 0.85;
      if (elapsedJump < jumpDuration) {
        jumpHeight = Math.sin((elapsedJump / jumpDuration) * Math.PI) * 0.52;
      } else {
        isJumping.current = false;
      }
    }

    if (playing) {
      if (input.current.turns !== 0 && near && turnDone) {
        g.facing += Math.sign(input.current.turns);
        input.current.turns -= Math.sign(input.current.turns);
      }

      const m = input.current.move;
      if (m && near && turnDone && !won.current) {
        const f = FACING[((g.facing % 4) + 4) % 4]!;
        const d: Dir = m[1] < 0 ? f : [-f[0], -f[1]];
        const nx = g.x + d[0];
        const ny = g.y + d[1];

        if (!gateUnlocked && nx === level.stoneGate[0] && ny === level.stoneGate[1]) {
          if (nowMs >= gateHintCooldown.current) {
            gateHintCooldown.current = nowMs + 1400;
            onGateBlocked();
          }
        }
        if (canMove(level, nx, ny, gateUnlocked)) {
          g.x = nx;
          g.y = ny;
          moves.current++;
          sound.footstep();

          if (state.clock.elapsedTime > trapCooldown.current) {
            const hit = level.traps.find((t) => t.x === nx && t.y === ny);
            if (hit) {
              if (isJumping.current || state.clock.elapsedTime < jumpSafeUntil.current) {
                trapCooldown.current = state.clock.elapsedTime + 1.1;
                onLeapTrapSuccess();
              } else {
                trapCooldown.current = state.clock.elapsedTime + 1.2;
                onHitTrap(hit);
              }
            }
          }
        }
      }
    }

    // Smooth movement interpolation
    const k = 1 - Math.exp(-MOVE_SPEED * dt);
    const prevPx = p.position.x;
    const prevPz = p.position.z;
    p.position.x += (g.x - p.position.x) * k;
    p.position.z += (g.y - p.position.z) * k;
    const moveDelta = Math.hypot(p.position.x - prevPx, p.position.z - prevPz);
    if (moveDelta > 0.002) {
      walkBobPhase.current += moveDelta * 6.5;
    }
    const headBob =
      Math.sin(walkBobPhase.current) * 0.025 + Math.sin(state.clock.elapsedTime * 2.5) * 0.008;
    p.position.y = 0.35 + jumpHeight + headBob;
    heading.current +=
      (g.facing * (Math.PI / 2) - heading.current) * (1 - Math.exp(-TURN_SPEED * dt));

    // Camera Shake on damage or gate rumble
    let shakeX = 0;
    let shakeY = 0;
    if (nowMs < cameraShakeUntilRef.current) {
      const intensity = Math.min(1, (cameraShakeUntilRef.current - nowMs) / 450) * 0.045;
      shakeX = (Math.random() - 0.5) * intensity;
      shakeY = (Math.random() - 0.5) * intensity;
    }

    // First-person camera
    const fx = Math.sin(heading.current);
    const fz = -Math.cos(heading.current);
    const rx = Math.cos(heading.current);
    const rz = Math.sin(heading.current);
    const eyeY = 0.68 + jumpHeight + headBob + shakeY;
    camera.position.set(p.position.x + shakeX, eyeY, p.position.z);
    camera.lookAt(p.position.x + fx + shakeX, eyeY - 0.02, p.position.z + fz);

    // Position 3D Held Torch in lower-right foreground
    if (heldTorch.current) {
      const sway = Math.sin(walkBobPhase.current * 0.5) * 0.015;
      heldTorch.current.position.set(
        p.position.x + fx * 0.36 + rx * 0.22,
        eyeY - 0.22 + sway,
        p.position.z + fz * 0.36 + rz * 0.22,
      );
      heldTorch.current.rotation.set(0.22, -heading.current, -0.16);
    }

    // Dynamic Torch, Fog & Ambient updates directly in Three.js (zero React re-renders!)
    const oilFrac = Math.max(0.1, torchOilRef.current / 100);
    const flashing = isFlashingRef.current;
    const flicker =
      1 +
      Math.sin(state.clock.elapsedTime * 16) * 0.05 +
      Math.sin(state.clock.elapsedTime * 29) * 0.03;

    if (flameMesh.current) {
      const fScale = flashing ? 1.9 : Math.max(0.35, oilFrac) * flicker;
      flameMesh.current.scale.set(fScale, fScale * 1.25, fScale);
    }

    if (torch.current) {
      torch.current.position.set(
        p.position.x + fx * 0.25 + rx * 0.14,
        eyeY - 0.02,
        p.position.z + fz * 0.25 + rz * 0.14,
      );
      if (flashing) {
        torch.current.intensity = 65;
        torch.current.distance = 18;
        torch.current.color.set("#fff4bd");
      } else {
        torch.current.intensity = 22 * oilFrac * flicker;
        torch.current.distance = Math.max(4.5, 11 * oilFrac);
        torch.current.color.set(level.theme.accentColor);
      }
    }

    if (fogRef.current) {
      fogRef.current.near = Math.max(1.2, 2.8 * oilFrac);
      fogRef.current.far = Math.max(4.2, flashing ? 17 : 10.5 * oilFrac);
    }
    if (ambientRef.current) {
      ambientRef.current.intensity = Math.max(0.08, (flashing ? 0.85 : 0.22) * oilFrac);
    }

    // Flicker wall braziers
    brazierLights.current.forEach((bl, idx) => {
      if (!bl) return;
      bl.intensity = 4.5 + Math.sin(state.clock.elapsedTime * 11 + idx * 1.7) * 1.1;
    });

    // Rise the stone gate after the key and every ankh are collected.
    if (stoneGateMesh.current) {
      const targetY = gateUnlocked ? WALL_H * 1.75 : WALL_H / 2;
      stoneGateMesh.current.position.y = THREE.MathUtils.lerp(
        stoneGateMesh.current.position.y,
        targetY,
        dt * 2.4,
      );
    }

    const gateOpenElapsed =
      gateOpenStartedAt.current === null
        ? null
        : state.clock.elapsedTime - gateOpenStartedAt.current;
    gateSandRefs.current.forEach((grain, index) => {
      if (!grain) return;
      if (gateOpenElapsed === null || gateOpenElapsed > 3.2) {
        grain.visible = false;
        return;
      }
      const fall = (gateOpenElapsed * 1.8 + index * 0.13) % 1;
      grain.visible = true;
      grain.position.set(
        Math.sin(index * 12.4) * 0.48,
        1.9 - fall * 1.8,
        Math.cos(index * 7.6) * 0.46,
      );
    });

    // Scarab Key collection & rotation
    if (keyMesh.current) {
      if (playing && !g.hasKey && g.x === level.scarabKey[0] && g.y === level.scarabKey[1]) {
        g.hasKey = true;
        playPickupSounds(() => sound.key());
        onCollectKey();
      }
      keyMesh.current.visible = !g.hasKey;
      keyMesh.current.rotation.y = state.clock.elapsedTime * 2.4;
      keyMesh.current.position.y = 0.52 + Math.sin(state.clock.elapsedTime * 3) * 0.08;
    }

    // Shield Amulet of Ra collection
    if (shieldMesh.current) {
      if (
        playing &&
        !g.hasShield &&
        g.x === level.shieldAmulet[0] &&
        g.y === level.shieldAmulet[1]
      ) {
        g.hasShield = true;
        playPickupSounds(() => sound.shieldPickup());
        onCollectShield();
      }
      shieldMesh.current.visible = !g.hasShield;
      shieldMesh.current.rotation.y = state.clock.elapsedTime * 2.8;
      shieldMesh.current.position.y = 0.48 + Math.sin(state.clock.elapsedTime * 2.5) * 0.06;
    }

    // Oil Jars collection
    level.oilJars.forEach(([ox, oy], i) => {
      const jar = oilRefs.current[i];
      if (!jar) return;
      if (playing && !g.collectedOil.has(i) && g.x === ox && g.y === oy) {
        g.collectedOil.add(i);
        playPickupSounds(() => sound.oilPickup());
        onCollectOil(i);
      }
      jar.visible = !g.collectedOil.has(i);
      jar.rotation.y = state.clock.elapsedTime * 1.8;
    });

    // Each ancient papyrus grants one Spirit Guide use.
    level.spiritBooks.forEach(([bx, by], i) => {
      const book = spiritBookRefs.current[i];
      if (!book) return;
      if (playing && !g.collectedSpiritBooks.has(i) && g.x === bx && g.y === by) {
        g.collectedSpiritBooks.add(i);
        playPickupSounds(() => sound.ankh());
        onCollectGuideBook();
      }
      const collected = g.collectedSpiritBooks.has(i);
      book.visible = !collected;
      book.rotation.y = Math.sin(state.clock.elapsedTime * 0.8 + i) * 0.12;
      book.position.y = 0.4 + Math.sin(state.clock.elapsedTime * 2.2 + i) * 0.08;
    });

    // Ankhs collection
    level.ankhs.forEach(([ax, ay], i) => {
      const a = ankhRefs.current[i];
      if (!a) return;
      if (playing && !g.collected.has(i) && ax === g.x && ay === g.y) {
        g.collected.add(i);
        playPickupSounds(() => sound.ankh());
        onCollectAnkh(g.collected.size);
      }
      const gone = g.collected.has(i);
      a.scale.setScalar(THREE.MathUtils.lerp(a.scale.x, gone ? 0 : 1, k));
      a.rotation.y = state.clock.elapsedTime * 1.6;
      a.position.y = 0.58 + Math.sin(state.clock.elapsedTime * 2 + i) * 0.08;
    });

    // Ceiling-stone traps warn first, then fall and can hit a player on that tile.
    level.fallingTraps.forEach(([x, y], i) => {
      const stone = fallingStoneRefs.current[i];
      const warning = fallingWarningRefs.current[i];
      if (!stone || !warning) return;
      const cycleLength = 8;
      const cycleTime = state.clock.elapsedTime + i * 2.15;
      const phase = cycleTime % cycleLength;
      const cycleNumber = Math.floor(cycleTime / cycleLength);
      const warningActive = phase >= 4.9 && phase < 5.8;
      const fallingActive = phase >= 5.8 && phase < 6.65;
      warning.visible = warningActive;
      if (warningActive) {
        const pulse = 0.86 + Math.sin(state.clock.elapsedTime * 12) * 0.12;
        warning.scale.setScalar(pulse);
      }
      stone.visible = fallingActive;
      if (fallingActive) {
        const fallProgress = (phase - 5.8) / 0.85;
        stone.position.set(x, 2.8 - fallProgress * 2.35, y);
      }

      if (
        playing &&
        phase >= 6.35 &&
        phase < 6.65 &&
        g.x === x &&
        g.y === y &&
        !isJumping.current &&
        state.clock.elapsedTime >= jumpSafeUntil.current &&
        fallingTrapHitCycles.current[i] !== cycleNumber
      ) {
        fallingTrapHitCycles.current[i] = cycleNumber;
        onHitFallingRock();
      }
    });

    // Anubis Shadows smooth movement & collision (no clock mismatch, fast recoil when stunned!)
    g.enemies.forEach((enemy, idx) => {
      const mesh = enemyMeshes.current[idx];
      const renderPos = enemyRenderPositions.current[idx];
      if (!mesh || !renderPos) return;

      const isStunned = nowMs < enemy.stunnedUntil;
      const lerpSpeed = isStunned ? 9 : 4.5;
      renderPos.x += (enemy.x - renderPos.x) * Math.min(1, dt * lerpSpeed);
      renderPos.z += (enemy.y - renderPos.z) * Math.min(1, dt * lerpSpeed);

      mesh.position.set(
        renderPos.x,
        0.58 +
          Math.sin(state.clock.elapsedTime * (isStunned ? 10 : 3.2) + idx) *
            (isStunned ? 0.02 : 0.06),
        renderPos.z,
      );

      const stunRing = enemyStunRings.current[idx];
      if (stunRing) {
        stunRing.visible = isStunned;
        stunRing.rotation.z = state.clock.elapsedTime * 4;
      }

      const distToPlayer = Math.hypot(p.position.x - renderPos.x, p.position.z - renderPos.z);
      if (distToPlayer > 0.2) {
        mesh.lookAt(p.position.x, 0.58, p.position.z);
      }

      if (
        playing &&
        distToPlayer < 0.62 &&
        nowMs > enemy.hitCooldownUntil &&
        !won.current &&
        !isStunned
      ) {
        enemy.hitCooldownUntil = nowMs + 2500;
        onHitEnemy(idx);
      }
    });

    // Exit portal activation
    const open = gateUnlocked;
    if (door.current) {
      const mat = door.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = open ? 1.8 + Math.sin(state.clock.elapsedTime * 4) * 0.6 : 0.08;
    }
    if (portalHalo.current) {
      portalHalo.current.visible = open;
      portalHalo.current.rotation.z = state.clock.elapsedTime * 2;
      portalHalo.current.position.y = 0.72 + Math.sin(state.clock.elapsedTime * 3) * 0.06;
    }
    if (playing && open && !won.current && g.x === level.exit[0] && g.y === level.exit[1]) {
      won.current = true;
      sound.chamberCleared();
      onWin();
    }
  });

  const c = (level.size - 1) / 2;
  const gateFaces = [
    { position: [0, 0, 0.49] as [number, number, number], rotation: 0 },
    { position: [0, 0, -0.49] as [number, number, number], rotation: Math.PI },
    { position: [0.49, 0, 0] as [number, number, number], rotation: Math.PI / 2 },
    { position: [-0.49, 0, 0] as [number, number, number], rotation: -Math.PI / 2 },
  ];
  const goldMat = {
    color: "#ffd24c",
    metalness: 0.95,
    roughness: 0.22,
    emissive: "#a06000",
    emissiveIntensity: 0.65,
  };

  return (
    <>
      <color attach="background" args={[level.theme.fogColor]} />
      <fog ref={fogRef} attach="fog" args={[level.theme.fogColor, 2.8, 10.5]} />
      <ambientLight ref={ambientRef} intensity={0.22} color="#ffcf90" />
      <hemisphereLight args={["#6e4c2a", "#190d05", 0.35]} />
      <pointLight
        ref={torch}
        intensity={22}
        distance={11}
        decay={1.6}
        color={level.theme.accentColor}
        castShadow
      />

      {/* Static baked environment reflection (frames=1 prevents per-second WebGL cubemap stalls) */}
      <Environment frames={1} resolution={32}>
        <Lightformer
          intensity={0.9}
          color="#ffcf8a"
          position={[0, 4, 0]}
          scale={[10, 10, 1]}
          rotation-x={Math.PI / 2}
        />
      </Environment>

      {/* Atmospheric floating tomb dust */}
      <DustMotes size={level.size} />

      {/* First-Person Held Torch */}
      <group ref={heldTorch}>
        <mesh position={[0, -0.14, 0]} rotation={[0.1, 0, 0]}>
          <cylinderGeometry args={[0.018, 0.014, 0.3, 8]} />
          <meshStandardMaterial color="#4a2b13" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.036, 0.022, 0.06, 8]} />
          <meshStandardMaterial color="#555" metalness={0.85} roughness={0.4} />
        </mesh>
        <mesh ref={flameMesh} position={[0, 0.09, 0]}>
          <coneGeometry args={[0.035, 0.11, 8]} />
          <meshStandardMaterial
            color="#ffea75"
            emissive="#ff6d00"
            emissiveIntensity={2.8}
            transparent
            opacity={0.92}
          />
        </mesh>
      </group>

      {/* Floor */}
      <mesh rotation-x={-Math.PI / 2} position={[c, 0, c]} receiveShadow>
        <planeGeometry args={[level.size, level.size]} />
        <meshStandardMaterial
          map={floorTex.map}
          bumpMap={floorTex.bumpMap}
          bumpScale={0.03}
          roughness={0.94}
        />
      </mesh>

      {/* Enclosed Tomb Ceiling */}
      <mesh rotation-x={Math.PI / 2} position={[c, WALL_H, c]}>
        <planeGeometry args={[level.size, level.size]} />
        <meshStandardMaterial
          map={ceilingTex.map}
          bumpMap={ceilingTex.bumpMap}
          bumpScale={0.04}
          roughness={0.96}
        />
      </mesh>

      {/* Maze Walls */}
      <instancedMesh
        key={walls.length}
        ref={inst}
        args={[undefined, undefined, walls.length]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, WALL_H, 1]} />
        <meshStandardMaterial
          map={wallTex.map}
          bumpMap={wallTex.bumpMap}
          bumpScale={0.045}
          roughness={0.85}
        />
      </instancedMesh>

      {/* Wall / Corridor Braziers */}
      {level.braziers.map(([bx, by], i) => (
        <group key={`brazier-${i}`} position={[bx, 0, by]}>
          <mesh position={[0.36, 0.25, 0.36]}>
            <cylinderGeometry args={[0.09, 0.06, 0.5, 8]} />
            <meshStandardMaterial color="#3c2a1e" metalness={0.6} roughness={0.6} />
          </mesh>
          <mesh position={[0.36, 0.55, 0.36]}>
            <sphereGeometry args={[0.06, 8, 8]} />
            <meshStandardMaterial color="#ffca28" emissive="#ff6f00" emissiveIntensity={2.2} />
          </mesh>
          <pointLight
            ref={(el) => {
              brazierLights.current[i] = el;
            }}
            position={[0.36, 0.65, 0.36]}
            intensity={4.5}
            distance={3.8}
            decay={2}
            color="#ff8a2b"
          />
        </group>
      ))}

      {/* Heavy Carved Stone Gate */}
      <group ref={stoneGateMesh} position={[level.stoneGate[0], WALL_H / 2, level.stoneGate[1]]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.96, WALL_H, 0.96]} />
          <meshStandardMaterial
            color="#b77a42"
            roughness={0.78}
            metalness={0.12}
            bumpMap={wallTex.bumpMap}
            bumpScale={0.03}
          />
        </mesh>
        {gateFaces.map((face, index) => (
          <group key={`gate-face-${index}`} position={face.position} rotation-y={face.rotation}>
            <mesh position={[0, 0, 0.025]}>
              <boxGeometry args={[0.66, 1.34, 0.035]} />
              <meshStandardMaterial color="#75421e" roughness={0.82} />
            </mesh>
            {[-0.39, 0.39].map((x) => (
              <mesh key={`gate-pillar-${x}`} position={[x, 0, 0.055]}>
                <boxGeometry args={[0.09, 1.54, 0.09]} />
                <meshStandardMaterial {...goldMat} />
              </mesh>
            ))}
            {[-0.75, 0.75].map((y) => (
              <mesh key={`gate-lintel-${y}`} position={[0, y, 0.055]}>
                <boxGeometry args={[0.86, 0.09, 0.09]} />
                <meshStandardMaterial {...goldMat} />
              </mesh>
            ))}
            <mesh position={[0, 0.08, 0.085]}>
              <torusGeometry args={[0.2, 0.035, 8, 18]} />
              <meshStandardMaterial {...goldMat} />
            </mesh>
            <mesh position={[0, 0.08, 0.075]}>
              <sphereGeometry args={[0.085, 12, 10]} />
              <meshStandardMaterial
                color="#19c7ce"
                metalness={0.8}
                emissive="#087780"
                emissiveIntensity={0.7}
              />
            </mesh>
            <mesh position={[0, 0.48, 0.085]}>
              <torusGeometry args={[0.075, 0.018, 6, 12]} />
              <meshStandardMaterial {...goldMat} />
            </mesh>
            {[-0.18, 0, 0.18].map((x) => (
              <mesh key={`gate-glyph-${x}`} position={[x, -0.43, 0.085]}>
                <boxGeometry args={[0.028, 0.14, 0.025]} />
                <meshStandardMaterial {...goldMat} />
              </mesh>
            ))}
          </group>
        ))}
      </group>
      <group position={[level.stoneGate[0], 0, level.stoneGate[1]]}>
        {Array.from({ length: 18 }, (_, index) => (
          <mesh
            key={`gate-sand-${index}`}
            ref={(mesh) => {
              gateSandRefs.current[index] = mesh;
            }}
            visible={false}
          >
            <sphereGeometry args={[0.035 + (index % 3) * 0.008, 5, 5]} />
            <meshStandardMaterial color="#d8b47a" roughness={1} />
          </mesh>
        ))}
      </group>

      {/* Winged Scarab Key */}
      <group ref={keyMesh} position={[level.scarabKey[0], 0.52, level.scarabKey[1]]} scale={0.58}>
        <mesh>
          <sphereGeometry args={[0.14, 16, 12]} />
          <meshStandardMaterial
            color="#00d8f0"
            metalness={0.8}
            roughness={0.18}
            emissive="#0097a7"
            emissiveIntensity={1.1}
          />
        </mesh>
        <mesh rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.22, 0.03, 8, 20]} />
          <meshStandardMaterial
            color="#ffd700"
            metalness={1}
            roughness={0.15}
            emissive="#a67c00"
            emissiveIntensity={0.4}
          />
        </mesh>
        <mesh position={[0.22, 0, 0]} rotation={[0, 0, -0.25]}>
          <boxGeometry args={[0.2, 0.02, 0.1]} />
          <meshStandardMaterial {...goldMat} />
        </mesh>
        <mesh position={[-0.22, 0, 0]} rotation={[0, 0, 0.25]}>
          <boxGeometry args={[0.2, 0.02, 0.1]} />
          <meshStandardMaterial {...goldMat} />
        </mesh>
        <pointLight intensity={1.8} distance={2.5} color="#00e5ff" />
      </group>

      {/* Golden Sun Shield Amulet of Ra */}
      <group ref={shieldMesh} position={[level.shieldAmulet[0], 0.48, level.shieldAmulet[1]]}>
        <mesh rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.18, 0.18, 0.05, 16]} />
          <meshStandardMaterial
            color="#ffc107"
            metalness={1}
            roughness={0.2}
            emissive="#ff9800"
            emissiveIntensity={0.85}
          />
        </mesh>
        <mesh>
          <sphereGeometry args={[0.08, 12, 8]} />
          <meshStandardMaterial color="#00e5ff" emissive="#00b0ff" emissiveIntensity={1.4} />
        </mesh>
        <pointLight intensity={1.6} distance={2.4} color="#ffd54f" />
      </group>

      {/* Floor Traps (Spikes & Dart Plates) */}
      {level.traps.map((t, idx) => (
        <group key={`trap-${idx}`} position={[t.x, 0.02, t.y]}>
          <mesh rotation-x={-Math.PI / 2}>
            <planeGeometry args={[0.82, 0.82]} />
            <meshStandardMaterial
              color={t.type === "dart" ? "#4e1e26" : "#5c2016"}
              roughness={0.85}
              metalness={0.25}
            />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.005, 0]}>
            <ringGeometry args={[0.3, 0.36, 4]} />
            <meshStandardMaterial color="#b07d3b" emissive="#7f2d00" emissiveIntensity={0.4} />
          </mesh>
          {[-0.2, 0, 0.2].map((sx) =>
            [-0.2, 0, 0.2].map((sy) => (
              <mesh key={`${sx}-${sy}`} position={[sx, 0.09, sy]}>
                <coneGeometry args={[0.032, 0.18, 6]} />
                <meshStandardMaterial color="#c4c4c4" metalness={0.92} roughness={0.25} />
              </mesh>
            )),
          )}
        </group>
      ))}

      {/* Falling ceiling stones: the floor marker warns before each drop. */}
      {level.fallingTraps.map(([x, y], index) => (
        <group key={`falling-stone-${index}`}>
          <mesh
            ref={(mesh) => {
              fallingWarningRefs.current[index] = mesh;
            }}
            rotation-x={-Math.PI / 2}
            position={[x, 0.035, y]}
            visible={false}
          >
            <ringGeometry args={[0.28, 0.39, 8]} />
            <meshStandardMaterial
              color="#ff5c35"
              emissive="#d52c12"
              emissiveIntensity={1.2}
              transparent
              opacity={0.9}
            />
          </mesh>
          <group
            ref={(group) => {
              fallingStoneRefs.current[index] = group;
            }}
            position={[x, 2.8, y]}
            visible={false}
          >
            <mesh castShadow>
              <dodecahedronGeometry args={[0.42, 0]} />
              <meshStandardMaterial color="#88603f" roughness={0.95} />
            </mesh>
            <mesh position={[0.18, 0.15, 0.24]}>
              <dodecahedronGeometry args={[0.16, 0]} />
              <meshStandardMaterial color="#a77b52" roughness={1} />
            </mesh>
          </group>
        </group>
      ))}

      {/* Terracotta Oil Jars */}
      {level.oilJars.map(([ox, oy], i) => (
        <group
          key={`oil-${i}`}
          position={[ox, 0.25, oy]}
          ref={(gr) => {
            oilRefs.current[i] = gr;
          }}
        >
          <mesh position={[0, -0.05, 0]}>
            <cylinderGeometry args={[0.11, 0.08, 0.24, 12]} />
            <meshStandardMaterial color="#c27d48" roughness={0.78} />
          </mesh>
          <mesh position={[0, 0.1, 0]}>
            <cylinderGeometry args={[0.06, 0.11, 0.1, 12]} />
            <meshStandardMaterial color="#a86434" roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.2, 0]}>
            <sphereGeometry args={[0.055, 10, 8]} />
            <meshStandardMaterial color="#ffb300" emissive="#ff6d00" emissiveIntensity={1.6} />
          </mesh>
        </group>
      ))}

      {/* Anubis Shadow Specters (Supports Multiple Enemies on Higher Levels) */}
      {level.enemies.map(([ex, ey], idx) => {
        const kind = enemyKindFor(level.chamberNumber, idx);
        const isWraith = kind === "wraith";
        const isSentinel = kind === "sentinel";
        const bodyColor = isWraith ? "#10272b" : isSentinel ? "#21100c" : "#0b0608";
        const auraColor = isWraith ? "#00e5d4" : isSentinel ? "#ff8a32" : "#ff1744";
        return (
          <group
            key={`enemy-${level.chamberNumber}-${idx}`}
            ref={(gr) => {
              enemyMeshes.current[idx] = gr;
            }}
            position={[ex, 0.58, ey]}
            scale={isSentinel ? 1.15 : isWraith ? 0.92 : 1}
          >
            {/* Shadow Cloaked Body */}
            <mesh position={[0, -0.05, 0]}>
              <coneGeometry args={[0.24, 0.9, 12]} />
              <meshStandardMaterial
                color={bodyColor}
                roughness={0.85}
                metalness={isWraith ? 0.05 : 0.2}
                emissive={isWraith ? "#00605b" : isSentinel ? "#411208" : "#1c0208"}
                emissiveIntensity={isWraith ? 1.2 : isSentinel ? 0.9 : 0.6}
                transparent={isWraith}
                opacity={isWraith ? 0.78 : 1}
              />
            </mesh>
            {/* Jackal Head */}
            <mesh position={[0, 0.36, 0.02]}>
              <boxGeometry args={[0.18, 0.2, 0.2]} />
              <meshStandardMaterial color="#12090d" roughness={0.7} metalness={0.3} />
            </mesh>
            {/* Jackal Snout */}
            <mesh position={[0, 0.32, 0.16]}>
              <boxGeometry args={[0.1, 0.1, 0.16]} />
              <meshStandardMaterial color="#170b10" roughness={0.7} />
            </mesh>
            {/* Tall Pointed Jackal Ears */}
            <mesh position={[0.065, 0.54, 0]} rotation={[0, 0, -0.08]}>
              <coneGeometry args={[0.035, 0.22, 4]} />
              <meshStandardMaterial color="#1a0d12" roughness={0.6} />
            </mesh>
            <mesh position={[-0.065, 0.54, 0]} rotation={[0, 0, 0.08]}>
              <coneGeometry args={[0.035, 0.22, 4]} />
              <meshStandardMaterial color="#1a0d12" roughness={0.6} />
            </mesh>
            {/* Golden Anubis Collar */}
            <mesh position={[0, 0.22, 0]} rotation-x={Math.PI / 2}>
              <torusGeometry args={[0.14, 0.022, 8, 16]} />
              <meshStandardMaterial
                {...goldMat}
                color={isWraith ? "#4ee8d1" : isSentinel ? "#d77b31" : goldMat.color}
                emissive={isWraith ? "#007a72" : isSentinel ? "#7a2508" : goldMat.emissive}
              />
            </mesh>
            {/* Glowing Crimson Eyes */}
            <mesh position={[0.048, 0.38, 0.13]}>
              <sphereGeometry args={[0.024, 8, 8]} />
              <meshStandardMaterial color={auraColor} emissive={auraColor} emissiveIntensity={3} />
            </mesh>
            <mesh position={[-0.048, 0.38, 0.13]}>
              <sphereGeometry args={[0.024, 8, 8]} />
              <meshStandardMaterial color={auraColor} emissive={auraColor} emissiveIntensity={3} />
            </mesh>
            {/* Stun Halo when blinded */}
            <mesh
              ref={(el) => {
                enemyStunRings.current[idx] = el;
              }}
              position={[0, 0.65, 0]}
              rotation-x={Math.PI / 2}
              visible={false}
            >
              <torusGeometry args={[0.22, 0.02, 8, 20]} />
              <meshStandardMaterial color="#fff59d" emissive="#ffd600" emissiveIntensity={2.5} />
            </mesh>
            {/* Eerie Red Aura Light */}
            <pointLight
              intensity={isWraith ? 2 : isSentinel ? 1.2 : 1.6}
              distance={isWraith ? 4.2 : 3.4}
              decay={2}
              color={auraColor}
            />
          </group>
        );
      })}

      {/* Sacred Ankhs */}
      {level.ankhs.map(([x, y], i) => (
        <group
          key={`${level.size}-${i}`}
          position={[x, 0.58, y]}
          ref={(gr) => {
            ankhRefs.current[i] = gr;
          }}
        >
          <mesh position={[0, 0.18, 0]}>
            <torusGeometry args={[0.1, 0.035, 8, 16]} />
            <meshStandardMaterial {...goldMat} />
          </mesh>
          <mesh position={[0, -0.08, 0]}>
            <boxGeometry args={[0.06, 0.32, 0.06]} />
            <meshStandardMaterial {...goldMat} />
          </mesh>
          <mesh position={[0, 0.04, 0]}>
            <boxGeometry args={[0.28, 0.06, 0.06]} />
            <meshStandardMaterial {...goldMat} />
          </mesh>
          <pointLight intensity={1.1} distance={2.2} decay={2} color="#ffca28" />
        </group>
      ))}

      {/* Ancient Papyrus Guide Books */}
      {level.spiritBooks.map(([x, y], i) => (
        <group
          key={`spirit-book-${level.chamberNumber}-${i}`}
          position={[x, 0.4, y]}
          ref={(group) => {
            spiritBookRefs.current[i] = group;
          }}
        >
          <mesh rotation-x={-0.12}>
            <boxGeometry args={[0.36, 0.055, 0.25]} />
            <meshStandardMaterial color="#7a2c12" roughness={0.72} />
          </mesh>
          <mesh position={[-0.085, 0.035, 0]} rotation-z={-0.08}>
            <boxGeometry args={[0.15, 0.018, 0.22]} />
            <meshStandardMaterial color="#f3d79b" roughness={0.9} />
          </mesh>
          <mesh position={[0.085, 0.035, 0]} rotation-z={0.08}>
            <boxGeometry args={[0.15, 0.018, 0.22]} />
            <meshStandardMaterial color="#e8c77f" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.025, 0]}>
            <boxGeometry args={[0.025, 0.025, 0.23]} />
            <meshStandardMaterial color="#d4a017" metalness={0.75} roughness={0.3} />
          </mesh>
          <pointLight intensity={1.5} distance={2.6} color="#ffd54f" />
        </group>
      ))}

      {/* Exit Golden Pyramid Shrine */}
      <group position={[level.exit[0], 0, level.exit[1]]}>
        <mesh ref={door} position={[0, 0.42, 0]} rotation-y={Math.PI / 4}>
          <coneGeometry args={[0.48, 0.84, 4]} />
          <meshStandardMaterial
            color="#d4a017"
            metalness={0.92}
            roughness={0.26}
            emissive="#ffb000"
            emissiveIntensity={0.08}
          />
        </mesh>
        <mesh ref={portalHalo} position={[0, 0.72, 0]} visible={false}>
          <torusGeometry args={[0.38, 0.03, 8, 24]} />
          <meshStandardMaterial color="#fff59d" emissive="#ffd600" emissiveIntensity={2.5} />
        </mesh>
        <pointLight intensity={2} distance={3.5} color="#ffb300" />
      </group>

      {/* Spirit Guide Golden Trail Wisps */}
      {guidePath.slice(0, 8).map(([gx, gy], idx) => (
        <mesh key={`guide-${gx}-${gy}-${idx}`} position={[gx, 0.22 + (idx % 2) * 0.04, gy]}>
          <sphereGeometry args={[0.075, 10, 10]} />
          <meshStandardMaterial
            color="#fff59d"
            emissive="#ffd600"
            emissiveIntensity={2.6 - idx * 0.2}
            transparent
            opacity={Math.max(0.35, 0.92 - idx * 0.08)}
          />
        </mesh>
      ))}

      {/* Player anchor */}
      <group ref={player} />
    </>
  );
});

const gold = "#f2c14e";
const START_GUIDE_TEXT = {
  en: {
    language: "Language",
    promptTitle: "QUICK START GUIDE?",
    guideTitle: "HOW TO SURVIVE THE TOMB",
    prompt: "Would you like a short guide to the controls and objectives before you enter?",
    show: "📜 SHOW GUIDE",
    skip: "SKIP GUIDE",
    move: "move forward or backward",
    turn: "turn",
    jump: "jump over floor spikes and falling stones",
    flare: "use a torch flare to stun nearby Anubis Shadows",
    gate: "Collect the Scarab Key and every Ankh to unlock the Stone Gate",
    items: "Collect oil jars to refill your torch; papyrus books grant Spirit Guide uses",
    heartbeat: "Listen for the heartbeat: it grows faster as a Shadow gets closer",
    continue: "GOT IT — CONTINUE",
  },
  si: {
    language: "භාෂාව",
    promptTitle: "ඉක්මන් ආරම්භක මඟපෙන්වීමක් ඕනෑද?",
    guideTitle: "සොහොන් ගැබේ ජීවත්ව සිටින්නේ මෙහෙමයි",
    prompt: "ඇතුළු වීමට පෙර පාලන සහ අරමුණු ගැන කෙටි මඟපෙන්වීමක් බලන්න කැමතිද?",
    show: "📜 මඟපෙන්වීම පෙන්වන්න",
    skip: "මඟපෙන්වීම මඟහරින්න",
    move: "ඉදිරියට හෝ පසුපසට යන්න",
    turn: "හැරෙන්න",
    jump: "බිම ඇති කටු සහ ඉහළින් වැටෙන ගල් මතින් පනින්න",
    flare: "ළඟ සිටින අනුබිස් සෙවණැලි මොහොතකට නවත්වන්න පන්දම් එළිය භාවිත කරන්න",
    gate: "ගල් දොර අරින්න Scarab යතුර සහ සියලු අන්ක් ලකුණු එකතු කරන්න",
    items: "පන්දම් තෙල් පුරවාගන්න තෙල් බඳුන් එකතු කරන්න; පැපිරස් පොත් Spirit Guide වාර ලබාදෙයි",
    heartbeat: "හෘද ස්පන්දන හඬට සවන් දෙන්න: සෙවණැල්ල ළං වෙද්දී එය වේගවත් වෙයි",
    continue: "තේරුණා — ඉදිරියට යන්න",
  },
  ta: {
    language: "மொழி",
    promptTitle: "விரைவு வழிகாட்டி வேண்டுமா?",
    guideTitle: "கல்லறையில் உயிர் பிழைப்பது எப்படி",
    prompt:
      "உள்ளே செல்வதற்கு முன் கட்டுப்பாடுகள் மற்றும் இலக்குகள் பற்றிய சுருக்கமான வழிகாட்டியைப் பார்க்க விரும்புகிறீர்களா?",
    show: "📜 வழிகாட்டியைக் காட்டு",
    skip: "வழிகாட்டியைத் தவிர்",
    move: "முன்னோக்கி அல்லது பின்னோக்கி நகரவும்",
    turn: "திரும்பவும்",
    jump: "தரை முட்களையும் மேலிருந்து விழும் கற்களையும் தாண்டிக் குதிக்கவும்",
    flare: "அருகிலுள்ள அனுபிஸ் நிழல்களைத் தடுக்க தீப்பந்த ஒளியைப் பயன்படுத்தவும்",
    gate: "கல் கதவைத் திறக்க ஸ்காரப் சாவியையும் எல்லா அங்க் சின்னங்களையும் சேகரிக்கவும்",
    items:
      "தீப்பந்த எண்ணெயை நிரப்ப எண்ணெய் குடுவைகளைச் சேகரிக்கவும்; பபைரஸ் புத்தகங்கள் Spirit Guide பயன்பாடுகளைத் தரும்",
    heartbeat: "இதயத் துடிப்பு ஒலியைக் கேளுங்கள்: நிழல் நெருங்கும்போது அது வேகமாகும்",
    continue: "புரிந்தது — தொடரவும்",
  },
} as const;

const panel: React.CSSProperties = {
  background: "rgba(25,14,6,0.88)",
  border: `1px solid ${gold}`,
  boxShadow: "0 4px 20px rgba(0,0,0,0.6)",
};
const btn: React.CSSProperties = {
  ...panel,
  color: gold,
  padding: "8px 16px",
  cursor: "pointer",
  fontFamily: "inherit",
  letterSpacing: 1.5,
  fontWeight: "bold",
  transition: "all 0.15s ease",
};

function isBadWord(str: string): boolean {
  const normalized = str.toLowerCase().replace(/[^a-z0-9]/g, "");
  const slurs = [
    "ponnaya",
    "hutta",
    "pakaya",
    "kariyo",
    "pkay",
    "fucker",
    "bitch",
    "whore",
    "cunt",
    "nigger",
    "dick",
  ];
  return slurs.some((bad) => normalized.includes(bad));
}

export interface TournamentScore {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

function TournamentBoardView({
  onClose,
  onNewPlayer,
  playerName,
}: {
  onClose: () => void;
  onNewPlayer: () => void;
  playerName: string;
}) {
  const qc = useQueryClient();
  const channelId = useId();

  useEffect(() => {
    const channel = supabase
      .channel(`modal-leaderboard-live-${channelId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "leaderboard" }, () => {
        qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc, channelId]);

  const q = useQuery({
    queryKey: ["tournament_leaderboard"],
    refetchInterval: 4000,
    retry: 2,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leaderboard")
        .select("id, player_name, chamber, seconds, steps, mode, created_at")
        .order("chamber", { ascending: false })
        .order("seconds", { ascending: true })
        .order("steps", { ascending: true })
        .limit(500);
      if (error) throw error;

      const uniquePlayers = new Map<string, TournamentScore>();
      for (const row of data as TournamentScore[]) {
        if (!row.player_name || isBadWord(row.player_name)) continue;
        const key = row.player_name.trim().toLowerCase();
        const existing = uniquePlayers.get(key);
        if (
          !existing ||
          row.chamber > existing.chamber ||
          (row.chamber === existing.chamber && row.seconds < existing.seconds) ||
          (row.chamber === existing.chamber &&
            row.seconds === existing.seconds &&
            row.steps < existing.steps)
        ) {
          uniquePlayers.set(key, row);
        }
      }

      return Array.from(uniquePlayers.values()).sort((a, b) => {
        if (b.chamber !== a.chamber) return b.chamber - a.chamber;
        if (a.seconds !== b.seconds) return a.seconds - b.seconds;
        return a.steps - b.steps;
      });
    },
  });

  const currentPlayerIndex = q.data?.findIndex(
    (score) =>
      playerName.trim().toLocaleLowerCase() === score.player_name.trim().toLocaleLowerCase(),
  );
  const currentPlayerScore =
    currentPlayerIndex !== undefined && currentPlayerIndex >= 3
      ? q.data?.[currentPlayerIndex]
      : undefined;
  const visibleScores = q.data
    ? [
        ...q.data.slice(0, 3).map((score, rankIndex) => ({ score, rankIndex })),
        ...(currentPlayerScore && currentPlayerIndex !== undefined
          ? [{ score: currentPlayerScore, rankIndex: currentPlayerIndex }]
          : []),
      ]
    : [];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        display: "grid",
        placeItems: "center",
        background: "rgba(10,5,2,0.92)",
        backdropFilter: "blur(8px)",
        padding: 16,
      }}
    >
      <div
        style={{
          ...panel,
          width: "min(760px, 96vw)",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          padding: "28px 24px",
          background: "rgba(28,16,7,0.97)",
        }}
      >
        <div style={{ textAlign: "center", marginBottom: 16 }}>
          <div style={{ fontSize: 32, color: gold }}>𓂀 𓆣 𓋹</div>
          <h2 style={{ color: gold, letterSpacing: 4, margin: "6px 0", fontSize: 26 }}>
            HALL OF PHARAOHS
          </h2>
          <p style={{ margin: 0, fontSize: 13, opacity: 0.85, letterSpacing: 1 }}>
            <span style={{ color: "#4caf50", fontWeight: "bold" }}>● LIVE</span> AUTO-UPDATING
            TOURNAMENT RANKINGS
          </p>
        </div>

        <div
          style={{
            flex: 1,
            overflowY: "auto",
            margin: "10px 0",
            borderTop: "1px solid rgba(242,193,78,0.3)",
          }}
        >
          {q.isLoading && !q.data ? (
            <p style={{ textAlign: "center", padding: 30, color: gold }}>
              Unrolling ancient papyrus scrolls…
            </p>
          ) : q.isError && !q.data ? (
            <p style={{ textAlign: "center", padding: 30, color: "#ff8a80" }}>
              Could not connect to temple records.
            </p>
          ) : !q.data?.length ? (
            <p style={{ textAlign: "center", padding: 30, opacity: 0.7 }}>
              No expedition has been recorded yet. Be the first to claim glory!
            </p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "2px solid rgba(242,193,78,0.4)",
                    color: gold,
                    textAlign: "left",
                    fontSize: 13,
                    letterSpacing: 1,
                  }}
                >
                  <th style={{ padding: "10px 6px" }}>RANK</th>
                  <th style={{ padding: "10px 6px" }}>EXPLORER</th>
                  <th style={{ padding: "10px 6px", textAlign: "center" }}>CONQUERED</th>
                  <th style={{ padding: "10px 6px", textAlign: "right" }}>TIME</th>
                  <th style={{ padding: "10px 6px", textAlign: "right" }}>STEPS</th>
                </tr>
              </thead>
              <tbody>
                {visibleScores.map(({ score: s, rankIndex }) => {
                  const badge =
                    rankIndex === 0
                      ? "🥇"
                      : rankIndex === 1
                        ? "🥈"
                        : rankIndex === 2
                          ? "🥉"
                          : `${rankIndex + 1}`;
                  const isCurrentPlayer =
                    playerName.trim().toLocaleLowerCase() ===
                    s.player_name.trim().toLocaleLowerCase();
                  return (
                    <tr
                      key={s.id}
                      style={{
                        borderBottom: "1px solid rgba(242,193,78,0.15)",
                        background: isCurrentPlayer
                          ? "rgba(0,229,255,0.18)"
                          : rankIndex < 3
                            ? "rgba(242,193,78,0.06)"
                            : "transparent",
                        boxShadow: isCurrentPlayer ? "inset 3px 0 #00e5ff" : undefined,
                      }}
                    >
                      <td
                        style={{
                          padding: "10px 6px",
                          fontWeight: "bold",
                          color: isCurrentPlayer ? "#00e5ff" : gold,
                        }}
                      >
                        {badge}
                      </td>
                      <td
                        style={{
                          padding: "10px 6px",
                          fontWeight: rankIndex < 3 || isCurrentPlayer ? "bold" : "normal",
                          color: isCurrentPlayer ? "#b2faff" : undefined,
                        }}
                      >
                        {s.player_name}
                        {isCurrentPlayer && (
                          <span
                            style={{
                              marginLeft: 8,
                              padding: "2px 7px",
                              border: "1px solid #00e5ff",
                              borderRadius: 999,
                              color: "#00e5ff",
                              fontSize: 10,
                              letterSpacing: 1,
                            }}
                          >
                            YOU
                          </span>
                        )}
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "center", color: gold }}>
                        Chamber {s.chamber} Cleared
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "right" }}>
                        {Math.floor(s.seconds / 60)}:{String(s.seconds % 60).padStart(2, "0")}
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "right", opacity: 0.8 }}>
                        {s.steps}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "center",
            gap: 12,
            flexWrap: "wrap",
            marginTop: 14,
          }}
        >
          <a
            href="/leaderboard"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              ...btn,
              padding: "10px 20px",
              fontSize: 14,
              textDecoration: "none",
              background: "rgba(242,193,78,0.16)",
            }}
          >
            📺 OPEN FULL-SCREEN LIVE DASHBOARD ↗
          </a>
          <button
            style={{
              ...btn,
              padding: "10px 28px",
              fontSize: 15,
              background: gold,
              color: "#2a1606",
            }}
            onClick={onClose}
          >
            RETURN TO EXPEDITION
          </button>
          <button
            style={{
              ...btn,
              padding: "10px 24px",
              fontSize: 14,
              borderColor: "#80cbc4",
              color: "#80cbc4",
            }}
            onClick={onNewPlayer}
          >
            NEW PLAYER
          </button>
        </div>
      </div>
    </div>
  );
}

const KEYS: Record<string, Dir> = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
};

function makeInitialEnemies(level: Level): EnemyRuntime[] {
  return level.enemies.map(([x, y], index) => ({
    kind: enemyKindFor(level.chamberNumber, index),
    x,
    y,
    nextMoveAt: 0,
    stunnedUntil: 0,
    hitCooldownUntil: 0,
  }));
}

function playPickupSounds(...effects: (() => void)[]) {
  for (const play of effects) {
    try {
      play();
    } catch {
      // Audio failures must not interrupt item pickup or game-state updates.
    }
  }
}

function createDistinctMazeSeed(chamberIndex: number, avoidSeed?: number): number {
  const storageKey = `tomb-maze-last-layout-${chamberIndex}`;
  let previousLayout = "";
  try {
    previousLayout = localStorage.getItem(storageKey) ?? "";
  } catch {
    // Continue with a random seed if browser storage is unavailable.
  }

  const randomSeed = () => {
    const value = new Uint32Array(1);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(value);
      return value[0]!;
    }
    return Math.floor(Math.random() * 0xffffffff);
  };

  let candidate = randomSeed();
  for (let attempt = 0; attempt < 64; attempt++) {
    if (candidate === avoidSeed) candidate = (candidate + 0x9e3779b9) >>> 0;
    const nextLevel = makeLevel(chamberIndex, candidate + chamberIndex * 101);
    const signature = nextLevel.grid.map((row) => row.join("")).join("");
    if (signature !== previousLayout) {
      try {
        localStorage.setItem(storageKey, signature);
      } catch {
        // Keep the generated seed even if browser storage is unavailable.
      }
      return candidate;
    }
    candidate = (candidate + 0x9e3779b9) >>> 0;
  }

  return candidate;
}

export function MazeGame() {
  const adminSettings = useMemo(() => getGameSettings(), []);
  const [name, setName] = useState(() =>
    typeof window !== "undefined" ? localStorage.getItem("pharaoh_name") || "" : "",
  );
  const [nameError, setNameError] = useState("");
  const [checkingName, setCheckingName] = useState(false);
  const retryRunRef = useRef(false);
  const [hasEnteredName, setHasEnteredName] = useState(false);
  const [startGuide, setStartGuide] = useState<"ask" | "guide" | "closed">("ask");
  const [startGuideLanguage, setStartGuideLanguage] = useState<keyof typeof START_GUIDE_TEXT>("en");
  const guideText = START_GUIDE_TEXT[startGuideLanguage];

  const [n, setN] = useState(() => adminSettings.startChamber ?? 0);
  const [seed, setSeed] = useState(() => createDistinctMazeSeed(adminSettings.startChamber ?? 0));
  const level = useMemo(() => makeLevel(n, seed + n * 101), [n, seed]);

  const initialHeartCount = adminSettings.godMode ? 99 : adminSettings.initialHearts || 3;
  const [hearts, setHearts] = useState(initialHeartCount);
  const heartsRef = useRef(initialHeartCount);

  const [chamberTimeLeft, setChamberTimeLeft] = useState(() =>
    Math.round(level.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)),
  );
  const [totalSeconds, setTotalSeconds] = useState(0);
  const totalSecondsRef = useRef(totalSeconds);
  totalSecondsRef.current = totalSeconds;
  const [totalSteps, setTotalSteps] = useState(0);

  const [torchOil, setTorchOil] = useState(100);
  const torchOilRef = useRef(100);
  useEffect(() => {
    torchOilRef.current = torchOil;
  }, [torchOil]);

  const [hasShield, setHasShield] = useState(false);
  const [flashCooldown, setFlashCooldown] = useState(0);
  const flashCooldownRef = useRef(0);
  useEffect(() => {
    flashCooldownRef.current = flashCooldown;
  }, [flashCooldown]);

  const isFlashingRef = useRef(false);
  const [nearShadow, setNearShadow] = useState(false);
  const wasGhostNearRef = useRef(false);

  const [gotAnkhs, setGotAnkhs] = useState(0);
  const [hasKey, setHasKey] = useState(false);
  const [wonChamber, setWonChamber] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [gameOverCountdown, setGameOverCountdown] = useState<number | null>(null);
  const [abandoned, setAbandoned] = useState(false);
  const [started, setStarted] = useState(false);
  const [compassIdx, setCompassIdx] = useState(2);
  const [muted, setMuted] = useState(() => sound.isMuted());
  const [paused, setPaused] = useState(false);
  const [effectsVolume, setEffectsVolume] = useState(() =>
    loadVolumeSetting("tomb_effects_volume", sound.getEffectsVolume()),
  );
  const [ambienceVolume, setAmbienceVolume] = useState(() =>
    loadVolumeSetting("tomb_ambience_volume", sound.getAmbienceVolume()),
  );
  const [explorerProgress, setExplorerProgress] =
    useState<ExplorerProgress>(EMPTY_EXPLORER_PROGRESS);
  const [chamberReward, setChamberReward] = useState<{
    shards: number;
    totalShards: number;
    unlocked: AchievementId[];
  } | null>(null);
  const [showAchievements, setShowAchievements] = useState(false);
  const chamberElapsedSecondsRef = useRef(0);
  const damageTakenThisChamberRef = useRef(false);
  const pauseStartedAtRef = useRef<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [allowTryAgain, setAllowTryAgain] = useState(false);
  const gameRootRef = useRef<HTMLDivElement>(null);
  const [guidePath, setGuidePath] = useState<[number, number][]>([]);

  const [banner, setBanner] = useState<string | null>(null);
  const [damageFlash, setDamageFlash] = useState(false);
  const [shieldFlash, setShieldFlash] = useState(false);
  const [showTournament, setShowTournament] = useState(false);

  const isPlayingRef = useRef(false);
  const isRunActiveRef = useRef(false);
  const pauseToggleRef = useRef<() => void>(() => {});
  const canTogglePauseRef = useRef(false);
  canTogglePauseRef.current = started && !gameOver && !wonChamber && !showTournament;
  useEffect(() => {
    isPlayingRef.current = started && !paused && !wonChamber && !gameOver && !showTournament;
  }, [started, paused, wonChamber, gameOver, showTournament]);
  useEffect(() => {
    isRunActiveRef.current = started && !wonChamber && !gameOver && !showTournament;
  }, [started, wonChamber, gameOver, showTournament]);

  useEffect(() => {
    if (!started || paused || wonChamber || gameOver || showTournament) {
      sound.stopHeartbeat();
      return;
    }
    sound.startHeartbeat();
    return () => sound.stopHeartbeat();
  }, [started, paused, wonChamber, gameOver, showTournament]);

  useEffect(() => {
    sound.setEffectsVolume(effectsVolume);
  }, [effectsVolume]);

  useEffect(() => {
    sound.setAmbienceVolume(ambienceVolume);
  }, [ambienceVolume]);

  useEffect(() => {
    sound.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    if (!gameOver || allowTryAgain || showTournament) {
      setGameOverCountdown(null);
      return;
    }

    setGameOverCountdown(8);
    const countdown = setInterval(() => {
      setGameOverCountdown((remaining) => (remaining === null ? null : Math.max(0, remaining - 1)));
    }, 1000);
    const openLeaderboard = setTimeout(() => setShowTournament(true), 8000);
    return () => {
      clearInterval(countdown);
      clearTimeout(openLeaderboard);
    };
  }, [gameOver, allowTryAgain, showTournament]);

  const playerInvulnUntilRef = useRef(0);
  const cameraShakeUntilRef = useRef(0);

  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const damageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shieldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const input = useRef<Input>({ move: null, turns: 0, jump: false });
  const game = useRef<GameState>({
    x: level.start[0],
    y: level.start[1],
    facing: 2,
    collected: new Set(),
    hasKey: false,
    hasShield: false,
    collectedOil: new Set(),
    collectedSpiritBooks: new Set(),
    enemies: makeInitialEnemies(level),
  });

  const moves = useRef(0);
  const liveSessionId = useRef("");
  const canvasEl = useRef<HTMLCanvasElement | null>(null);
  const [hint, setHint] = useState<{ loading: boolean; text?: string } | null>(null);
  const [guideUses, setGuideUses] = useState(0);
  const guideUsesRef = useRef(0);
  const qc = useQueryClient();

  useEffect(() => {
    type AdminPresence = { role?: string; allowTryAgain?: unknown };
    const channel: RealtimeChannel = supabase.channel("game-admin-controls", {
      config: {
        private: false,
        presence: { key: `game-${crypto.randomUUID()}` },
        broadcast: { self: false },
      },
    });
    const syncFromPresence = () => {
      const admin = Object.values(channel.presenceState<AdminPresence>())
        .flat()
        .find((entry) => entry.role === "admin-controls");
      if (typeof admin?.allowTryAgain === "boolean") {
        setAllowTryAgain(admin.allowTryAgain);
      }
    };

    channel
      .on("presence", { event: "sync" }, syncFromPresence)
      .on("broadcast", { event: "game-settings" }, ({ payload }) => {
        const next = (payload as { allowTryAgain?: unknown })?.allowTryAgain;
        if (typeof next === "boolean") setAllowTryAgain(next);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") syncFromPresence();
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      if (damageTimerRef.current) clearTimeout(damageTimerRef.current);
      if (shieldTimerRef.current) clearTimeout(shieldTimerRef.current);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
      sound.stopAmbience();
      sound.setPaused(false);
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!started) return;
    if (!liveSessionId.current) liveSessionId.current = crypto.randomUUID();

    const channel: RealtimeChannel = supabase.channel("live-game-spectators", {
      config: { private: false, broadcast: { self: false } },
    });
    let timer: ReturnType<typeof setInterval> | undefined;
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (!isRunActiveRef.current) return;
        const current = game.current;
        const state: LivePlayerState = {
          sessionId: liveSessionId.current,
          name: name.trim(),
          chamberIndex: n,
          seed,
          x: current.x,
          y: current.y,
          facing: current.facing,
          hearts: heartsRef.current,
          torchOil: torchOilRef.current,
          stepCount: moves.current,
          hasKey: current.hasKey,
          gateOpen: current.hasKey && current.collected.size === level.ankhs.length,
          hasShield: current.hasShield,
          collectedAnkhs: [...current.collected],
          collectedOil: [...current.collectedOil],
          enemies: current.enemies.map((enemy) => [enemy.x, enemy.y] as [number, number]),
          sentAt: Date.now(),
        };
        void channel
          .send({ type: "broadcast", event: "player-state", payload: state })
          .catch(() => {});
      }, 250);
    });

    return () => {
      if (timer) clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [started, n, name, seed, level.ankhs.length]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await gameRootRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if fullscreen blocked
    }
  };

  const toggleMute = () => {
    const next = !muted;
    sound.setMuted(next);
    setMuted(next);
    if (!next && started) sound.startAmbience();
  };

  const togglePause = () => {
    const nextPaused = !paused;
    if (nextPaused) setShowAchievements(false);
    input.current.move = null;
    input.current.turns = 0;
    input.current.jump = false;
    if (nextPaused) {
      pauseStartedAtRef.current = Date.now();
    } else if (pauseStartedAtRef.current !== null) {
      const pausedAt = pauseStartedAtRef.current;
      const pausedDuration = Date.now() - pausedAt;
      const shiftDeadline = (deadline: number) =>
        deadline > pausedAt ? deadline + pausedDuration : deadline;
      playerInvulnUntilRef.current = shiftDeadline(playerInvulnUntilRef.current);
      cameraShakeUntilRef.current = shiftDeadline(cameraShakeUntilRef.current);
      for (const enemy of game.current.enemies) {
        enemy.stunnedUntil = shiftDeadline(enemy.stunnedUntil);
        enemy.hitCooldownUntil = shiftDeadline(enemy.hitCooldownUntil);
        enemy.nextMoveAt = shiftDeadline(enemy.nextMoveAt);
      }
      pauseStartedAtRef.current = null;
    }
    sound.setPaused(nextPaused);
    setPaused(nextPaused);
  };
  pauseToggleRef.current = togglePause;

  const changeEffectsVolume = (value: number) => {
    const nextVolume = Math.max(0, Math.min(1, value));
    setEffectsVolume(nextVolume);
    sound.setEffectsVolume(nextVolume);
    saveVolumeSetting("tomb_effects_volume", nextVolume);
  };

  const changeAmbienceVolume = (value: number) => {
    const nextVolume = Math.max(0, Math.min(1, value));
    setAmbienceVolume(nextVolume);
    sound.setAmbienceVolume(nextVolume);
    saveVolumeSetting("tomb_ambience_volume", nextVolume);
  };

  const flashDamage = useCallback(() => {
    setDamageFlash(true);
    cameraShakeUntilRef.current = Date.now() + 450;
    if (damageTimerRef.current) clearTimeout(damageTimerRef.current);
    damageTimerRef.current = setTimeout(() => setDamageFlash(false), 450);
  }, []);

  const flashShieldBlock = useCallback(() => {
    setShieldFlash(true);
    cameraShakeUntilRef.current = Date.now() + 300;
    if (shieldTimerRef.current) clearTimeout(shieldTimerRef.current);
    shieldTimerRef.current = setTimeout(() => setShieldFlash(false), 550);
  }, []);

  const showBannerMessage = useCallback((msg: string) => {
    setBanner(msg);
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setBanner(null), 3000);
  }, []);

  const triggerJump = useCallback(() => {
    if (!isPlayingRef.current) return;
    input.current.jump = true;
  }, []);

  const triggerTorchFlash = useCallback(() => {
    if (!isPlayingRef.current) return;
    if (flashCooldownRef.current > 0) return;
    if (torchOilRef.current < 5) {
      showBannerMessage("🔥 Not enough torch oil to flare!");
      return;
    }

    setTorchOil((o) => {
      const next = Math.max(0, o - 5);
      torchOilRef.current = next;
      return next;
    });
    setFlashCooldown(7);
    flashCooldownRef.current = 7;
    isFlashingRef.current = true;
    sound.torchFlash();

    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      isFlashingRef.current = false;
    }, 700);

    const nowMs = Date.now();
    let blindedCount = 0;
    game.current.enemies.forEach((enemy) => {
      const dist = Math.hypot(game.current.x - enemy.x, game.current.y - enemy.y);
      if (dist <= 6) {
        const [rx, ry] = repelEnemyPosition(
          level,
          [enemy.x, enemy.y],
          [game.current.x, game.current.y],
          game.current.hasKey && game.current.collected.size === level.ankhs.length,
          4,
        );
        enemy.prevX = enemy.x;
        enemy.prevY = enemy.y;
        enemy.x = rx;
        enemy.y = ry;
        enemy.stunnedUntil = nowMs + 4500;
        blindedCount++;
      }
    });

    if (blindedCount > 0) {
      showBannerMessage(
        `🔦 Torch Flare blinded ${blindedCount > 1 ? `${blindedCount} Anubis Shadows` : "the Anubis Shadow"}!`,
      );
    } else {
      showBannerMessage("🔦 Blinding Torch Flare ignited the chamber!");
    }
  }, [level, showBannerMessage]);

  const triggerJumpRef = useRef(triggerJump);
  const triggerTorchFlashRef = useRef(triggerTorchFlash);
  useEffect(() => {
    triggerJumpRef.current = triggerJump;
    triggerTorchFlashRef.current = triggerTorchFlash;
  }, [triggerJump, triggerTorchFlash]);

  const pressDir = (d: Dir) => {
    if (!isPlayingRef.current) return;
    if (d[0] !== 0) {
      input.current.turns += d[0];
      setCompassIdx((((game.current.facing + input.current.turns) % 4) + 4) % 4);
    } else {
      input.current.move = d;
    }
  };
  const releaseDir = () => {
    input.current.move = null;
  };

  // Stable single-registration keyboard listener (prevents key-drop freezes on oil tick)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        if (canTogglePauseRef.current) {
          e.preventDefault();
          pauseToggleRef.current();
        }
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!isPlayingRef.current) return;
      if (e.code === "Space") {
        e.preventDefault();
        triggerJumpRef.current();
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        triggerTorchFlashRef.current();
        return;
      }
      const d = KEYS[e.code];
      if (d) {
        e.preventDefault();
        if (!(e.repeat && d[0] !== 0)) {
          if (d[0] !== 0) {
            input.current.turns += d[0];
          } else {
            input.current.move = d;
          }
        }
      }
    };
    const up = (e: KeyboardEvent) => {
      if (KEYS[e.code]) {
        input.current.move = null;
      }
    };
    const resetInput = () => {
      input.current.move = null;
      input.current.turns = 0;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", resetInput);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", resetInput);
    };
  }, []);

  // 1-second Game Clock (Timer, Torch Oil, Flash Cooldown, Heart Timer) — independent from enemy speed!
  useEffect(() => {
    if (!started || paused || wonChamber || gameOver || showTournament) return;

    const clockTimer = setInterval(() => {
      chamberElapsedSecondsRef.current += 1;
      setTotalSeconds((t) => t + 1);
      setTotalSteps(moves.current);
      setCompassIdx(((game.current.facing % 4) + 4) % 4);
      setFlashCooldown((cd) => Math.max(0, cd - 1));

      if (!adminSettings.infiniteTorch) {
        setTorchOil((oil) => Math.max(0, oil - (adminSettings.torchDecayRate || 1.2)));
      }

      if ((adminSettings.chamberTimeFactor || 1.0) < 500) {
        setChamberTimeLeft((left) => {
          if (left <= 1) {
            sound.heartLost();
            flashDamage();
            showBannerMessage("⏳ Time expired! Anubis claims a heart!");
            if (!adminSettings.godMode) {
              const nextHearts = Math.max(0, heartsRef.current - 1);
              heartsRef.current = nextHearts;
              setHearts(nextHearts);
              if (nextHearts <= 0) {
                setGameOver(true);
                sound.gameOver();
              }
            }
            return Math.round(level.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0));
          }
          return left - 1;
        });
      }
    }, 1000);

    return () => clearInterval(clockTimer);
  }, [
    started,
    paused,
    wonChamber,
    gameOver,
    showTournament,
    level,
    adminSettings,
    flashDamage,
    showBannerMessage,
  ]);

  // Separate Anubis Shadow AI Step Interval (does NOT reset when stunned!)
  useEffect(() => {
    if (
      !started ||
      paused ||
      wonChamber ||
      gameOver ||
      showTournament ||
      adminSettings.enemyDisabled
    )
      return;

    const enemyTimer = setInterval(() => {
      const nowMs = Date.now();
      let minDist = Infinity;
      let closestEnemy: EnemyRuntime | null = null;

      for (const enemy of game.current.enemies) {
        const dist = Math.hypot(game.current.x - enemy.x, game.current.y - enemy.y);
        if (dist < minDist) {
          minDist = dist;
          closestEnemy = enemy;
        }

        if (nowMs <= enemy.stunnedUntil) {
          enemy.nextMoveAt = Math.max(enemy.nextMoveAt, enemy.stunnedUntil);
          continue;
        }
        if (nowMs < enemy.nextMoveAt) continue;

        const prev: [number, number] | undefined =
          enemy.prevX !== undefined && enemy.prevY !== undefined
            ? [enemy.prevX, enemy.prevY]
            : undefined;
        const [nx, ny] = stepEnemy(
          level,
          [enemy.x, enemy.y],
          [game.current.x, game.current.y],
          game.current.hasKey && game.current.collected.size === level.ankhs.length,
          prev,
          enemy.kind,
        );
        enemy.prevX = enemy.x;
        enemy.prevY = enemy.y;
        enemy.x = nx;
        enemy.y = ny;
        const speed = enemy.kind === "wraith" ? 0.62 : enemy.kind === "sentinel" ? 1.55 : 1;
        enemy.nextMoveAt =
          nowMs + Math.max(300, Math.round((adminSettings.enemySpeedSeconds || 1) * 1000 * speed));
      }

      const closeness = Number.isFinite(minDist)
        ? Math.max(0, Math.min(1, (8 - minDist) / 6.5))
        : 0;
      sound.setHeartbeatIntensity(0.16 + closeness * 0.84);

      const ghostIsNear = minDist <= 4.5;
      setNearShadow(ghostIsNear);
      if (ghostIsNear && !wasGhostNearRef.current && closestEnemy) {
        const facingIndex = ((game.current.facing % 4) + 4) % 4;
        const right = FACING[(facingIndex + 1) % 4]!;
        const dx = closestEnemy.x - game.current.x;
        const dy = closestEnemy.y - game.current.y;
        const pan = (dx * right[0] + dy * right[1]) / Math.max(1, minDist);
        sound.ghostWhisper(pan);
      }
      wasGhostNearRef.current = ghostIsNear;
    }, 200);

    return () => clearInterval(enemyTimer);
  }, [started, paused, wonChamber, gameOver, showTournament, level, adminSettings]);

  const submitScore = useMutation<
    { improved: boolean; viaPublicKey?: boolean },
    Error,
    { chamberCount: number; timeSeconds: number; stepCount: number; retryExisting: boolean }
  >({
    mutationFn: async ({
      chamberCount,
      timeSeconds,
      stepCount,
      retryExisting,
    }: {
      chamberCount: number;
      timeSeconds: number;
      stepCount: number;
      retryExisting: boolean;
    }) => {
      const finalName = name.trim().slice(0, 24) || "Unknown Explorer";
      const payload = {
        playerName: finalName,
        chamber: chamberCount,
        seconds: Math.max(1, timeSeconds),
        steps: Math.max(1, stepCount),
        retryExisting,
      };

      let serverError: string | null = null;
      try {
        const result = await submitPlayerScore({ data: payload });
        if (result.ok) return { improved: result.improved };
        serverError = "The server rejected the score.";
      } catch (error) {
        serverError = error instanceof Error ? error.message : String(error);
      }

      // A missing/revoked secret key breaks every server function. The public key can
      // still insert under the leaderboard's insert policy, so fall back rather than
      // losing the run entirely.
      if (isUnregisteredKeyError(serverError) || /server/i.test(serverError ?? "")) {
        const fallback = await writeScoreWithPublicKey(payload);
        if (fallback.ok) return { improved: fallback.improved, viaPublicKey: true };
        throw new Error(
          fallback.error ?? serverError ?? "The expedition score could not be saved.",
        );
      }

      throw new Error(serverError ?? "The expedition score could not be saved.");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
      qc.invalidateQueries({ queryKey: ["live_leaderboard_all"] });
    },
    onError: () => {
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
    },
  });
  const submitScoreMutate = submitScore.mutate;

  const repelSingleEnemy = useCallback(
    (enemyIndex: number) => {
      const enemy = game.current.enemies[enemyIndex];
      if (!enemy) return;
      const nowMs = Date.now();
      enemy.stunnedUntil = nowMs + 3500;
      enemy.hitCooldownUntil = nowMs + 3500;
      const [rx, ry] = repelEnemyPosition(
        level,
        [enemy.x, enemy.y],
        [game.current.x, game.current.y],
        game.current.hasKey && game.current.collected.size === level.ankhs.length,
        5,
      );
      enemy.prevX = enemy.x;
      enemy.prevY = enemy.y;
      enemy.x = rx;
      enemy.y = ry;
    },
    [level],
  );

  const handleDamage = useCallback(
    (source: "trap" | "falling" | "enemy", enemyIndex = 0) => {
      if (!isPlayingRef.current || adminSettings.godMode) return;
      const nowMs = Date.now();

      if (source === "enemy") {
        // Invulnerability grace period prevents freeze/chain-hits
        if (nowMs < playerInvulnUntilRef.current) {
          repelSingleEnemy(enemyIndex);
          return;
        }
        playerInvulnUntilRef.current = nowMs + 2500;
        repelSingleEnemy(enemyIndex);
      }

      if (game.current.hasShield) {
        game.current.hasShield = false;
        setHasShield(false);
        sound.shieldBreak();
        flashShieldBlock();
        showBannerMessage("🛡️ Ra's Sun Shield shattered! Blocked the lethal attack!");
        return;
      }

      const dmg = source === "enemy" ? 1 : (adminSettings.trapDamage ?? 1);
      if (dmg <= 0) return;

      damageTakenThisChamberRef.current = true;
      if (source !== "enemy") {
        sound.trapHit();
      } else {
        sound.ghostStrike();
      }
      sound.heartLost();
      flashDamage();
      showBannerMessage(
        source === "falling"
          ? "🪨 A falling ceiling stone hit you! Lost 1 heart!"
          : source === "trap"
            ? "⚡ Stepped on floor spikes! Lost 1 heart!"
            : "💀 Anubis Shadow struck you! Lost 1 heart!",
      );

      const nextHearts = Math.max(0, heartsRef.current - dmg);
      heartsRef.current = nextHearts;
      setHearts(nextHearts);
      if (nextHearts <= 0) {
        input.current.move = null;
        input.current.turns = 0;
        setGameOver(true);
        sound.gameOver();
      }
    },
    [
      adminSettings.godMode,
      adminSettings.trapDamage,
      flashDamage,
      flashShieldBlock,
      repelSingleEnemy,
      showBannerMessage,
    ],
  );

  const advanceToNextChamber = () => {
    const nextN = n + 1;
    const nextL = makeLevel(nextN, seed + nextN * 101);
    game.current = {
      x: nextL.start[0],
      y: nextL.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      hasShield: false,
      collectedOil: new Set(),
      collectedSpiritBooks: new Set(),
      enemies: makeInitialEnemies(nextL),
    };
    input.current = { move: null, turns: 0, jump: false };
    chamberElapsedSecondsRef.current = 0;
    damageTakenThisChamberRef.current = false;
    setChamberReward(null);
    playerInvulnUntilRef.current = 0;
    setN(nextN);
    setCompassIdx(2);
    setGotAnkhs(0);
    setHasKey(false);
    setHasShield(false);
    setWonChamber(false);
    setNearShadow(false);
    setChamberTimeLeft(
      Math.round(nextL.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)),
    );
    setTorchOil(100);
    setHint(null);
    setGuidePath([]);
    showBannerMessage(`Entered Chamber ${toRoman(nextL.chamberNumber)}: ${nextL.chamberName}`);
  };

  const restartFromChamberOne = () => {
    retryRunRef.current = true;
    guideUsesRef.current = 0;
    setGuideUses(0);
    const startChamberIndex = adminSettings.startChamber ?? 0;
    const nextSeed = createDistinctMazeSeed(startChamberIndex, seed);
    setSeed(nextSeed);
    const firstL = makeLevel(startChamberIndex, nextSeed + startChamberIndex * 101);
    game.current = {
      x: firstL.start[0],
      y: firstL.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      hasShield: false,
      collectedOil: new Set(),
      collectedSpiritBooks: new Set(),
      enemies: makeInitialEnemies(firstL),
    };
    input.current = { move: null, turns: 0, jump: false };
    chamberElapsedSecondsRef.current = 0;
    damageTakenThisChamberRef.current = false;
    setChamberReward(null);
    playerInvulnUntilRef.current = 0;
    const resetHearts = adminSettings.godMode ? 99 : adminSettings.initialHearts || 3;
    heartsRef.current = resetHearts;
    setN(startChamberIndex);
    setCompassIdx(2);
    setHearts(resetHearts);
    setChamberTimeLeft(
      Math.round(firstL.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)),
    );
    setTorchOil(100);
    setGotAnkhs(0);
    setHasKey(false);
    setHasShield(false);
    setWonChamber(false);
    setGameOver(false);
    setAbandoned(false);
    setNearShadow(false);
    setTotalSeconds(0);
    setTotalSteps(0);
    moves.current = 0;
    submitScore.reset();
    setHint(null);
    setGuidePath([]);
  };

  const startNewPlayer = () => {
    retryRunRef.current = false;
    setExplorerProgress(EMPTY_EXPLORER_PROGRESS);
    setChamberReward(null);
    guideUsesRef.current = 0;
    setGuideUses(0);
    const startChamberIndex = adminSettings.startChamber ?? 0;
    const nextSeed = createDistinctMazeSeed(startChamberIndex, seed);
    setSeed(nextSeed);
    const firstLevel = makeLevel(startChamberIndex, nextSeed + startChamberIndex * 101);
    const resetHearts = adminSettings.godMode ? 99 : adminSettings.initialHearts || 3;

    game.current = {
      x: firstLevel.start[0],
      y: firstLevel.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      hasShield: false,
      collectedOil: new Set(),
      collectedSpiritBooks: new Set(),
      enemies: makeInitialEnemies(firstLevel),
    };
    input.current = { move: null, turns: 0, jump: false };
    moves.current = 0;
    heartsRef.current = resetHearts;
    torchOilRef.current = 100;
    flashCooldownRef.current = 0;
    isFlashingRef.current = false;
    playerInvulnUntilRef.current = 0;
    cameraShakeUntilRef.current = 0;
    submitScore.reset();
    localStorage.removeItem("pharaoh_name");

    setName("");
    setNameError("");
    setHasEnteredName(false);
    setStarted(false);
    setGameOver(false);
    setAbandoned(false);
    setWonChamber(false);
    setShowTournament(false);
    setN(startChamberIndex);
    setCompassIdx(2);
    setHearts(resetHearts);
    setTorchOil(100);
    setFlashCooldown(0);
    setGotAnkhs(0);
    setHasKey(false);
    setHasShield(false);
    setNearShadow(false);
    setTotalSeconds(0);
    setTotalSteps(0);
    setChamberTimeLeft(
      Math.round(firstLevel.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)),
    );
    setHint(null);
    setGuidePath([]);
    setBanner(null);
    setDamageFlash(false);
    setShieldFlash(false);
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
  };

  const triggerExitGameOver = () => {
    input.current.move = null;
    input.current.turns = 0;
    heartsRef.current = 0;
    setHearts(0);
    setAbandoned(true);
    setGameOver(true);
    setGuidePath([]);
    setHint(null);
    sound.gameOver();
  };

  const askGuide = () => {
    if (guideUsesRef.current <= 0) {
      showBannerMessage("Find an Ancient Papyrus Book to ask the Spirit Guide.");
      return;
    }
    guideUsesRef.current -= 1;
    setGuideUses(guideUsesRef.current);
    const g = game.current;
    const res = computeSpiritGuide(
      level,
      [g.x, g.y],
      g.facing,
      g.collected,
      g.hasKey,
      g.enemies.map((e) => [e.x, e.y]),
      g.hasKey && g.collected.size === level.ankhs.length,
    );
    setHint({ loading: false, text: res.text });
    setGuidePath(res.path);
    if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
    guideTimerRef.current = setTimeout(() => setGuidePath([]), 8000);
  };

  const collectGuideBook = useCallback(() => {
    guideUsesRef.current += 1;
    setGuideUses(guideUsesRef.current);
    showBannerMessage(`𓏛 Ancient Guide Book claimed! Spirit Guide uses: ${guideUsesRef.current}`);
  }, [showBannerMessage]);

  const handleCollectAnkh = useCallback((total: number) => setGotAnkhs(total), []);
  const handleCollectKey = useCallback(() => {
    setHasKey(true);
    const missingAnkhs = Math.max(0, level.ankhs.length - game.current.collected.size);
    showBannerMessage(
      missingAnkhs > 0
        ? `𓆣 Scarab Key found! Collect ${missingAnkhs} more Ankh${missingAnkhs === 1 ? "" : "s"} to open the Stone Gate.`
        : "𓆣 Scarab Key found! The Stone Gate is opening.",
    );
  }, [level.ankhs.length, showBannerMessage]);
  const handleCollectShield = useCallback(() => {
    setHasShield(true);
    showBannerMessage("🛡️ Sun Shield of Ra acquired! Will block 1 lethal attack.");
  }, [showBannerMessage]);
  const handleCollectOil = useCallback(() => {
    setTorchOil(100);
    torchOilRef.current = 100;
    showBannerMessage("🏺 Torch replenished with sacred oil!");
  }, [showBannerMessage]);
  const handleLeapTrapSuccess = useCallback(
    () => showBannerMessage("🦘 Leaped clean over the floor spikes!"),
    [showBannerMessage],
  );
  const handleTrapHit = useCallback(() => handleDamage("trap"), [handleDamage]);
  const handleFallingRockHit = useCallback(() => handleDamage("falling"), [handleDamage]);
  const handleEnemyHit = useCallback((idx: number) => handleDamage("enemy", idx), [handleDamage]);
  const handleGateBlocked = useCallback(() => {
    const missingAnkhs = Math.max(0, level.ankhs.length - gotAnkhs);
    const requirements = [
      !hasKey ? "Scarab Key" : "",
      missingAnkhs > 0 ? `${missingAnkhs} more Ankh${missingAnkhs === 1 ? "" : "s"}` : "",
    ].filter(Boolean);
    showBannerMessage(`𓉐 Stone Gate sealed — need ${requirements.join(" + ")}.`);
  }, [gotAnkhs, hasKey, level.ankhs.length, showBannerMessage]);
  const handleWin = useCallback(() => {
    const newlyConquered = n + 1;
    const previousProgress = loadExplorerProgress(name);
    const firstClear = !previousProgress.clearedChambers.includes(newlyConquered);
    const achievementAttempts: AchievementId[] = [];
    if (newlyConquered === 1) achievementAttempts.push("first-chamber");
    if (!adminSettings.godMode && !damageTakenThisChamberRef.current) {
      achievementAttempts.push("flawless-chamber");
    }
    const configuredFactor = adminSettings.chamberTimeFactor || 1;
    const effectiveTimeLimit =
      configuredFactor >= 500 ? level.estimatedSeconds : level.estimatedSeconds * configuredFactor;
    if (chamberElapsedSecondsRef.current <= effectiveTimeLimit * 0.6) {
      achievementAttempts.push("swift-clear");
    }

    const unlocked = achievementAttempts.filter(
      (id) => !previousProgress.achievements.includes(id),
    );
    const shards =
      (firstClear ? 5 : 0) +
      unlocked.reduce(
        (total, id) =>
          total + (ACHIEVEMENTS.find((achievement) => achievement.id === id)?.reward ?? 0),
        0,
      );
    const nextProgress: ExplorerProgress = {
      relicShards: previousProgress.relicShards + shards,
      achievements: [...previousProgress.achievements, ...unlocked],
      clearedChambers: firstClear
        ? [...previousProgress.clearedChambers, newlyConquered]
        : previousProgress.clearedChambers,
    };
    saveExplorerProgress(name, nextProgress);
    setExplorerProgress(nextProgress);
    setChamberReward({ shards, totalShards: nextProgress.relicShards, unlocked });
    input.current.move = null;
    setWonChamber(true);
    submitScoreMutate({
      chamberCount: newlyConquered,
      timeSeconds: totalSecondsRef.current,
      stepCount: moves.current,
      retryExisting: retryRunRef.current,
    });
  }, [
    n,
    name,
    adminSettings.godMode,
    adminSettings.chamberTimeFactor,
    level.estimatedSeconds,
    submitScoreMutate,
  ]);

  const handleStartGame = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    if (cleanName.toLowerCase() === "admin" || cleanName === "/admin") {
      window.location.href = "/admin";
      return;
    }
    if (isBadWord(cleanName)) {
      showBannerMessage("⚠️ Please choose an honorable Pharaoh name.");
      return;
    }
    setCheckingName(true);
    setNameError("");
    try {
      // The public leaderboard already uses this browser Supabase connection.
      // Check name availability through the same readable table so starting a run
      // does not depend on a separate server-only credential just for this query.
      const { data: existingPlayer, error: usernameCheckError } = await supabase
        .from("leaderboard")
        .select("id")
        .eq("player_name", cleanName)
        .limit(1)
        .maybeSingle();
      if (usernameCheckError) throw usernameCheckError;
      if (existingPlayer) {
        setNameError("Username already used. Choose another name or use Try Again.");
        return;
      }
    } catch (error) {
      console.error("Failed to check leaderboard username", error);
      // The public read can be blocked even though inserts are allowed; ask the same
      // public key through a direct query before refusing the player.
      const fallback = await isNameTakenWithPublicKey(cleanName).catch(() => null);
      if (fallback?.taken) {
        setNameError("Username already used. Choose another name or use Try Again.");
        return;
      }
      if (!fallback || fallback.error) {
        setNameError("Could not reach the leaderboard. Check your connection and try again.");
        return;
      }
    } finally {
      setCheckingName(false);
    }
    localStorage.setItem("pharaoh_name", cleanName);
    setExplorerProgress(loadExplorerProgress(cleanName));
    chamberElapsedSecondsRef.current = 0;
    damageTakenThisChamberRef.current = false;
    setChamberReward(null);
    setHasEnteredName(true);
    setStarted(true);
    sound.startAmbience();
    showBannerMessage(`Chamber ${toRoman(level.chamberNumber)}: ${level.chamberName}`);
  };

  const pad = (d: Dir) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      pressDir(d);
    },
    onPointerUp: releaseDir,
    onPointerLeave: releaseDir,
  });

  const fmtTotal = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  const gateRequirementsMet = hasKey && gotAnkhs === level.ankhs.length;
  const difficulty = n < 2 ? "EASY" : n < 4 ? "NORMAL" : n < 7 ? "HARD" : "EXTREME";
  const maxHeartsDisplay = Math.min(
    5,
    adminSettings.godMode ? 5 : adminSettings.initialHearts || 3,
  );

  return (
    <div
      ref={gameRootRef}
      style={{
        position: "fixed",
        inset: 0,
        background: "#0c0603",
        fontFamily: "Georgia, 'Times New Roman', serif",
        color: "#f6e3b4",
        userSelect: "none",
      }}
    >
      {/* 3D First Person Viewport */}
      <Canvas
        frameloop={paused ? "never" : "always"}
        shadows
        camera={{ position: [1, 0.68, 1], fov: 72 }}
        dpr={[1, 2]}
        gl={{
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        onCreated={({ gl }) => {
          canvasEl.current = gl.domElement;
        }}
      >
        <Scene
          key={`${n}-${seed}`}
          level={level}
          game={game}
          input={input}
          moves={moves}
          isPlayingRef={isPlayingRef}
          torchOilRef={torchOilRef}
          isFlashingRef={isFlashingRef}
          cameraShakeUntilRef={cameraShakeUntilRef}
          guidePath={guidePath}
          onCollectAnkh={handleCollectAnkh}
          onCollectKey={handleCollectKey}
          onCollectShield={handleCollectShield}
          onCollectOil={handleCollectOil}
          onCollectGuideBook={collectGuideBook}
          onLeapTrapSuccess={handleLeapTrapSuccess}
          onHitTrap={handleTrapHit}
          onHitFallingRock={handleFallingRockHit}
          onGateBlocked={handleGateBlocked}
          onHitEnemy={handleEnemyHit}
          onWin={handleWin}
        />
      </Canvas>

      {/* Red Damage Flash Screen */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: damageFlash
            ? "radial-gradient(circle, rgba(255,0,0,0) 40%, rgba(200,0,0,0.65) 100%)"
            : "transparent",
          boxShadow: damageFlash ? "inset 0 0 100px #ff1744" : "none",
          transition: "background 0.15s ease",
          zIndex: 10,
        }}
      />

      {/* Golden Shield Absorption Flash */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: shieldFlash
            ? "radial-gradient(circle, rgba(255,215,0,0) 30%, rgba(0,229,255,0.6) 100%)"
            : "transparent",
          boxShadow: shieldFlash ? "inset 0 0 120px #00e5ff" : "none",
          transition: "background 0.2s ease",
          zIndex: 10,
        }}
      />

      {/* Near Shadow Proximity Pulse Vignette */}
      {nearShadow && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            boxShadow: "inset 0 0 85px rgba(180,0,30,0.5)",
            zIndex: 8,
          }}
        />
      )}

      {/* Torch Oil Vignette when low */}
      {torchOil < 25 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background: "radial-gradient(circle, rgba(0,0,0,0) 30%, rgba(0,0,0,0.85) 90%)",
            zIndex: 9,
          }}
        />
      )}

      {/* In-Game First-Person HUD */}
      {started && !gameOver && (
        <div
          style={{
            position: "absolute",
            top: 12,
            left: 16,
            right: 16,
            display: "flex",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            zIndex: 20,
          }}
        >
          {/* Left: Hearts, Shield, Chamber & Navigation */}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div
              style={{
                ...panel,
                padding: "8px 14px",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12, letterSpacing: 1, opacity: 0.8 }}>LIVES:</span>
              <span style={{ fontSize: 18 }}>
                {adminSettings.godMode ? (
                  <span style={{ color: gold, fontWeight: "bold" }}>∞ GOD</span>
                ) : (
                  Array.from({ length: maxHeartsDisplay }).map((_, i) => (
                    <span key={i} style={{ color: i < hearts ? "#ff3344" : "#555" }}>
                      {i < hearts ? "❤️" : "🖤"}
                    </span>
                  ))
                )}
              </span>
              {hasShield && (
                <span
                  title="Sun Shield Active (Blocks 1 Hit)"
                  style={{
                    color: "#00e5ff",
                    fontSize: 15,
                    borderLeft: "1px solid rgba(242,193,78,0.3)",
                    paddingLeft: 8,
                  }}
                >
                  🛡️ SHIELD
                </span>
              )}
            </div>

            <div style={{ ...panel, padding: "8px 14px", letterSpacing: 1.5 }}>
              <span style={{ fontSize: 12, opacity: 0.7 }}>CHAMBER </span>
              <span style={{ fontSize: 17, color: gold, fontWeight: "bold" }}>
                {toRoman(level.chamberNumber)}
              </span>
              <span style={{ fontSize: 12, opacity: 0.75, marginLeft: 8 }}>
                · {level.chamberName}
              </span>
            </div>

            <div
              style={{
                ...panel,
                padding: "8px 12px",
                fontSize: 12,
                letterSpacing: 1.5,
                color: gold,
              }}
            >
              🧭 {COMPASS_LABEL[compassIdx]}
            </div>
            <div
              style={{ ...panel, padding: "8px 12px", fontSize: 11, color: "#ffb74d" }}
              title={`${level.traps.length} floor traps · ${level.fallingTraps.length} falling stones`}
            >
              ⚠ {difficulty} · {level.traps.length + level.fallingTraps.length} TRAPS
            </div>

            {!isFullscreen && (
              <button
                style={{ ...btn, fontSize: 12, padding: "7px 11px" }}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setShowTournament(true);
                }}
              >
                🏆 Ranks
              </button>
            )}
            {!isFullscreen && (
              <a
                href="/leaderboard"
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...btn, fontSize: 12, padding: "7px 11px", textDecoration: "none" }}
                title="Open Live Full-Screen Leaderboard Dashboard"
              >
                📺 Live Board
              </a>
            )}
            {!wonChamber && !showTournament && (
              <button
                style={{ ...btn, fontSize: 12, padding: "7px 10px" }}
                onClick={(e) => {
                  e.currentTarget.blur();
                  togglePause();
                }}
                title={paused ? "Resume game" : "Pause game"}
              >
                {paused ? "▶ Resume" : "⏸ Pause"}
              </button>
            )}
            <button
              style={{ ...btn, fontSize: 12, padding: "7px 10px" }}
              onClick={(e) => {
                e.currentTarget.blur();
                toggleFullscreen();
              }}
              title="Toggle Fullscreen"
            >
              {isFullscreen ? "🗗" : "⛶"}
            </button>
          </div>

          {/* Right: Heart Timer, Torch Oil, Key & Ankhs */}
          <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ ...panel, padding: "7px 10px", minWidth: 108 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 12,
                  opacity: 0.8,
                }}
              >
                <span>HEART TIMER</span>
                <span
                  style={{ color: chamberTimeLeft < 15 ? "#ff5252" : gold, fontWeight: "bold" }}
                >
                  {(adminSettings.chamberTimeFactor || 1) >= 500 ? "∞" : `${chamberTimeLeft}s`}
                </span>
              </div>
              <div
                style={{
                  width: "100%",
                  height: 5,
                  background: "#332014",
                  marginTop: 4,
                  borderRadius: 3,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, (chamberTimeLeft / Math.max(1, level.estimatedSeconds)) * 100)}%`,
                    background: chamberTimeLeft < 15 ? "#ff3344" : gold,
                    transition: "width 0.3s linear",
                  }}
                />
              </div>
            </div>

            <div
              style={{
                ...panel,
                padding: "7px 10px",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 18 }}>🔥</span>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: "bold",
                  color: torchOil < 25 ? "#ff5252" : gold,
                }}
              >
                {adminSettings.infiniteTorch ? "∞" : `${Math.round(torchOil)}%`}
              </div>
            </div>

            <div
              title={
                gateRequirementsMet
                  ? "Scarab Key and all Ankhs collected. Stone Gate open."
                  : "Collect the Scarab Key and every Ankh to open the Stone Gate."
              }
              style={{
                ...panel,
                padding: "7px 9px",
                minWidth: 138,
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 900,
                  letterSpacing: 0.4,
                  color: gateRequirementsMet ? "#81c784" : "#ffb74d",
                }}
              >
                🏛 GATE · {gateRequirementsMet ? "OPEN" : "LOCKED"}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <span style={{ color: "#f6e3b4" }}>🗝 KEY</span>
                  <strong style={{ color: hasKey ? "#81c784" : "#ff8a80" }}>
                    {hasKey ? "FOUND ✓" : "MISSING"}
                  </strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <span style={{ color: "#f6e3b4" }}>☥ ANKHS</span>
                  <strong
                    style={{ color: gotAnkhs === level.ankhs.length ? "#81c784" : "#ffd180" }}
                  >
                    {gotAnkhs} / {level.ankhs.length}
                  </strong>
                </div>
              </div>
              {level.enemies.length > 1 && (
                <span
                  style={{ fontSize: 12, color: "#ff8a80" }}
                  title="Active Anubis Shadows in this Chamber"
                >
                  💀×{level.enemies.length}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Center Banner Notifications */}
      {banner && (
        <div
          style={{
            position: "absolute",
            top: 88,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 30,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              ...panel,
              padding: "10px 24px",
              color: gold,
              fontSize: 15,
              letterSpacing: 1.5,
              textAlign: "center",
              border: `2px solid ${gold}`,
              background: "rgba(35,18,8,0.95)",
            }}
          >
            {banner}
          </div>
        </div>
      )}

      {/* Action Defense Buttons (Jump & Torch Flare) */}
      {started && !gameOver && !wonChamber && (
        <div
          style={{
            position: "absolute",
            right: 200,
            bottom: 24,
            display: "flex",
            gap: 10,
            zIndex: 25,
          }}
        >
          <button
            style={{
              ...btn,
              padding: "12px 18px",
              background: "rgba(45,24,10,0.9)",
              fontSize: 15,
              borderRadius: 8,
              border: `2px solid ${gold}`,
            }}
            onClick={(e) => {
              e.currentTarget.blur();
              triggerJump();
            }}
            title="Press Spacebar to Leap over spike traps!"
          >
            🦘 JUMP [Space]
          </button>

          <button
            style={{
              ...btn,
              padding: "12px 18px",
              background: flashCooldown > 0 ? "rgba(30,30,30,0.8)" : "rgba(80,45,10,0.95)",
              color: flashCooldown > 0 ? "#888" : "#fff",
              fontSize: 15,
              borderRadius: 8,
              border: `2px solid ${flashCooldown > 0 ? "#666" : "#ffb300"}`,
            }}
            onClick={(e) => {
              e.currentTarget.blur();
              triggerTorchFlash();
            }}
            disabled={flashCooldown > 0}
            title="Press F to blind and stun Anubis Shadows!"
          >
            🔦 FLARE {flashCooldown > 0 ? `(${flashCooldown}s)` : "[F]"}
          </button>
        </div>
      )}

      {/* Spirit Guide Hint & Controls Guide */}
      {started && !gameOver && !wonChamber && (
        <div
          style={{
            position: "absolute",
            left: 16,
            bottom: 20,
            maxWidth: 360,
            display: "grid",
            gap: 8,
            zIndex: 20,
          }}
        >
          <button
            style={{ ...btn, padding: "8px 14px", justifySelf: "start" }}
            onClick={(e) => {
              e.currentTarget.blur();
              askGuide();
            }}
            disabled={hint?.loading || guideUses <= 0}
          >
            𓂀 {hint?.loading ? "The spirits are peering through the mist…" : "Ask the Spirit Guide"}{" "}
            ({guideUses})
          </button>
          {hint && !hint.loading && (
            <div
              style={{
                ...panel,
                padding: 12,
                fontSize: 14,
                lineHeight: 1.5,
                whiteSpace: "pre-wrap",
              }}
            >
              {hint.text}
              <div>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setHint(null);
                    setGuidePath([]);
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: gold,
                    cursor: "pointer",
                    padding: 0,
                    marginTop: 6,
                    fontSize: 12,
                  }}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          <div style={{ fontSize: 12, opacity: 0.75, letterSpacing: 0.5 }}>
            W/S step · A/D turn · <strong>Space</strong> Jump · <strong>F</strong> Flare Anubis
          </div>
        </div>
      )}

      {/* Mobile Touch On-Screen D-Pad */}
      {started && !gameOver && !wonChamber && (
        <div
          style={{
            position: "absolute",
            right: 20,
            bottom: 24,
            display: "grid",
            gridTemplateColumns: "repeat(3, 54px)",
            gap: 6,
            touchAction: "none",
            zIndex: 20,
          }}
        >
          {(
            [
              ["", null],
              ["▲", [0, -1]],
              ["", null],
              ["◀", [-1, 0]],
              ["▼", [0, 1]],
              ["▶", [1, 0]],
            ] as [string, Dir | null][]
          ).map(([l, d], i) =>
            d ? (
              <button
                key={i}
                aria-label={l}
                {...pad(d)}
                style={{ ...btn, height: 54, fontSize: 22, borderRadius: 8, padding: 0 }}
              >
                {l}
              </button>
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      )}

      {/* START SCREEN */}
      {!started && !hasEnteredName && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 50,
            display: "grid",
            placeItems: "center",
            background: "rgba(12,6,3,0.92)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            style={{
              textAlign: "center",
              width: "min(510px, 92vw)",
              padding: "34px 28px",
              border: `2px solid ${gold}`,
              background: "rgba(35,18,8,0.97)",
              boxShadow: "0 8px 32px rgba(0,0,0,0.8)",
            }}
          >
            <div style={{ fontSize: 44, color: gold }}>𓂀</div>
            <h1 style={{ fontSize: 32, color: gold, letterSpacing: 4, margin: "8px 0" }}>
              TOMB OF ANUBIS
            </h1>
            <p style={{ fontSize: 14, opacity: 0.88, lineHeight: 1.6, margin: "12px 0" }}>
              First-Person 3D Egyptian Tomb Survival. Conquer endless Chambers, outwit multiple{" "}
              <strong>Anubis Shadows</strong>, and claim the Hall of Pharaohs.
              <br />• <strong>Spacebar</strong>: Jump over floor spike traps
              <br />• <strong>F Key</strong>: Blast a <strong>Torch Flare</strong> to blind &amp;
              repel Shadows
              <br />• <strong>Sun Shield of Ra (🛡️)</strong>: Blocks 1 lethal strike
            </p>

            <form onSubmit={handleStartGame} style={{ display: "grid", gap: 12, marginTop: 18 }}>
              <div style={{ textAlign: "left" }}>
                <label
                  style={{
                    fontSize: 12,
                    color: gold,
                    letterSpacing: 1.5,
                    display: "block",
                    marginBottom: 6,
                  }}
                >
                  ENTER EXPLORER / PHARAOH NAME:
                </label>
                <input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError("");
                  }}
                  maxLength={24}
                  required
                  placeholder="e.g. Ramses the Bold"
                  style={{
                    ...panel,
                    width: "100%",
                    boxSizing: "border-box",
                    color: "#f6e3b4",
                    padding: "12px 14px",
                    fontFamily: "inherit",
                    fontSize: 16,
                  }}
                />
                {nameError && (
                  <p role="alert" style={{ color: "#ff8a80", fontSize: 13, margin: "8px 0 0" }}>
                    {nameError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={!name.trim() || checkingName}
                style={{
                  ...btn,
                  padding: "14px 28px",
                  background: gold,
                  color: "#2a1606",
                  fontSize: 17,
                  letterSpacing: 2,
                  marginTop: 6,
                }}
              >
                {checkingName ? "CHECKING USERNAME…" : "ENTER THE TOMB"}
              </button>
            </form>

            <div
              style={{
                marginTop: 18,
                display: "flex",
                justifyContent: "center",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <button
                onClick={() => setShowTournament(true)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#f6e3b4",
                  textDecoration: "underline",
                  cursor: "pointer",
                  fontSize: 14,
                }}
              >
                🏆 Quick Leaderboard
              </button>
              <a
                href="/leaderboard"
                style={{ color: "#80cbc4", textDecoration: "underline", fontSize: 14 }}
              >
                📺 Full-Screen Live Dashboard
              </a>
            </div>
          </div>
        </div>
      )}

      {!started && !hasEnteredName && startGuide !== "closed" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="start-guide-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            display: "grid",
            placeItems: "center",
            padding: 16,
            background: "rgba(8,4,2,0.94)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            style={{
              width: "min(500px, 94vw)",
              maxHeight: "88vh",
              overflowY: "auto",
              boxSizing: "border-box",
              padding: "28px 24px",
              textAlign: "center",
              border: `2px solid ${gold}`,
              background: "rgba(35,18,8,0.98)",
              boxShadow: "0 8px 32px rgba(0,0,0,0.8)",
            }}
          >
            <div style={{ fontSize: 38, color: gold }}>𓂀</div>
            <h2
              id="start-guide-title"
              style={{ color: gold, letterSpacing: 2, margin: "8px 0 12px" }}
            >
              {startGuide === "ask" ? guideText.promptTitle : guideText.guideTitle}
            </h2>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                color: "#f6e3b4",
                fontSize: 13,
                marginBottom: 12,
              }}
            >
              {guideText.language}
              <select
                value={startGuideLanguage}
                onChange={(event) =>
                  setStartGuideLanguage(event.target.value as keyof typeof START_GUIDE_TEXT)
                }
                style={{ ...panel, color: "#f6e3b4", padding: "6px 10px", fontFamily: "inherit" }}
              >
                <option value="en">English</option>
                <option value="si">සිංහල</option>
                <option value="ta">தமிழ்</option>
              </select>
            </label>
            {startGuide === "ask" ? (
              <>
                <p style={{ lineHeight: 1.6, opacity: 0.9 }}>{guideText.prompt}</p>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    gap: 10,
                    flexWrap: "wrap",
                    marginTop: 20,
                  }}
                >
                  <button
                    onClick={() => setStartGuide("guide")}
                    style={{ ...btn, background: gold, color: "#2a1606" }}
                  >
                    {guideText.show}
                  </button>
                  <button onClick={() => setStartGuide("closed")} style={btn}>
                    {guideText.skip}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ textAlign: "left", lineHeight: 1.8, color: "#f6e3b4", fontSize: 14 }}>
                  <div>
                    • <strong>W / S</strong> or <strong>↑ / ↓</strong>: {guideText.move}
                  </div>
                  <div>
                    • <strong>A / D</strong> or <strong>← / →</strong>: {guideText.turn}
                  </div>
                  <div>
                    • <strong>Space</strong>: {guideText.jump}
                  </div>
                  <div>
                    • <strong>F</strong>: {guideText.flare}
                  </div>
                  <div>• {guideText.gate}</div>
                  <div>• {guideText.items}</div>
                  <div>• {guideText.heartbeat}</div>
                </div>
                <button
                  onClick={() => setStartGuide("closed")}
                  style={{ ...btn, background: gold, color: "#2a1606", marginTop: 20 }}
                >
                  {guideText.continue}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* LEVEL CONQUERED */}
      {wonChamber && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            display: "grid",
            placeItems: "center",
            background: "rgba(10,5,2,0.85)",
            backdropFilter: "blur(4px)",
          }}
        >
          <div
            style={{
              textAlign: "center",
              width: "min(450px, 92vw)",
              padding: "32px 24px",
              border: `2px solid ${gold}`,
              background: "rgba(35,18,8,0.96)",
            }}
          >
            <div style={{ fontSize: 36, color: gold }}>𓋹</div>
            <h2 style={{ fontSize: 27, color: gold, letterSpacing: 3, margin: "8px 0" }}>
              CHAMBER {toRoman(level.chamberNumber)} ESCAPED!
            </h2>
            <p style={{ opacity: 0.85, lineHeight: 1.5 }}>
              {level.chamberName} conquered! Total time: {fmtTotal} · {moves.current} steps.
            </p>
            {chamberReward && (
              <div
                style={{
                  padding: 14,
                  margin: "16px 0 4px",
                  border: "1px solid rgba(242,193,78,0.45)",
                  background: "rgba(12,6,3,0.7)",
                  textAlign: "left",
                }}
              >
                <div style={{ color: gold, fontWeight: "bold" }}>
                  🏺 CHAMBER REWARD ·{" "}
                  {chamberReward.shards > 0
                    ? `+${chamberReward.shards} RELIC SHARDS`
                    : "ALREADY CLAIMED"}
                </div>
                <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>
                  Total: {chamberReward.totalShards} shards
                </div>
                {chamberReward.unlocked.length > 0 && (
                  <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
                    {chamberReward.unlocked.map((id) => {
                      const achievement = ACHIEVEMENTS.find((item) => item.id === id)!;
                      return (
                        <div key={id} style={{ color: "#81c784", fontSize: 13 }}>
                          {achievement.icon} BADGE UNLOCKED: {achievement.title} (+
                          {achievement.reward} shards)
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              onClick={advanceToNextChamber}
              style={{
                marginTop: 16,
                padding: "14px 32px",
                background: gold,
                color: "#2a1606",
                border: "none",
                fontSize: 17,
                letterSpacing: 2,
                cursor: "pointer",
                fontFamily: "inherit",
                fontWeight: "bold",
              }}
            >
              DESCEND TO CHAMBER {toRoman(level.chamberNumber + 1)} ➔
            </button>
          </div>
        </div>
      )}

      {started && paused && !gameOver && !wonChamber && !showTournament && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-menu-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 65,
            display: "grid",
            placeItems: "center",
            padding: 16,
            background: "rgba(8,4,2,0.78)",
            backdropFilter: "blur(4px)",
          }}
        >
          <div
            style={{
              width: "min(420px, 92vw)",
              padding: "28px 24px",
              textAlign: "center",
              border: `2px solid ${gold}`,
              background: "rgba(35,18,8,0.98)",
              boxShadow: "0 8px 32px rgba(0,0,0,0.8)",
            }}
          >
            <div style={{ fontSize: 34, color: gold }}>⏸</div>
            <h2 id="pause-menu-title" style={{ color: gold, letterSpacing: 3, margin: "8px 0" }}>
              GAME PAUSED
            </h2>
            <p style={{ margin: "0 0 22px", opacity: 0.8, fontSize: 13 }}>
              The chamber timer and Anubis Shadows are stopped.
            </p>

            <div style={{ display: "grid", gap: 10, marginBottom: 18 }}>
              <label
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  alignItems: "center",
                  gap: "8px 14px",
                  textAlign: "left",
                  padding: 12,
                  border: "1px solid rgba(242,193,78,0.35)",
                  background: "rgba(12,6,3,0.7)",
                }}
              >
                <span style={{ fontSize: 12, fontWeight: "bold", color: "#f6e3b4" }}>
                  💓 HEARTBEAT, GHOST & GAME SFX
                </span>
                <strong style={{ color: gold }}>{Math.round(effectsVolume * 100)}%</strong>
                <input
                  aria-label="Game sound effects volume"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={effectsVolume}
                  onChange={(event) => changeEffectsVolume(Number(event.target.value))}
                  style={{
                    gridColumn: "1 / -1",
                    width: "100%",
                    accentColor: gold,
                    cursor: "pointer",
                  }}
                />
              </label>
              <label
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  alignItems: "center",
                  gap: "8px 14px",
                  textAlign: "left",
                  padding: 12,
                  border: "1px solid rgba(242,193,78,0.35)",
                  background: "rgba(12,6,3,0.7)",
                }}
              >
                <span style={{ fontSize: 12, fontWeight: "bold", color: "#f6e3b4" }}>
                  🏺 TOMB AMBIENCE
                </span>
                <strong style={{ color: gold }}>{Math.round(ambienceVolume * 100)}%</strong>
                <input
                  aria-label="Tomb ambience volume"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={ambienceVolume}
                  onChange={(event) => changeAmbienceVolume(Number(event.target.value))}
                  style={{
                    gridColumn: "1 / -1",
                    width: "100%",
                    accentColor: gold,
                    cursor: "pointer",
                  }}
                />
              </label>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <button onClick={toggleMute} style={btn} aria-pressed={muted}>
                {muted ? "🔇 UNMUTE SOUND" : "🔊 MUTE SOUND"}
              </button>
              <button onClick={() => setShowAchievements((shown) => !shown)} style={btn}>
                {showAchievements ? "🏅 HIDE ACHIEVEMENTS" : "🏅 MY ACHIEVEMENTS"}
              </button>
              {showAchievements && (
                <div
                  style={{
                    maxHeight: 220,
                    overflowY: "auto",
                    padding: 12,
                    border: "1px solid rgba(242,193,78,0.35)",
                    background: "rgba(12,6,3,0.7)",
                    textAlign: "left",
                  }}
                >
                  <div style={{ color: gold, fontWeight: "bold", marginBottom: 8 }}>
                    RELIC SHARDS: {explorerProgress.relicShards} · BADGES:{" "}
                    {explorerProgress.achievements.length}/{ACHIEVEMENTS.length}
                  </div>
                  {ACHIEVEMENTS.map((achievement) => {
                    const unlocked = explorerProgress.achievements.includes(achievement.id);
                    return (
                      <div
                        key={achievement.id}
                        style={{
                          padding: "7px 0",
                          borderTop: "1px solid rgba(242,193,78,0.16)",
                          color: unlocked ? "#81c784" : "#a99778",
                          fontSize: 12,
                        }}
                      >
                        <strong>
                          {unlocked ? achievement.icon : "🔒"} {achievement.title}
                        </strong>
                        <div>{achievement.description}</div>
                        <div>Reward: {achievement.reward} shards</div>
                      </div>
                    );
                  })}
                </div>
              )}
              <button
                onClick={togglePause}
                style={{ ...btn, background: gold, color: "#2a1606", padding: "13px 20px" }}
              >
                ▶ RESUME EXPEDITION
              </button>
              <button
                onClick={() => {
                  sound.setPaused(false);
                  setPaused(false);
                  triggerExitGameOver();
                }}
                style={{ ...btn, borderColor: "#ff5252", color: "#ff8a80" }}
              >
                🚪 EXIT EXPEDITION
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER SCREEN */}
      {gameOver && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 70,
            display: "grid",
            placeItems: "center",
            background: "rgba(20,5,2,0.95)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            style={{
              textAlign: "center",
              width: "min(460px, 92vw)",
              padding: "36px 28px",
              border: "2px solid #ff3344",
              background: "rgba(30,10,6,0.98)",
            }}
          >
            <div style={{ fontSize: 44, color: "#ff3344" }}>💀</div>
            <h2 style={{ fontSize: 30, color: "#ff3344", letterSpacing: 4, margin: "8px 0" }}>
              {abandoned ? "EXPEDITION ABANDONED" : "EXPEDITION FAILED"}
            </h2>
            <p style={{ opacity: 0.9, lineHeight: 1.6, fontSize: 15 }}>
              {abandoned
                ? `You exited the tomb during ${level.chamberName}.`
                : `All hearts were lost to the pharaoh's curse in ${level.chamberName}.`}
              <br />
              <strong>Chambers Cleared:</strong> {n}
              <br />
              <strong>Total Time:</strong> {fmtTotal} · <strong>Steps:</strong> {totalSteps}
            </p>

            {submitScore.isSuccess && (
              <p style={{ color: gold, fontSize: 14 }}>
                {submitScore.data?.improved
                  ? "Your best tournament record has been saved in the Hall of Pharaohs."
                  : "Your previous best tournament record remains in the Hall of Pharaohs."}
              </p>
            )}
            {submitScore.isSuccess && submitScore.data?.viaPublicKey && (
              <p style={{ color: "#ffb74d", fontSize: 12 }}>
                Saved with the public key — the server&apos;s Supabase secret key is not valid, so
                score submission is running in fallback mode.
              </p>
            )}
            {submitScore.isError && (
              <p role="alert" style={{ color: "#ff8a80", fontSize: 14 }}>
                {submitScore.error instanceof Error
                  ? submitScore.error.message
                  : "The expedition score could not be saved."}
              </p>
            )}

            {gameOverCountdown !== null && (
              <p style={{ color: "#80cbc4", fontSize: 13 }}>
                Opening the Hall of Pharaohs in {gameOverCountdown} seconds…
              </p>
            )}

            <div style={{ display: "grid", gap: 12, marginTop: 20 }}>
              {allowTryAgain && (
                <button
                  onClick={restartFromChamberOne}
                  style={{
                    ...btn,
                    padding: "14px 28px",
                    background: gold,
                    color: "#2a1606",
                    fontSize: 17,
                  }}
                >
                  TRY AGAIN (FROM CHAMBER I)
                </button>
              )}

              <button
                onClick={() => setShowTournament(true)}
                style={{ ...btn, background: "transparent", color: gold }}
              >
                🏆 View Tournament Leaderboard
              </button>

              <a
                href="/leaderboard"
                style={{
                  ...btn,
                  background: "rgba(242,193,78,0.12)",
                  color: "#80cbc4",
                  textDecoration: "none",
                  display: "block",
                }}
              >
                📺 Open Full-Screen Live Leaderboard
              </a>
            </div>
          </div>
        </div>
      )}

      {/* TOURNAMENT LEADERBOARD MODAL */}
      {showTournament && (
        <TournamentBoardView
          playerName={name}
          onClose={() => setShowTournament(false)}
          onNewPlayer={startNewPlayer}
        />
      )}
    </div>
  );
}
