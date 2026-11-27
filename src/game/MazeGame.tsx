import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import { canMove, makeLevel, findPath, stepEnemy, type Level, type Trap } from "./maze";
import { supabase } from "@/integrations/supabase/client";
import { getRouteHint } from "@/lib/route-hint.functions";
import { sound } from "./audio";
import { getGameSettings } from "./settings";

const MOVE_SPEED = 12;
const TURN_SPEED = 10;
const WALL_H = 1.4;
const FACING: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W
const FACING_NAME = ["north", "east", "south", "west"];

function sandTexture(hiero: boolean) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = hiero ? "#c99a5b" : "#d8b47a";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${90 + Math.random() * 60},${60 + Math.random() * 40},30,${Math.random() * 0.18})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  g.strokeStyle = "rgba(80,50,20,0.5)";
  g.lineWidth = 2;
  if (hiero) {
    g.strokeRect(4, 4, 120, 120);
    g.fillStyle = "rgba(70,40,15,0.55)";
    g.font = "26px serif";
    const glyphs = ["𓂀", "𓋹", "𓆣", "𓃭", "𓅓", "𓊖", "𓇳", "𓁹"];
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 3; k++) {
        g.fillText(glyphs[Math.floor(Math.random() * glyphs.length)]!, 14 + k * 36, 38 + r * 36);
      }
    }
  } else {
    g.strokeRect(0, 0, 64, 64);
    g.strokeRect(64, 64, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

type Dir = [number, number];

interface GameState {
  x: number;
  y: number;
  facing: number;
  collected: Set<number>;
  hasKey: boolean;
  hasShield: boolean;
  collectedOil: Set<number>;
  enemyX: number;
  enemyY: number;
}

interface Input {
  move: Dir | null;
  turns: number;
  jump: boolean;
  flash: boolean;
}

function Scene({
  level,
  game,
  input,
  torchOil,
  hasKey,
  hasShield,
  gateOpen,
  isFlashing,
  enemyStunnedUntil,
  onCollectAnkh,
  onCollectKey,
  onCollectOil,
  onCollectShield,
  onHitTrap,
  onHitEnemy,
  onWin,
  onLeapTrapSuccess,
  moves,
}: {
  level: Level;
  game: React.MutableRefObject<GameState>;
  input: React.MutableRefObject<Input>;
  torchOil: number;
  hasKey: boolean;
  hasShield: boolean;
  gateOpen: boolean;
  isFlashing: boolean;
  enemyStunnedUntil: number;
  onCollectAnkh: (total: number) => void;
  onCollectKey: () => void;
  onCollectOil: (i: number) => void;
  onCollectShield: () => void;
  onHitTrap: (trap: Trap) => void;
  onHitEnemy: () => void;
  onWin: () => void;
  onLeapTrapSuccess: () => void;
  moves: React.MutableRefObject<number>;
}) {
  const wallTex = useMemo(() => sandTexture(true), []);
  const floorTex = useMemo(() => {
    const t = sandTexture(false);
    t.repeat.set(level.size / 2, level.size / 2);
    return t;
  }, [level.size]);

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
  const stoneGateMesh = useRef<THREE.Mesh>(null);
  const keyMesh = useRef<THREE.Group>(null);
  const shieldMesh = useRef<THREE.Group>(null);
  const enemyMesh = useRef<THREE.Group>(null);
  const ankhRefs = useRef<(THREE.Group | null)[]>([]);
  const oilRefs = useRef<(THREE.Group | null)[]>([]);
  const door = useRef<THREE.Mesh>(null);
  const won = useRef(false);
  const heading = useRef(game.current.facing * (Math.PI / 2));
  const { camera, gl } = useThree();

  const enemyRenderPos = useRef(new THREE.Vector3(level.enemyStart[0], 0.6, level.enemyStart[1]));
  const trapCooldown = useRef(0);
  const enemyCooldown = useRef(0);

  // Jump physics
  const isJumping = useRef(false);
  const jumpTime = useRef(0);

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

    // Handle Jump Trigger
    if (input.current.jump && !isJumping.current) {
      input.current.jump = false;
      isJumping.current = true;
      jumpTime.current = state.clock.elapsedTime;
      sound.jump();
    }

    let jumpHeight = 0;
    if (isJumping.current) {
      const elapsedJump = state.clock.elapsedTime - jumpTime.current;
      const jumpDuration = 0.5;
      if (elapsedJump < jumpDuration) {
        jumpHeight = Math.sin((elapsedJump / jumpDuration) * Math.PI) * 0.45;
      } else {
        isJumping.current = false;
      }
    }

    const near = Math.abs(p.position.x - g.x) + Math.abs(p.position.z - g.y) < 0.15;
    const turnDone = Math.abs(heading.current - g.facing * (Math.PI / 2)) < 0.12;

    // Turning in First-Person
    if (input.current.turns !== 0 && near && turnDone) {
      g.facing += Math.sign(input.current.turns);
      input.current.turns -= Math.sign(input.current.turns);
    }

    // Moving forward/backward relative to facing
    const m = input.current.move;
    if (m && near && turnDone && !won.current) {
      const f = FACING[((g.facing % 4) + 4) % 4]!;
      const d: Dir = m[1] < 0 ? f : [-f[0], -f[1]];
      const nx = g.x + d[0];
      const ny = g.y + d[1];

      if (canMove(level, nx, ny, gateOpen)) {
        g.x = nx;
        g.y = ny;
        moves.current++;
        sound.footstep();

        // Check floor traps
        if (state.clock.elapsedTime > trapCooldown.current) {
          const hit = level.traps.find((t) => t.x === nx && t.y === ny);
          if (hit) {
            // DEFENSE: If player is currently jumping over the spikes, no damage!
            if (isJumping.current && jumpHeight > 0.12) {
              trapCooldown.current = state.clock.elapsedTime + 0.8;
              onLeapTrapSuccess();
            } else {
              trapCooldown.current = state.clock.elapsedTime + 1.2;
              onHitTrap(hit);
            }
          }
        }
      }
    }

    // Smooth movement interpolation
    const k = 1 - Math.exp(-MOVE_SPEED * dt);
    p.position.x += (g.x - p.position.x) * k;
    p.position.z += (g.y - p.position.z) * k;
    p.position.y = 0.35 + jumpHeight + Math.sin(state.clock.elapsedTime * 4) * 0.03;
    heading.current += (g.facing * (Math.PI / 2) - heading.current) * (1 - Math.exp(-TURN_SPEED * dt));

    // STRICT FIRST PERSON CAMERA WITH JUMP HEIGHT
    const fx = Math.sin(heading.current);
    const fz = -Math.cos(heading.current);
    camera.position.set(p.position.x, 0.65 + jumpHeight, p.position.z);
    camera.lookAt(p.position.x + fx, 0.65 + jumpHeight, p.position.z + fz);

    // Dynamic torch decay, flicker & blinding flash wave
    const oilFrac = Math.max(0.08, torchOil / 100);
    const flicker = 1 + Math.sin(state.clock.elapsedTime * 15) * 0.06;
    if (torch.current) {
      torch.current.position.set(p.position.x, 0.7 + jumpHeight, p.position.z);
      if (isFlashing) {
        torch.current.intensity = 55;
        torch.current.distance = 16;
        torch.current.color.set("#fff0aa");
      } else {
        torch.current.intensity = 18 * oilFrac * flicker;
        torch.current.distance = Math.max(3.5, 9 * oilFrac);
        torch.current.color.set("#ff8e36");
      }
    }

    // Stone Gate sliding down when unlocked
    if (stoneGateMesh.current) {
      const targetY = gateOpen ? -WALL_H : WALL_H / 2;
      stoneGateMesh.current.position.y = THREE.MathUtils.lerp(
        stoneGateMesh.current.position.y,
        targetY,
        dt * 3,
      );
    }

    // Scarab Key collection & rotation
    if (keyMesh.current) {
      if (!hasKey && g.x === level.scarabKey[0] && g.y === level.scarabKey[1]) {
        g.hasKey = true;
        sound.key();
        sound.gateOpen();
        onCollectKey();
      }
      keyMesh.current.visible = !g.hasKey;
      keyMesh.current.rotation.y = state.clock.elapsedTime * 2.5;
      keyMesh.current.position.y = 0.5 + Math.sin(state.clock.elapsedTime * 3) * 0.08;
    }

    // Shield Amulet of Ra collection
    if (shieldMesh.current) {
      if (!hasShield && g.x === level.shieldAmulet[0] && g.y === level.shieldAmulet[1]) {
        g.hasShield = true;
        sound.shieldPickup();
        onCollectShield();
      }
      shieldMesh.current.visible = !g.hasShield;
      shieldMesh.current.rotation.y = state.clock.elapsedTime * 3;
      shieldMesh.current.position.y = 0.45 + Math.sin(state.clock.elapsedTime * 2.5) * 0.06;
    }

    // Oil Jars collection
    level.oilJars.forEach(([ox, oy], i) => {
      const jar = oilRefs.current[i];
      if (!jar) return;
      if (!g.collectedOil.has(i) && g.x === ox && g.y === oy) {
        g.collectedOil.add(i);
        sound.oilPickup();
        onCollectOil(i);
      }
      jar.visible = !g.collectedOil.has(i);
      jar.rotation.y = state.clock.elapsedTime * 2;
    });

    // Ankhs collection
    level.ankhs.forEach(([ax, ay], i) => {
      const a = ankhRefs.current[i];
      if (!a) return;
      if (!g.collected.has(i) && ax === g.x && ay === g.y) {
        g.collected.add(i);
        sound.ankh();
        onCollectAnkh(g.collected.size);
      }
      const gone = g.collected.has(i);
      a.scale.setScalar(THREE.MathUtils.lerp(a.scale.x, gone ? 0 : 1, k));
      a.rotation.y = state.clock.elapsedTime * 1.5;
      a.position.y = 0.55 + Math.sin(state.clock.elapsedTime * 2 + i) * 0.08;
    });

    // Anubis Shadow / Enemy smooth movement & proximity collision
    if (enemyMesh.current) {
      const isStunned = state.clock.elapsedTime < enemyStunnedUntil;
      enemyRenderPos.current.x += (g.enemyX - enemyRenderPos.current.x) * (dt * (isStunned ? 1 : 4));
      enemyRenderPos.current.z += (g.enemyY - enemyRenderPos.current.z) * (dt * (isStunned ? 1 : 4));
      enemyMesh.current.position.set(
        enemyRenderPos.current.x,
        0.5 + Math.sin(state.clock.elapsedTime * (isStunned ? 1 : 3)) * 0.05,
        enemyRenderPos.current.z,
      );

      const distToPlayer = Math.hypot(p.position.x - enemyRenderPos.current.x, p.position.z - enemyRenderPos.current.z);
      // Guard lookAt against zero-distance division by zero (which causes matrix NaN and freezes WebGL)
      if (distToPlayer > 0.15) {
        enemyMesh.current.lookAt(p.position.x, 0.5, p.position.z);
      }

      if (
        distToPlayer < 0.65 &&
        state.clock.elapsedTime > enemyCooldown.current &&
        !won.current &&
        !isStunned
      ) {
        enemyCooldown.current = state.clock.elapsedTime + 2.5;
        onHitEnemy();
      }
    }

    // Exit portal activation
    const open = g.collected.size === level.ankhs.length && gateOpen;
    if (door.current) {
      const mat = door.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = open ? 1.5 + Math.sin(state.clock.elapsedTime * 4) * 0.5 : 0.05;
    }
    if (open && !won.current && g.x === level.exit[0] && g.y === level.exit[1]) {
      won.current = true;
      sound.chamberCleared();
      onWin();
    }
  });

  const c = (level.size - 1) / 2;
  const gold = { color: "#ffc93c", metalness: 1, roughness: 0.2, emissive: "#a06000", emissiveIntensity: 0.7 };
  const oilFrac = Math.max(0.08, torchOil / 100);

  return (
    <>
      <color attach="background" args={["#0c0603"]} />
      <fog attach="fog" args={["#0c0603", Math.max(1, 2.5 * oilFrac), Math.max(3, isFlashing ? 15 : 9 * oilFrac)]} />
      <ambientLight intensity={Math.max(0.05, (isFlashing ? 0.8 : 0.18) * oilFrac)} color="#ffcf90" />
      <pointLight ref={torch} intensity={18} distance={8} color="#ff8e36" />
      <Environment resolution={32}>
        <Lightformer intensity={0.8 * oilFrac} color="#ffcf8a" position={[0, 4, 0]} scale={[10, 10, 1]} rotation-x={Math.PI / 2} />
      </Environment>

      {/* Floor */}
      <mesh rotation-x={-Math.PI / 2} position={[c, 0, c]}>
        <planeGeometry args={[level.size, level.size]} />
        <meshStandardMaterial map={floorTex} roughness={0.95} />
      </mesh>

      {/* Maze Walls */}
      <instancedMesh key={walls.length} ref={inst} args={[undefined, undefined, walls.length]}>
        <boxGeometry args={[1, WALL_H, 1]} />
        <meshStandardMaterial map={wallTex} roughness={0.85} />
      </instancedMesh>

      {/* Stone Gate */}
      <mesh
        ref={stoneGateMesh}
        position={[level.stoneGate[0], WALL_H / 2, level.stoneGate[1]]}
      >
        <boxGeometry args={[0.96, WALL_H, 0.96]} />
        <meshStandardMaterial color="#4a3728" roughness={0.6} metalness={0.4} />
      </mesh>

      {/* Scarab Key */}
      <group
        ref={keyMesh}
        position={[level.scarabKey[0], 0.5, level.scarabKey[1]]}
      >
        <mesh>
          <sphereGeometry args={[0.16, 16, 12]} />
          <meshStandardMaterial color="#00bcd4" metalness={0.8} roughness={0.2} emissive="#00838f" emissiveIntensity={0.8} />
        </mesh>
        <mesh rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.22, 0.03, 8, 16]} />
          <meshStandardMaterial color="#ffd700" metalness={1} roughness={0.1} />
        </mesh>
      </group>

      {/* Golden Shield Amulet of Ra */}
      <group
        ref={shieldMesh}
        position={[level.shieldAmulet[0], 0.45, level.shieldAmulet[1]]}
      >
        <mesh>
          <cylinderGeometry args={[0.16, 0.16, 0.05, 16]} />
          <meshStandardMaterial color="#ffc107" metalness={1} roughness={0.2} emissive="#ff9800" emissiveIntensity={0.8} />
        </mesh>
        <mesh position={[0, 0.05, 0]}>
          <sphereGeometry args={[0.08, 12, 8]} />
          <meshStandardMaterial color="#00e5ff" emissive="#00b0ff" emissiveIntensity={1} />
        </mesh>
      </group>

      {/* Floor Traps (Spikes / Pressure Plates) */}
      {level.traps.map((t, idx) => (
        <group key={`trap-${idx}`} position={[t.x, 0.02, t.y]}>
          <mesh rotation-x={-Math.PI / 2}>
            <planeGeometry args={[0.8, 0.8]} />
            <meshStandardMaterial color="#5c2016" roughness={0.9} />
          </mesh>
          {/* Spikes */}
          {[-0.2, 0, 0.2].map((sx) =>
            [-0.2, 0, 0.2].map((sy) => (
              <mesh key={`${sx}-${sy}`} position={[sx, 0.08, sy]}>
                <coneGeometry args={[0.03, 0.16, 6]} />
                <meshStandardMaterial color="#9e9e9e" metalness={0.9} roughness={0.3} />
              </mesh>
            )),
          )}
        </group>
      ))}

      {/* Oil Jars */}
      {level.oilJars.map(([ox, oy], i) => (
        <group key={`oil-${i}`} position={[ox, 0.25, oy]} ref={(gr) => { oilRefs.current[i] = gr; }}>
          <mesh>
            <cylinderGeometry args={[0.08, 0.12, 0.35, 12]} />
            <meshStandardMaterial color="#d4a373" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.22, 0]}>
            <sphereGeometry args={[0.06, 10, 8]} />
            <meshStandardMaterial color="#ff9800" emissive="#ff5722" emissiveIntensity={1.2} />
          </mesh>
        </group>
      ))}

      {/* Anubis Shadow / Enemy */}
      <group ref={enemyMesh} position={[level.enemyStart[0], 0.6, level.enemyStart[1]]}>
        <mesh position={[0, 0, 0]}>
          <capsuleGeometry args={[0.18, 0.7, 8, 16]} />
          <meshStandardMaterial color="#0a0503" roughness={0.9} metalness={0.1} />
        </mesh>
        {/* Glowing Jackal Eyes */}
        <mesh position={[0.08, 0.28, 0.16]}>
          <sphereGeometry args={[0.03, 8, 8]} />
          <meshStandardMaterial color="#ff1744" emissive="#d50000" emissiveIntensity={2} />
        </mesh>
        <mesh position={[-0.08, 0.28, 0.16]}>
          <sphereGeometry args={[0.03, 8, 8]} />
          <meshStandardMaterial color="#ff1744" emissive="#d50000" emissiveIntensity={2} />
        </mesh>
      </group>

      {/* Sacred Ankhs */}
      {level.ankhs.map(([x, y], i) => (
        <group key={`${level.size}-${i}`} position={[x, 0.55, y]} ref={(gr) => { ankhRefs.current[i] = gr; }}>
          <mesh position={[0, 0.18, 0]}>
            <torusGeometry args={[0.1, 0.035, 8, 16]} />
            <meshStandardMaterial {...gold} />
          </mesh>
          <mesh position={[0, -0.08, 0]}>
            <boxGeometry args={[0.06, 0.32, 0.06]} />
            <meshStandardMaterial {...gold} />
          </mesh>
          <mesh position={[0, 0.04, 0]}>
            <boxGeometry args={[0.28, 0.06, 0.06]} />
            <meshStandardMaterial {...gold} />
          </mesh>
        </group>
      ))}

      {/* Exit Golden Pyramid */}
      <mesh ref={door} position={[level.exit[0], 0.4, level.exit[1]]} rotation-y={Math.PI / 4}>
        <coneGeometry args={[0.5, 0.8, 4]} />
        <meshStandardMaterial color="#d4a017" metalness={0.9} roughness={0.3} emissive="#ffb000" emissiveIntensity={0.05} />
      </mesh>

      {/* Player group holding coordinates */}
      <group ref={player} />
    </>
  );
}

function asciiMap(level: Level, g: GameState) {
  return level.grid.map((row, y) => row.map((cell, x) => {
    if (x === g.x && y === g.y) return "P";
    const ai = level.ankhs.findIndex(([ax, ay]) => ax === x && ay === y);
    if (ai >= 0 && !g.collected.has(ai)) return "A";
    if (x === level.scarabKey[0] && y === level.scarabKey[1] && !g.hasKey) return "K";
    if (x === level.stoneGate[0] && y === level.stoneGate[1]) return "G";
    if (x === level.exit[0] && y === level.exit[1]) return "X";
    return cell ? "#" : ".";
  }).join("")).join("\n");
}

const gold = "#f2c14e";
const panel: React.CSSProperties = {
  background: "rgba(25,14,6,0.85)",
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
  const slurs = ["ponnaya", "hutta", "pakaya", "kariyo", "pkay", "fucker", "bitch", "whore", "cunt", "nigger", "dick"];
  return slurs.some((bad) => normalized.includes(bad));
}

interface TournamentScore {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

function TournamentBoardView({ onClose }: { onClose: () => void }) {
  const q = useQuery({
    queryKey: ["tournament_leaderboard"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leaderboard")
        .select("id, player_name, chamber, seconds, steps, mode, created_at")
        .order("chamber", { ascending: false })
        .order("seconds", { ascending: true })
        .order("steps", { ascending: true })
        .limit(200);
      if (error) throw error;

      // Deduplicate: Keep ONLY the single best run for each unique player
      const uniquePlayers = new Map<string, TournamentScore>();
      for (const row of (data as TournamentScore[])) {
        if (!row.player_name || isBadWord(row.player_name)) continue;
        const key = row.player_name.trim().toLowerCase();
        const existing = uniquePlayers.get(key);
        if (!existing) {
          uniquePlayers.set(key, row);
        } else {
          if (
            row.chamber > existing.chamber ||
            (row.chamber === existing.chamber && row.seconds < existing.seconds) ||
            (row.chamber === existing.chamber && row.seconds === existing.seconds && row.steps < existing.steps)
          ) {
            uniquePlayers.set(key, row);
          }
        }
      }

      // Sort unique players: Highest Chamber first, then fastest time, then fewest steps
      return Array.from(uniquePlayers.values())
        .sort((a, b) => {
          if (b.chamber !== a.chamber) return b.chamber - a.chamber;
          if (a.seconds !== b.seconds) return a.seconds - b.seconds;
          return a.steps - b.steps;
        })
        .slice(0, 25);
    },
  });

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 100, display: "grid", placeItems: "center", background: "rgba(10,5,2,0.92)", backdropFilter: "blur(8px)", padding: 16 }}>
      <div style={{ ...panel, width: "min(740px, 96vw)", maxHeight: "90vh", display: "flex", flexDirection: "column", padding: "28px 24px", background: "rgba(28,16,7,0.97)" }}>
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <div style={{ fontSize: 32, color: gold }}>𓂀 𓆣 𓋹</div>
          <h2 style={{ color: gold, letterSpacing: 4, margin: "6px 0", fontSize: 26 }}>HALL OF PHARAOHS</h2>
          <p style={{ margin: 0, fontSize: 13, opacity: 0.8, letterSpacing: 1 }}>GRAND TOURNAMENT RANKINGS · TOP EXPLORERS ONLY</p>
        </div>

        <div style={{ flex: 1, overflowY: "auto", margin: "10px 0", borderTop: "1px solid rgba(242,193,78,0.3)" }}>
          {q.isLoading ? (
            <p style={{ textAlign: "center", padding: 30, color: gold }}>Unrolling ancient papyrus scrolls…</p>
          ) : q.isError ? (
            <p style={{ textAlign: "center", padding: 30, color: "#ff8a80" }}>Could not connect to temple records.</p>
          ) : !q.data?.length ? (
            <p style={{ textAlign: "center", padding: 30, opacity: 0.7 }}>No expedition has been recorded yet. Be the first to claim glory!</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
              <thead>
                <tr style={{ borderBottom: "2px solid rgba(242,193,78,0.4)", color: gold, textAlign: "left", fontSize: 13, letterSpacing: 1 }}>
                  <th style={{ padding: "10px 6px" }}>RANK</th>
                  <th style={{ padding: "10px 6px" }}>EXPLORER</th>
                  <th style={{ padding: "10px 6px", textAlign: "center" }}>CONQUERED</th>
                  <th style={{ padding: "10px 6px", textAlign: "right" }}>TIME</th>
                  <th style={{ padding: "10px 6px", textAlign: "right" }}>STEPS</th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((s, i) => {
                  const badge = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}`;
                  return (
                    <tr key={s.id} style={{ borderBottom: "1px solid rgba(242,193,78,0.15)", background: i < 3 ? "rgba(242,193,78,0.06)" : "transparent" }}>
                      <td style={{ padding: "10px 6px", fontWeight: "bold", color: gold }}>{badge}</td>
                      <td style={{ padding: "10px 6px", fontWeight: i < 3 ? "bold" : "normal" }}>{s.player_name}</td>
                      <td style={{ padding: "10px 6px", textAlign: "center", color: gold }}>
                        Chamber {s.chamber} Cleared
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "right" }}>
                        {Math.floor(s.seconds / 60)}:{String(s.seconds % 60).padStart(2, "0")}
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "right", opacity: 0.8 }}>{s.steps}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div style={{ textAlign: "center", marginTop: 16 }}>
          <button style={{ ...btn, padding: "10px 32px", fontSize: 16 }} onClick={onClose}>RETURN TO EXPEDITION</button>
        </div>
      </div>
    </div>
  );
}

const KEYS: Record<string, Dir> = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};

export function MazeGame() {
  const adminSettings = useMemo(() => getGameSettings(), []);
  const [name, setName] = useState(() => (typeof window !== "undefined" ? localStorage.getItem("pharaoh_name") || "" : ""));
  const [hasEnteredName, setHasEnteredName] = useState(false);

  const [n, setN] = useState(() => adminSettings.startChamber ?? 0);
  const [seed, setSeed] = useState(13);
  const level = useMemo(() => makeLevel(n, seed + n * 101), [n, seed]);

  // Hearts & Lives
  const [hearts, setHearts] = useState(() => (adminSettings.godMode ? 99 : adminSettings.initialHearts));
  const [chamberTimeLeft, setChamberTimeLeft] = useState(() =>
    Math.round(level.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)),
  );
  const [totalSeconds, setTotalSeconds] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);

  // Torch Oil decay (100 down to 0)
  const [torchOil, setTorchOil] = useState(100);

  // DEFENSE SYSTEMS:
  const [hasShield, setHasShield] = useState(false);
  const [flashCooldown, setFlashCooldown] = useState(0); // in seconds
  const [isFlashing, setIsFlashing] = useState(false);
  const [enemyStunnedUntil, setEnemyStunnedUntil] = useState(0);
  const [nearShadow, setNearShadow] = useState(false);

  // Level Progression & Objectives
  const [gotAnkhs, setGotAnkhs] = useState(0);
  const [hasKey, setHasKey] = useState(false);
  const [wonChamber, setWonChamber] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [started, setStarted] = useState(false);

  // Banner notification & damage flash
  const [banner, setBanner] = useState<string | null>(null);
  const [damageFlash, setDamageFlash] = useState(false);
  const [shieldFlash, setShieldFlash] = useState(false);
  const [showTournament, setShowTournament] = useState(false);

  const input = useRef<Input>({ move: null, turns: 0, jump: false, flash: false });
  const game = useRef<GameState>({
    x: level.start[0],
    y: level.start[1],
    facing: 2,
    collected: new Set(),
    hasKey: false,
    hasShield: false,
    collectedOil: new Set(),
    enemyX: level.enemyStart[0],
    enemyY: level.enemyStart[1],
  });

  const moves = useRef(0);
  const canvasEl = useRef<HTMLCanvasElement | null>(null);
  const [hint, setHint] = useState<{ loading: boolean; text?: string } | null>(null);
  const qc = useQueryClient();

  const flashDamage = () => {
    setDamageFlash(true);
    setTimeout(() => setDamageFlash(false), 450);
  };

  const flashShieldBlock = () => {
    setShieldFlash(true);
    setTimeout(() => setShieldFlash(false), 550);
  };

  const showBannerMessage = (msg: string) => {
    setBanner(msg);
    setTimeout(() => setBanner(null), 3000);
  };

  const triggerJump = () => {
    input.current.jump = true;
  };

  const triggerTorchFlash = () => {
    if (flashCooldown > 0) return;
    if (torchOil < 5) {
      showBannerMessage("🔥 Not enough torch oil to flare!");
      return;
    }
    // Spend 5% oil and flash
    setTorchOil((o) => Math.max(0, o - 5));
    setFlashCooldown(7);
    setIsFlashing(true);
    sound.torchFlash();

    setTimeout(() => setIsFlashing(false), 700);

    // Stun and repel Anubis Shadow if within 5 tiles
    const dist = Math.hypot(game.current.x - game.current.enemyX, game.current.y - game.current.enemyY);
    if (dist <= 5.5) {
      // Repel enemy 3 steps away from player
      const dx = game.current.enemyX - game.current.x;
      const dy = game.current.enemyY - game.current.y;
      const pushX = Math.round(game.current.enemyX + Math.sign(dx) * 2);
      const pushY = Math.round(game.current.enemyY + Math.sign(dy) * 2);

      if (canMove(level, pushX, pushY, game.current.hasKey)) {
        game.current.enemyX = pushX;
        game.current.enemyY = pushY;
      }
      setEnemyStunnedUntil(Date.now() / 1000 + 4.5);
      showBannerMessage("🔦 Torch Flare blinded the Anubis Shadow! It fled into the darkness.");
    } else {
      showBannerMessage("🔦 Blinding Torch Flare ignited the chamber!");
    }
  };

  const pressDir = (d: Dir) => {
    if (d[0] !== 0) input.current.turns += d[0];
    else input.current.move = d;
  };
  const releaseDir = () => {
    input.current.move = null;
  };

  // Keyboard controls (Space to Jump, F to Flash Torch)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "Space") {
        e.preventDefault();
        triggerJump();
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        triggerTorchFlash();
        return;
      }
      const d = KEYS[e.code];
      if (d) {
        e.preventDefault();
        if (!(e.repeat && d[0] !== 0)) pressDir(d);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (KEYS[e.code]) releaseDir();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [flashCooldown, torchOil, level]);

  // Tick timer, torch decay, flash cooldown, heartbeat warning, and enemy AI step
  useEffect(() => {
    if (!started || wonChamber || gameOver) return;

    const timer = setInterval(() => {
      setTotalSeconds((t) => t + 1);
      setTotalSteps(moves.current);

      // Flash cooldown
      setFlashCooldown((cd) => Math.max(0, cd - 1));

      // Torch oil decay
      if (!adminSettings.infiniteTorch) {
        setTorchOil((oil) => Math.max(0, oil - (adminSettings.torchDecayRate || 1.2)));
      }

      // Estimated Chamber Time Countdown
      if ((adminSettings.chamberTimeFactor || 1.0) < 500) {
        setChamberTimeLeft((left) => {
          if (left <= 1) {
            sound.heartLost();
            flashDamage();
            showBannerMessage("⏳ Time expired! Anubis claims a heart!");
            setHearts((h) => {
              if (adminSettings.godMode) return 99;
              if (h <= 1) {
                setGameOver(true);
                sound.gameOver();
                return 0;
              }
              return h - 1;
            });
            return Math.round(level.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0));
          }
          return left - 1;
        });
      }

      // Anubis Shadow proximity check & heartbeat sound
      if (!adminSettings.enemyDisabled) {
        const dist = Math.hypot(game.current.x - game.current.enemyX, game.current.y - game.current.enemyY);
        if (dist <= 4.5) {
          setNearShadow(true);
          sound.heartbeat();
        } else {
          setNearShadow(false);
        }

        // Enemy AI step if not stunned
        if (Date.now() / 1000 > enemyStunnedUntil) {
          const nextEnemyPos = stepEnemy(
            level,
            [game.current.enemyX, game.current.enemyY],
            [game.current.x, game.current.y],
            game.current.hasKey,
          );
          game.current.enemyX = nextEnemyPos[0];
          game.current.enemyY = nextEnemyPos[1];
        }
      }
    }, Math.max(400, Math.round((adminSettings.enemySpeedSeconds || 1.0) * 1000)));

    return () => clearInterval(timer);
  }, [started, wonChamber, gameOver, level, enemyStunnedUntil, adminSettings]);

  // Submit high score to Supabase tournament leaderboard
  const submitScore = useMutation({
    mutationFn: async ({
      chamberCount,
      timeSeconds,
      stepCount,
    }: {
      chamberCount: number;
      timeSeconds: number;
      stepCount: number;
    }) => {
      const finalName = name.trim().slice(0, 24) || "Unknown Explorer";
      const { error } = await supabase.from("leaderboard").insert({
        player_name: finalName,
        chamber: chamberCount,
        seconds: Math.max(1, timeSeconds),
        steps: Math.max(1, stepCount),
        mode: "fp",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
    },
  });

  // Repel enemy when player is hit so it never overlaps or freezes the 3D scene!
  const repelEnemy = () => {
    setEnemyStunnedUntil(Date.now() / 1000 + 3.5);
    const dx = game.current.enemyX - game.current.x;
    const dy = game.current.enemyY - game.current.y;
    const pushX = Math.round(game.current.enemyX + (dx === 0 ? 1 : Math.sign(dx)) * 3);
    const pushY = Math.round(game.current.enemyY + (dy === 0 ? 1 : Math.sign(dy)) * 3);
    if (canMove(level, pushX, pushY, game.current.hasKey)) {
      game.current.enemyX = pushX;
      game.current.enemyY = pushY;
    } else {
      const farFloor = level.grid
        .flatMap((row, y) => row.map((cell, x) => (cell === 0 ? ([x, y] as [number, number]) : null)))
        .filter(Boolean) as [number, number][];
      const valid = farFloor.filter(([fx, fy]) => Math.abs(fx - game.current.x) + Math.abs(fy - game.current.y) >= 4);
      if (valid.length > 0) {
        const picked = valid[Math.floor(Math.random() * valid.length)]!;
        game.current.enemyX = picked[0];
        game.current.enemyY = picked[1];
      }
    }
  };

  // Handle damage from traps or enemies with Shield defense check
  const handleDamage = (source: "trap" | "enemy") => {
    if (adminSettings.godMode) return;
    if (hasShield) {
      // DEFENSE: Sacred Shield absorbs the hit!
      setHasShield(false);
      game.current.hasShield = false;
      sound.shieldBreak();
      flashShieldBlock();
      showBannerMessage("🛡️ Ra's Sun Shield shattered! Blocked the lethal attack!");
      if (source === "enemy") repelEnemy();
      return;
    }

    // Repel enemy so it doesn't freeze the canvas
    if (source === "enemy") {
      repelEnemy();
    }

    const dmg = source === "trap" ? (adminSettings.trapDamage ?? 1) : 1;
    if (dmg <= 0) return;

    sound.heartLost();
    flashDamage();
    showBannerMessage(source === "trap" ? "⚡ Stepped on floor spikes! Lost 1 heart!" : "💀 Anubis Shadow struck you! Lost 1 heart!");
    setHearts((h) => {
      if (h <= dmg) {
        setGameOver(true);
        sound.gameOver();
        return 0;
      }
      return h - dmg;
    });
  };

  // Reset for next level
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
      enemyX: nextL.enemyStart[0],
      enemyY: nextL.enemyStart[1],
    };
    setN(nextN);
    setGotAnkhs(0);
    setHasKey(false);
    setHasShield(false);
    setWonChamber(false);
    setChamberTimeLeft(Math.round(nextL.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)));
    setTorchOil(100);
    setEnemyStunnedUntil(0);
    setHint(null);
    showBannerMessage(`Entered Chamber ${nextN + 1}! Find the Scarab Key & Sacred Ankhs.`);
  };

  // Full restart after Game Over
  const restartFromChamberOne = () => {
    const startChamberIndex = adminSettings.startChamber ?? 0;
    const firstL = makeLevel(startChamberIndex, seed + startChamberIndex * 101);
    game.current = {
      x: firstL.start[0],
      y: firstL.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      hasShield: false,
      collectedOil: new Set(),
      enemyX: firstL.enemyStart[0],
      enemyY: firstL.enemyStart[1],
    };
    setN(startChamberIndex);
    setHearts(adminSettings.godMode ? 99 : (adminSettings.initialHearts || 3));
    setChamberTimeLeft(Math.round(firstL.estimatedSeconds * (adminSettings.chamberTimeFactor || 1.0)));
    setTorchOil(100);
    setGotAnkhs(0);
    setHasKey(false);
    setHasShield(false);
    setWonChamber(false);
    setGameOver(false);
    setTotalSeconds(0);
    setTotalSteps(0);
    setEnemyStunnedUntil(0);
    moves.current = 0;
    setHint(null);
  };

  // Spirit Guide with Offline A* Fallback
  const askGuide = async () => {
    if (hint?.loading) return;
    const g = game.current;

    const target = !g.hasKey
      ? level.scarabKey
      : level.ankhs.find(([ax, ay], i) => !g.collected.has(i)) || level.exit;

    const path = findPath(level, [g.x, g.y], target, g.hasKey);
    let offlineHint = "The spirits whisper: Keep exploring the corridors.";
    if (path && path.length > 0) {
      const [nx, ny] = path[0]!;
      const dx = nx - g.x;
      const dy = ny - g.y;
      const dirName = dx === 1 ? "East" : dx === -1 ? "West" : dy === 1 ? "South" : "North";
      const goalName = !g.hasKey ? "Scarab Key" : g.collected.size < level.ankhs.length ? "Sacred Ankh" : "Exit Pyramid";
      offlineHint = `Walk ${dirName} towards the ${goalName}. (${path.length} paces remain).`;
    }

    const cv = canvasEl.current;
    if (!cv) {
      setHint({ loading: false, text: offlineHint });
      return;
    }

    setHint({ loading: true });
    try {
      const res = await getRouteHint({
        data: {
          screenshot: cv.toDataURL("image/jpeg", 0.6),
          map: asciiMap(level, g),
          position: `column ${g.x}, row ${g.y}`,
          facing: FACING_NAME[((g.facing % 4) + 4) % 4]!,
        },
      });
      if (res.ok && res.text) {
        setHint({ loading: false, text: res.text });
      } else {
        setHint({ loading: false, text: offlineHint });
      }
    } catch {
      setHint({ loading: false, text: offlineHint });
    }
  };

  const handleStartGame = (e: React.FormEvent) => {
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
    localStorage.setItem("pharaoh_name", cleanName);
    setHasEnteredName(true);
    setStarted(true);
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

  return (
    <div style={{ position: "fixed", inset: 0, background: "#0c0603", fontFamily: "Georgia, 'Times New Roman', serif", color: "#f6e3b4", userSelect: "none" }}>
      {/* 3D First Person Viewport */}
      <Canvas
        camera={{ position: [1, 0.65, 1], fov: 70 }}
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true }}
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
          torchOil={torchOil}
          hasKey={hasKey}
          hasShield={hasShield}
          gateOpen={hasKey}
          isFlashing={isFlashing}
          enemyStunnedUntil={enemyStunnedUntil}
          onCollectAnkh={(total) => setGotAnkhs(total)}
          onCollectKey={() => {
            setHasKey(true);
            showBannerMessage("𓆣 Scarab Key Found! The Ancient Stone Gate has opened.");
          }}
          onCollectShield={() => {
            setHasShield(true);
            showBannerMessage("🛡️ Sun Shield of Ra acquired! Will block 1 lethal attack.");
          }}
          onCollectOil={() => {
            setTorchOil(100);
            showBannerMessage("🏺 Torch replenished with sacred oil!");
          }}
          onLeapTrapSuccess={() => {
            showBannerMessage("🦘 Leaped clean over the floor spikes!");
          }}
          onHitTrap={() => handleDamage("trap")}
          onHitEnemy={() => handleDamage("enemy")}
          onWin={() => {
            const newlyConquered = n + 1;
            setWonChamber(true);
            submitScore.mutate({
              chamberCount: newlyConquered,
              timeSeconds: totalSeconds,
              stepCount: moves.current,
            });
          }}
        />
      </Canvas>

      {/* Red Damage Flash Screen */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: damageFlash ? "radial-gradient(circle, rgba(255,0,0,0) 40%, rgba(200,0,0,0.65) 100%)" : "transparent",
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
          background: shieldFlash ? "radial-gradient(circle, rgba(255,215,0,0) 30%, rgba(0,229,255,0.6) 100%)" : "transparent",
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
            boxShadow: "inset 0 0 80px rgba(180,0,30,0.45)",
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
        <div style={{ position: "absolute", top: 12, left: 16, right: 16, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10, zIndex: 20 }}>
          {/* Left: Hearts & Shield & Chamber Info */}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ ...panel, padding: "8px 14px", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13, letterSpacing: 1, opacity: 0.8 }}>LIVES:</span>
              <span style={{ fontSize: 20 }}>
                {Array.from({ length: 3 }).map((_, i) => (
                  <span key={i} style={{ color: i < hearts ? "#ff3344" : "#555" }}>
                    {i < hearts ? "❤️" : "🖤"}
                  </span>
                ))}
              </span>
              {hasShield && (
                <span title="Sun Shield Active (Blocks 1 Hit)" style={{ color: "#00e5ff", fontSize: 18, borderLeft: "1px solid rgba(242,193,78,0.3)", paddingLeft: 8 }}>
                  🛡️ SHIELD
                </span>
              )}
            </div>

            <div style={{ ...panel, padding: "8px 14px", letterSpacing: 2 }}>
              <span style={{ fontSize: 12, opacity: 0.7 }}>CHAMBER </span>
              <span style={{ fontSize: 18, color: gold, fontWeight: "bold" }}>
                {["I", "II", "III", "IV", "V", "VI", "VII", "VIII"][n] ?? n + 1}
              </span>
            </div>

            <button style={{ ...btn, fontSize: 13, padding: "6px 12px" }} onClick={() => setShowTournament(true)}>
              🏆 Hall of Pharaohs
            </button>
            <a href="/admin" style={{ ...btn, fontSize: 13, padding: "6px 12px", textDecoration: "none", opacity: 0.85 }} title="Admin Control Center">
              ⚙️ Admin
            </a>
          </div>

          {/* Right: Estimated Chamber Time Countdown, Torch Oil, Key & Ankhs */}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {/* Chamber Time countdown */}
            <div style={{ ...panel, padding: "8px 14px", minWidth: 130 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, opacity: 0.8 }}>
                <span>HEART TIMER</span>
                <span style={{ color: chamberTimeLeft < 15 ? "#ff5252" : gold, fontWeight: "bold" }}>{chamberTimeLeft}s</span>
              </div>
              <div style={{ width: "100%", height: 5, background: "#332014", marginTop: 4, borderRadius: 3, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, (chamberTimeLeft / level.estimatedSeconds) * 100)}%`,
                    background: chamberTimeLeft < 15 ? "#ff3344" : gold,
                    transition: "width 0.3s linear",
                  }}
                />
              </div>
            </div>

            {/* Torch Oil */}
            <div style={{ ...panel, padding: "8px 14px", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 18 }}>🔥</span>
              <div style={{ fontSize: 14, fontWeight: "bold", color: torchOil < 25 ? "#ff5252" : gold }}>
                {Math.round(torchOil)}%
              </div>
            </div>

            {/* Scarab Key & Ankhs */}
            <div style={{ ...panel, padding: "8px 14px", display: "flex", alignItems: "center", gap: 12 }}>
              <span title={hasKey ? "Scarab Key Acquired (Gate Open)" : "Find the Scarab Key to open the Stone Gate"} style={{ fontSize: 18, opacity: hasKey ? 1 : 0.4 }}>
                𓆣 {hasKey ? "UNLOCKED" : "LOCKED"}
              </span>
              <span style={{ fontSize: 18, color: gold }}>
                ☥ {gotAnkhs} / {level.ankhs.length}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Floating Center Banner Notifications */}
      {banner && (
        <div style={{ position: "absolute", top: 85, left: "50%", transform: "translateX(-50%)", zIndex: 30, pointerEvents: "none" }}>
          <div style={{ ...panel, padding: "10px 24px", color: gold, fontSize: 16, letterSpacing: 1.5, textAlign: "center", border: `2px solid ${gold}`, background: "rgba(35,18,8,0.95)" }}>
            {banner}
          </div>
        </div>
      )}

      {/* Action Defense Buttons (Jump & Torch Flare) */}
      {started && !gameOver && !wonChamber && (
        <div style={{ position: "absolute", right: 200, bottom: 24, display: "flex", gap: 10, zIndex: 25 }}>
          <button
            style={{
              ...btn,
              padding: "12px 18px",
              background: "rgba(45,24,10,0.9)",
              fontSize: 15,
              borderRadius: 8,
              border: `2px solid ${gold}`,
            }}
            onClick={triggerJump}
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
            onClick={triggerTorchFlash}
            disabled={flashCooldown > 0}
            title="Press F to blind and stun Anubis Shadow!"
          >
            🔦 FLARE {flashCooldown > 0 ? `(${flashCooldown}s)` : "[F]"}
          </button>
        </div>
      )}

      {/* Spirit Guide Hint & First-Person Controls Guide */}
      {started && !gameOver && !wonChamber && (
        <div style={{ position: "absolute", left: 16, bottom: 20, maxWidth: 360, display: "grid", gap: 8, zIndex: 20 }}>
          <button style={{ ...btn, padding: "8px 14px", justifySelf: "start" }} onClick={askGuide} disabled={hint?.loading}>
            𓂀 {hint?.loading ? "The spirits are peering through the mist…" : "Ask the Spirit Guide"}
          </button>
          {hint && !hint.loading && (
            <div style={{ ...panel, padding: 12, fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
              {hint.text}
              <div>
                <button onClick={() => setHint(null)} style={{ background: "none", border: "none", color: gold, cursor: "pointer", padding: 0, marginTop: 6, fontSize: 12 }}>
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
        <div style={{ position: "absolute", right: 20, bottom: 24, display: "grid", gridTemplateColumns: "repeat(3, 54px)", gap: 6, touchAction: "none", zIndex: 20 }}>
          {([
            ["", null],
            ["▲", [0, -1]],
            ["", null],
            ["◀", [-1, 0]],
            ["▼", [0, 1]],
            ["▶", [1, 0]],
          ] as [string, Dir | null][]).map(([l, d], i) =>
            d ? (
              <button key={i} aria-label={l} {...pad(d)} style={{ ...btn, height: 54, fontSize: 22, borderRadius: 8, padding: 0 }}>
                {l}
              </button>
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      )}

      {/* START SCREEN: Asks for Username & Introduces First-Person Expedition & Defense Rules */}
      {!started && !hasEnteredName && (
        <div style={{ position: "fixed", inset: 0, zIndex: 50, display: "grid", placeItems: "center", background: "rgba(12,6,3,0.92)", backdropFilter: "blur(6px)" }}>
          <div style={{ textAlign: "center", width: "min(490px, 92vw)", padding: "36px 28px", border: `2px solid ${gold}`, background: "rgba(35,18,8,0.97)", boxShadow: "0 8px 32px rgba(0,0,0,0.8)" }}>
            <div style={{ fontSize: 44, color: gold }}>𓂀</div>
            <h1 style={{ fontSize: 32, color: gold, letterSpacing: 4, margin: "8px 0" }}>TOMB OF ANUBIS</h1>
            <p style={{ fontSize: 14, opacity: 0.85, lineHeight: 1.6, margin: "14px 0" }}>
              A First-Person 3D Egyptian Tomb Puzzle. You have <strong>3 Hearts</strong>.
              <br />
              <strong>Defense Tactics:</strong>
              <br />
              • Press <strong>Spacebar</strong> to <strong>Jump</strong> over floor spike traps!
              <br />
              • Press <strong>F</strong> to blast a <strong>Torch Flare</strong> that blinds & stuns the Anubis Shadow!
              <br />
              • Collect the glowing <strong>Sun Shield of Ra (🛡️)</strong> to block 1 fatal hit!
            </p>

            <form onSubmit={handleStartGame} style={{ display: "grid", gap: 12, marginTop: 20 }}>
              <div style={{ textAlign: "left" }}>
                <label style={{ fontSize: 12, color: gold, letterSpacing: 1.5, display: "block", marginBottom: 6 }}>
                  ENTER EXPLORER / PHARAOH NAME:
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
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
              </div>

              <button
                type="submit"
                disabled={!name.trim()}
                style={{
                  ...btn,
                  padding: "14px 28px",
                  background: gold,
                  color: "#2a1606",
                  fontSize: 17,
                  letterSpacing: 2,
                  marginTop: 8,
                }}
              >
                ENTER THE TOMB
              </button>
            </form>

            <div style={{ marginTop: 18, display: "flex", justifyContent: "center", gap: 16 }}>
              <button
                onClick={() => setShowTournament(true)}
                style={{ background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer", fontSize: 14 }}
              >
                🏆 View Tournament Leaderboard
              </button>
              <a
                href="/admin"
                style={{ color: gold, textDecoration: "underline", fontSize: 13, opacity: 0.9 }}
              >
                ⚙️ Admin Sanctum
              </a>
            </div>
          </div>
        </div>
      )}

      {/* LEVEL CONQUERED (SEAMLESS TRANSITION BANNER) */}
      {wonChamber && (
        <div style={{ position: "fixed", inset: 0, zIndex: 60, display: "grid", placeItems: "center", background: "rgba(10,5,2,0.85)", backdropFilter: "blur(4px)" }}>
          <div style={{ textAlign: "center", width: "min(440px, 92vw)", padding: "32px 24px", border: `2px solid ${gold}`, background: "rgba(35,18,8,0.96)" }}>
            <div style={{ fontSize: 36, color: gold }}>𓋹</div>
            <h2 style={{ fontSize: 28, color: gold, letterSpacing: 3, margin: "8px 0" }}>
              CHAMBER {["I", "II", "III", "IV", "V", "VI", "VII"][n] ?? n + 1} ESCAPED!
            </h2>
            <p style={{ opacity: 0.85, lineHeight: 1.5 }}>
              The golden pyramid transported you deeper into the catacombs. Total time: {fmtTotal} · {moves.current} steps.
            </p>

            <button
              onClick={advanceToNextChamber}
              style={{
                marginTop: 16,
                padding: "14px 32px",
                background: gold,
                color: "#2a1606",
                border: "none",
                fontSize: 18,
                letterSpacing: 2,
                cursor: "pointer",
                fontFamily: "inherit",
                fontWeight: "bold",
              }}
            >
              DESCEND TO NEXT CHAMBER ➔
            </button>
          </div>
        </div>
      )}

      {/* GAME OVER SCREEN (ALL 3 HEARTS OVER -> RESTART FROM CHAMBER 1) */}
      {gameOver && (
        <div style={{ position: "fixed", inset: 0, zIndex: 70, display: "grid", placeItems: "center", background: "rgba(20,5,2,0.95)", backdropFilter: "blur(6px)" }}>
          <div style={{ textAlign: "center", width: "min(460px, 92vw)", padding: "36px 28px", border: "2px solid #ff3344", background: "rgba(30,10,6,0.98)" }}>
            <div style={{ fontSize: 44, color: "#ff3344" }}>💀</div>
            <h2 style={{ fontSize: 30, color: "#ff3344", letterSpacing: 4, margin: "8px 0" }}>EXPEDITION FAILED</h2>
            <p style={{ opacity: 0.9, lineHeight: 1.6, fontSize: 15 }}>
              All 3 hearts were lost to the pharaoh's curse.
              <br />
              <strong>Chambers Cleared:</strong> {n}
              <br />
              <strong>Total Time:</strong> {fmtTotal} · <strong>Steps:</strong> {totalSteps}
            </p>

            {submitScore.isSuccess && (
              <p style={{ color: gold, fontSize: 14 }}>Your tournament record has been carved into the Hall of Pharaohs.</p>
            )}

            <div style={{ display: "grid", gap: 12, marginTop: 20 }}>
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

              <button
                onClick={() => setShowTournament(true)}
                style={{ ...btn, background: "transparent", color: gold }}
              >
                🏆 View Tournament Leaderboard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOURNAMENT LEADERBOARD MODAL */}
      {showTournament && <TournamentBoardView onClose={() => setShowTournament(false)} />}
    </div>
  );
}
