import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import { canMove, makeLevel, findPath, stepEnemy, type Level, type Trap } from "./maze";
import { supabase } from "@/integrations/supabase/client";
import { getRouteHint } from "@/lib/route-hint.functions";
import { sound } from "./audio";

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
  collectedOil: Set<number>;
  enemyX: number;
  enemyY: number;
}

interface Input {
  move: Dir | null;
  turns: number;
}

function Scene({
  level,
  game,
  input,
  torchOil,
  hasKey,
  gateOpen,
  onCollectAnkh,
  onCollectKey,
  onCollectOil,
  onHitTrap,
  onHitEnemy,
  onWin,
  moves,
}: {
  level: Level;
  game: React.MutableRefObject<GameState>;
  input: React.MutableRefObject<Input>;
  torchOil: number;
  hasKey: boolean;
  gateOpen: boolean;
  onCollectAnkh: (total: number) => void;
  onCollectKey: () => void;
  onCollectOil: (i: number) => void;
  onHitTrap: (trap: Trap) => void;
  onHitEnemy: () => void;
  onWin: () => void;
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
            trapCooldown.current = state.clock.elapsedTime + 1.2;
            sound.trapHit();
            onHitTrap(hit);
          }
        }
      }
    }

    // Smooth movement interpolation
    const k = 1 - Math.exp(-MOVE_SPEED * dt);
    p.position.x += (g.x - p.position.x) * k;
    p.position.z += (g.y - p.position.z) * k;
    p.position.y = 0.35 + Math.sin(state.clock.elapsedTime * 4) * 0.03;
    heading.current += (g.facing * (Math.PI / 2) - heading.current) * (1 - Math.exp(-TURN_SPEED * dt));

    // STRICT FIRST PERSON CAMERA
    const fx = Math.sin(heading.current);
    const fz = -Math.cos(heading.current);
    camera.position.set(p.position.x, 0.65, p.position.z);
    camera.lookAt(p.position.x + fx, 0.65, p.position.z + fz);

    // Dynamic torch decay & flicker
    const oilFrac = Math.max(0.08, torchOil / 100);
    const flicker = 1 + Math.sin(state.clock.elapsedTime * 15) * 0.06;
    if (torch.current) {
      torch.current.position.set(p.position.x, 0.7, p.position.z);
      torch.current.intensity = 18 * oilFrac * flicker;
      torch.current.distance = Math.max(3.5, 9 * oilFrac);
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
      enemyRenderPos.current.x += (g.enemyX - enemyRenderPos.current.x) * (dt * 4);
      enemyRenderPos.current.z += (g.enemyY - enemyRenderPos.current.z) * (dt * 4);
      enemyMesh.current.position.set(
        enemyRenderPos.current.x,
        0.5 + Math.sin(state.clock.elapsedTime * 3) * 0.05,
        enemyRenderPos.current.z,
      );
      enemyMesh.current.lookAt(p.position.x, 0.5, p.position.z);

      const distToPlayer = Math.hypot(p.position.x - g.enemyX, p.position.z - g.enemyY);
      if (distToPlayer < 0.65 && state.clock.elapsedTime > enemyCooldown.current && !won.current) {
        enemyCooldown.current = state.clock.elapsedTime + 2.0;
        sound.heartLost();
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
      <fog attach="fog" args={["#0c0603", Math.max(1, 2.5 * oilFrac), Math.max(3, 9 * oilFrac)]} />
      <ambientLight intensity={Math.max(0.05, 0.18 * oilFrac)} color="#ffcf90" />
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
        .limit(30);
      if (error) throw error;
      return data as TournamentScore[];
    },
  });

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 100, display: "grid", placeItems: "center", background: "rgba(10,5,2,0.92)", backdropFilter: "blur(8px)", padding: 16 }}>
      <div style={{ ...panel, width: "min(720px, 96vw)", maxHeight: "90vh", display: "flex", flexDirection: "column", padding: "28px 24px", background: "rgba(28,16,7,0.97)" }}>
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <div style={{ fontSize: 32, color: gold }}>𓂀 𓆣 𓋹</div>
          <h2 style={{ color: gold, letterSpacing: 4, margin: "6px 0", fontSize: 26 }}>HALL OF PHARAOHS</h2>
          <p style={{ margin: 0, fontSize: 13, opacity: 0.8, letterSpacing: 1 }}>GRAND TOURNAMENT RANKINGS</p>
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
                  <th style={{ padding: "10px 6px", textAlign: "center" }}>CHAMBER</th>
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
                      <td style={{ padding: "10px 6px", textAlign: "center", color: gold }}>Chamber {s.chamber}</td>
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
  const [name, setName] = useState(() => (typeof window !== "undefined" ? localStorage.getItem("pharaoh_name") || "" : ""));
  const [hasEnteredName, setHasEnteredName] = useState(false);

  const [n, setN] = useState(0); // chamber index (0 = Chamber 1)
  const [seed, setSeed] = useState(13);
  const level = useMemo(() => makeLevel(n, seed + n * 101), [n, seed]);

  // Hearts & Lives
  const [hearts, setHearts] = useState(3);
  const [chamberTimeLeft, setChamberTimeLeft] = useState(level.estimatedSeconds);
  const [totalSeconds, setTotalSeconds] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);

  // Torch Oil decay (100 down to 0)
  const [torchOil, setTorchOil] = useState(100);

  // Level Progression & Objectives
  const [gotAnkhs, setGotAnkhs] = useState(0);
  const [hasKey, setHasKey] = useState(false);
  const [wonChamber, setWonChamber] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [started, setStarted] = useState(false);

  // Banner notification & damage flash
  const [banner, setBanner] = useState<string | null>(null);
  const [damageFlash, setDamageFlash] = useState(false);
  const [showTournament, setShowTournament] = useState(false);

  const input = useRef<Input>({ move: null, turns: 0 });
  const game = useRef<GameState>({
    x: level.start[0],
    y: level.start[1],
    facing: 2,
    collected: new Set(),
    hasKey: false,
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

  const showBannerMessage = (msg: string) => {
    setBanner(msg);
    setTimeout(() => setBanner(null), 3000);
  };

  const pressDir = (d: Dir) => {
    // STRICT FIRST PERSON: horizontal keys turn, vertical keys move
    if (d[0] !== 0) input.current.turns += d[0];
    else input.current.move = d;
  };
  const releaseDir = () => {
    input.current.move = null;
  };

  // Keyboard controls
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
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
  }, []);

  // Tick timer, torch decay, and enemy AI step
  useEffect(() => {
    if (!started || wonChamber || gameOver) return;

    const timer = setInterval(() => {
      setTotalSeconds((t) => t + 1);
      setTotalSteps(moves.current);

      // Torch oil decay (-1.2% every second)
      setTorchOil((oil) => Math.max(0, oil - 1.2));

      // Estimated Chamber Time Countdown
      setChamberTimeLeft((left) => {
        if (left <= 1) {
          // Time's up for this heart!
          sound.heartLost();
          flashDamage();
          showBannerMessage("⏳ Time expired! Anubis claims a heart!");
          setHearts((h) => {
            if (h <= 1) {
              setGameOver(true);
              sound.gameOver();
              return 0;
            }
            return h - 1;
          });
          return level.estimatedSeconds; // reset time for next heart
        }
        return left - 1;
      });

      // Enemy AI step every 1.5 seconds
      const nextEnemyPos = stepEnemy(
        level,
        [game.current.enemyX, game.current.enemyY],
        [game.current.x, game.current.y],
        game.current.hasKey,
      );
      game.current.enemyX = nextEnemyPos[0];
      game.current.enemyY = nextEnemyPos[1];
    }, 1000);

    return () => clearInterval(timer);
  }, [started, wonChamber, gameOver, level]);

  // Submit high score to Supabase tournament leaderboard
  const submitScore = useMutation({
    mutationFn: async () => {
      const finalName = name.trim().slice(0, 24) || "Unknown Explorer";
      const { error } = await supabase.from("leaderboard").insert({
        player_name: finalName,
        chamber: n + 1,
        seconds: Math.max(1, totalSeconds),
        steps: Math.max(1, totalSteps),
        mode: "fp",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
    },
  });

  // When Game Over triggers, automatically record score
  useEffect(() => {
    if (gameOver && started) {
      submitScore.mutate();
    }
  }, [gameOver]);

  // Reset for next level (seamless level-to-level progression without leaderboard interruption)
  const advanceToNextChamber = () => {
    const nextN = n + 1;
    const nextL = makeLevel(nextN, seed + nextN * 101);
    game.current = {
      x: nextL.start[0],
      y: nextL.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      collectedOil: new Set(),
      enemyX: nextL.enemyStart[0],
      enemyY: nextL.enemyStart[1],
    };
    setN(nextN);
    setGotAnkhs(0);
    setHasKey(false);
    setWonChamber(false);
    setChamberTimeLeft(nextL.estimatedSeconds);
    setTorchOil(100);
    setHint(null);
    showBannerMessage(`Entered Chamber ${nextN + 1}! Find the Scarab Key & Sacred Ankhs.`);
  };

  // Full restart after Game Over (starts from Chamber 1 from scratch)
  const restartFromChamberOne = () => {
    const firstL = makeLevel(0, seed);
    game.current = {
      x: firstL.start[0],
      y: firstL.start[1],
      facing: 2,
      collected: new Set(),
      hasKey: false,
      collectedOil: new Set(),
      enemyX: firstL.enemyStart[0],
      enemyY: firstL.enemyStart[1],
    };
    setN(0);
    setHearts(3);
    setChamberTimeLeft(firstL.estimatedSeconds);
    setTorchOil(100);
    setGotAnkhs(0);
    setHasKey(false);
    setWonChamber(false);
    setGameOver(false);
    setTotalSeconds(0);
    setTotalSteps(0);
    moves.current = 0;
    setHint(null);
  };

  // Spirit Guide with Offline A* Fallback
  const askGuide = async () => {
    if (hint?.loading) return;
    const g = game.current;

    // Local pathfinding calculation as guaranteed fallback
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
    if (!name.trim()) return;
    localStorage.setItem("pharaoh_name", name.trim());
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
          gateOpen={hasKey}
          onCollectAnkh={(total) => setGotAnkhs(total)}
          onCollectKey={() => {
            setHasKey(true);
            showBannerMessage("𓆣 Scarab Key Found! The Ancient Stone Gate has opened.");
          }}
          onCollectOil={() => {
            setTorchOil(100);
            showBannerMessage("🏺 Torch replenished with sacred oil!");
          }}
          onHitTrap={() => {
            flashDamage();
            showBannerMessage("⚡ Stepped on floor spikes! Lost 1 heart!");
            setHearts((h) => {
              if (h <= 1) {
                setGameOver(true);
                sound.gameOver();
                return 0;
              }
              return h - 1;
            });
          }}
          onHitEnemy={() => {
            flashDamage();
            showBannerMessage("💀 Anubis Shadow struck you! Lost 1 heart!");
            setHearts((h) => {
              if (h <= 1) {
                setGameOver(true);
                sound.gameOver();
                return 0;
              }
              return h - 1;
            });
          }}
          onWin={() => setWonChamber(true)}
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
          {/* Left: Hearts & Chamber Info */}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ ...panel, padding: "8px 14px", display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13, letterSpacing: 1, opacity: 0.8 }}>LIVES:</span>
              <span style={{ fontSize: 20 }}>
                {Array.from({ length: 3 }).map((_, i) => (
                  <span key={i} style={{ color: i < hearts ? "#ff3344" : "#555" }}>
                    {i < hearts ? "❤️" : "🖤"}
                  </span>
                ))}
              </span>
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
            W/S / ▲▼ step · A/D / ◀▶ turn · First-Person Only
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

      {/* START SCREEN: Asks for Username & Introduces First-Person Expedition */}
      {!started && !hasEnteredName && (
        <div style={{ position: "fixed", inset: 0, zIndex: 50, display: "grid", placeItems: "center", background: "rgba(12,6,3,0.92)", backdropFilter: "blur(6px)" }}>
          <div style={{ textAlign: "center", width: "min(480px, 92vw)", padding: "36px 28px", border: `2px solid ${gold}`, background: "rgba(35,18,8,0.97)", boxShadow: "0 8px 32px rgba(0,0,0,0.8)" }}>
            <div style={{ fontSize: 44, color: gold }}>𓂀</div>
            <h1 style={{ fontSize: 32, color: gold, letterSpacing: 4, margin: "8px 0" }}>TOMB OF ANUBIS</h1>
            <p style={{ fontSize: 14, opacity: 0.85, lineHeight: 1.6, margin: "14px 0" }}>
              A First-Person 3D Egyptian Tomb Puzzle. You have <strong>3 Hearts</strong>. Each heart gives you an estimated time to conquer the chamber. Avoid lethal spike traps, unlock the Ancient Stone Gate with the Scarab Key, and avoid the roving Anubis Shadow!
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

            <div style={{ marginTop: 18 }}>
              <button
                onClick={() => setShowTournament(true)}
                style={{ background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer", fontSize: 14 }}
              >
                🏆 View Tournament Leaderboard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LEVEL CONQUERED (SEAMLESS TRANSITION BANNER - NO LEADERBOARD INTERRUPTIONS) */}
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

      {/* TOURNAMENT LEADERBOARD MODAL / DEDICATED VIEW */}
      {showTournament && <TournamentBoardView onClose={() => setShowTournament(false)} />}
    </div>
  );
}
