import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import { canMove, makeLevel, type Level } from "./maze";
import { supabase } from "@/integrations/supabase/client";
import { getRouteHint } from "@/lib/route-hint.functions";

const MOVE_SPEED = 12; // smoothing rate toward target cell
const TURN_SPEED = 10;
const WALL_H = 1.4;
const FACING: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W
const FACING_NAME = ["north", "east", "south", "west"];
export type CamMode = "top" | "tp" | "fp";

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
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++)
      g.fillText(glyphs[Math.floor(Math.random() * glyphs.length)]!, 14 + k * 36, 38 + r * 36);
  } else {
    g.strokeRect(0, 0, 64, 64); g.strokeRect(64, 64, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

type Dir = [number, number];
interface GameState { x: number; y: number; facing: number; collected: Set<number> }
interface Input { move: Dir | null; turns: number }

function Scene({ level, mode, game, input, onCollect, onWin, moves }: {
  level: Level;
  mode: CamMode;
  game: React.MutableRefObject<GameState>;
  input: React.MutableRefObject<Input>;
  onCollect: (i: number) => void;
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
  const ankhRefs = useRef<(THREE.Group | null)[]>([]);
  const door = useRef<THREE.Mesh>(null);
  const won = useRef(false);
  const heading = useRef(game.current.facing * (Math.PI / 2));
  const { camera, gl } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);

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

    // turning (third/first person)
    if (input.current.turns !== 0 && near && turnDone) {
      g.facing += Math.sign(input.current.turns);
      input.current.turns -= Math.sign(input.current.turns);
    }
    // moving: in top view the pad is absolute; otherwise forward/back relative to facing
    const m = input.current.move;
    if (m && near && turnDone && !won.current) {
      let d: Dir = m;
      if (mode !== "top") {
        const f = FACING[((g.facing % 4) + 4) % 4]!;
        d = m[1] < 0 ? f : [-f[0], -f[1]];
      }
      const nx = g.x + d[0], ny = g.y + d[1];
      if (canMove(level, nx, ny)) { g.x = nx; g.y = ny; moves.current++; }
    }

    const k = 1 - Math.exp(-MOVE_SPEED * dt);
    p.position.x += (g.x - p.position.x) * k;
    p.position.z += (g.y - p.position.z) * k;
    p.position.y = 0.35 + Math.sin(state.clock.elapsedTime * 4) * 0.04;
    heading.current += (g.facing * (Math.PI / 2) - heading.current) * (1 - Math.exp(-TURN_SPEED * dt));
    p.rotation.y = -heading.current;
    p.visible = mode !== "fp";
    torch.current?.position.set(p.position.x, mode === "fp" ? 0.9 : 1.6, p.position.z);

    const fx = Math.sin(heading.current), fz = -Math.cos(heading.current);
    if (mode === "top") {
      camera.position.lerp(tmp.set(p.position.x, 7.5, p.position.z + 5), k * 0.5);
      camera.lookAt(p.position.x, 0, p.position.z - 0.5);
    } else if (mode === "tp") {
      camera.position.lerp(tmp.set(p.position.x - fx * 1.8, 1.9, p.position.z - fz * 1.8), k);
      camera.lookAt(p.position.x + fx * 1.5, 0.3, p.position.z + fz * 1.5);
    } else {
      camera.position.set(p.position.x, 0.65, p.position.z);
      camera.lookAt(p.position.x + fx, 0.6, p.position.z + fz);
    }

    level.ankhs.forEach(([ax, ay], i) => {
      const a = ankhRefs.current[i];
      if (!a) return;
      if (!g.collected.has(i) && ax === g.x && ay === g.y) {
        g.collected.add(i);
        onCollect(g.collected.size);
      }
      const gone = g.collected.has(i);
      a.scale.setScalar(THREE.MathUtils.lerp(a.scale.x, gone ? 0 : 1, k));
      a.rotation.y = state.clock.elapsedTime * 1.5;
      a.position.y = 0.55 + Math.sin(state.clock.elapsedTime * 2 + i) * 0.08;
    });
    const open = g.collected.size === level.ankhs.length;
    if (door.current) {
      const mat = door.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = open ? 1.2 + Math.sin(state.clock.elapsedTime * 3) * 0.4 : 0.05;
    }
    if (open && !won.current && g.x === level.exit[0] && g.y === level.exit[1]) {
      won.current = true;
      onWin();
    }
  });

  const c = (level.size - 1) / 2;
  const gold = { color: "#ffc93c", metalness: 1, roughness: 0.2, emissive: "#a06000", emissiveIntensity: 0.7 };
  return (
    <>
      <color attach="background" args={["#1a0f08"]} />
      <fog attach="fog" args={["#1a0f08", mode === "top" ? 8 : 3, mode === "top" ? 20 : 12]} />
      <ambientLight intensity={0.35} color="#ffd9a0" />
      <directionalLight position={[5, 12, 4]} intensity={0.6} color="#ffe2b0" />
      <pointLight ref={torch} intensity={18} distance={7} color="#ff9a3c" />
      <Environment resolution={64}>
        <Lightformer intensity={1.5} color="#ffcf8a" position={[0, 5, 0]} scale={[10, 10, 1]} rotation-x={Math.PI / 2} />
        <Lightformer intensity={0.6} color="#6a8cff" position={[-5, 1, -1]} rotation-y={Math.PI / 2} scale={[20, 1, 1]} />
      </Environment>

      <mesh rotation-x={-Math.PI / 2} position={[c, 0, c]}>
        <planeGeometry args={[level.size, level.size]} />
        <meshStandardMaterial map={floorTex} roughness={0.95} />
      </mesh>
      <instancedMesh key={walls.length} ref={inst} args={[undefined, undefined, walls.length]}>
        <boxGeometry args={[1, WALL_H, 1]} />
        <meshStandardMaterial map={wallTex} roughness={0.85} />
      </instancedMesh>

      <group ref={player}>
        <mesh>
          <sphereGeometry args={[0.28, 24, 16]} />
          <meshStandardMaterial color="#1f4fd1" metalness={0.6} roughness={0.2} emissive="#0a2a90" emissiveIntensity={0.6} />
        </mesh>
        <mesh rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.32, 0.04, 8, 24]} />
          <meshStandardMaterial color="#e8b830" metalness={1} roughness={0.25} />
        </mesh>
        {/* eye of Horus marker shows facing */}
        <mesh position={[0, 0.05, -0.3]}>
          <sphereGeometry args={[0.07, 12, 8]} />
          <meshStandardMaterial color="#ffe08a" emissive="#ffb000" emissiveIntensity={1} />
        </mesh>
      </group>

      {level.ankhs.map(([x, y], i) => (
        <group key={`${level.size}-${i}`} position={[x, 0.55, y]} ref={(gr) => { ankhRefs.current[i] = gr; }}>
          <mesh position={[0, 0.18, 0]}><torusGeometry args={[0.1, 0.035, 8, 16]} /><meshStandardMaterial {...gold} /></mesh>
          <mesh position={[0, -0.08, 0]}><boxGeometry args={[0.06, 0.32, 0.06]} /><meshStandardMaterial {...gold} /></mesh>
          <mesh position={[0, 0.04, 0]}><boxGeometry args={[0.28, 0.06, 0.06]} /><meshStandardMaterial {...gold} /></mesh>
        </group>
      ))}

      <mesh ref={door} position={[level.exit[0], 0.4, level.exit[1]]} rotation-y={Math.PI / 4}>
        <coneGeometry args={[0.5, 0.8, 4]} />
        <meshStandardMaterial color="#d4a017" metalness={0.9} roughness={0.3} emissive="#ffb000" emissiveIntensity={0.05} />
      </mesh>
    </>
  );
}

function asciiMap(level: Level, g: GameState) {
  return level.grid.map((row, y) => row.map((cell, x) => {
    if (x === g.x && y === g.y) return "P";
    const ai = level.ankhs.findIndex(([ax, ay]) => ax === x && ay === y);
    if (ai >= 0 && !g.collected.has(ai)) return "A";
    if (x === level.exit[0] && y === level.exit[1]) return "X";
    return cell ? "#" : ".";
  }).join("")).join("\n");
}

const gold = "#f2c14e";
const panel: React.CSSProperties = { background: "rgba(30,18,8,0.8)", border: `1px solid ${gold}` };
const btn: React.CSSProperties = { ...panel, color: gold, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", letterSpacing: 1 };

interface Score { id: string; player_name: string; seconds: number; steps: number; mode: string }

function Leaderboard({ chamber, onClose }: { chamber: number; onClose: () => void }) {
  const [c, setC] = useState(chamber);
  const q = useQuery({
    queryKey: ["leaderboard", c],
    queryFn: async () => {
      const { data, error } = await supabase.from("leaderboard")
        .select("id, player_name, seconds, steps, mode").eq("chamber", c)
        .order("seconds").order("steps").limit(10);
      if (error) throw error;
      return data as Score[];
    },
  });
  return (
    <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(20,10,4,0.75)", zIndex: 5 }}>
      <div style={{ ...panel, padding: 24, width: "min(420px, 92vw)", background: "rgba(40,24,10,0.96)" }}>
        <h2 style={{ color: gold, letterSpacing: 3, margin: 0, textAlign: "center" }}>HALL OF PHARAOHS</h2>
        <div style={{ display: "flex", justifyContent: "center", gap: 8, margin: "12px 0" }}>
          <button style={btn} onClick={() => setC(Math.max(1, c - 1))} aria-label="Previous chamber">◀</button>
          <span style={{ alignSelf: "center" }}>Chamber {c}</span>
          <button style={btn} onClick={() => setC(c + 1)} aria-label="Next chamber">▶</button>
        </div>
        {q.isLoading ? <p style={{ textAlign: "center" }}>Reading the scrolls…</p>
          : q.isError ? <p style={{ textAlign: "center" }}>Could not load scores.</p>
          : !q.data?.length ? <p style={{ textAlign: "center", opacity: 0.8 }}>No one has escaped this chamber yet.</p>
          : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
              <tbody>
                {q.data.map((s, i) => (
                  <tr key={s.id} style={{ borderBottom: "1px solid rgba(242,193,78,0.2)" }}>
                    <td style={{ color: gold, padding: 4 }}>{i + 1}</td>
                    <td style={{ padding: 4 }}>{s.player_name}</td>
                    <td style={{ padding: 4, textAlign: "right" }}>{Math.floor(s.seconds / 60)}:{String(s.seconds % 60).padStart(2, "0")}</td>
                    <td style={{ padding: 4, textAlign: "right", opacity: 0.8 }}>{s.steps} st</td>
                    <td style={{ padding: 4, textAlign: "right", opacity: 0.6, fontSize: 12 }}>{s.mode.toUpperCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        <div style={{ textAlign: "center", marginTop: 16 }}><button style={btn} onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

const KEYS: Record<string, Dir> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};

export function MazeGame() {
  const [n, setN] = useState(0);
  const [seed, setSeed] = useState(7);
  const level = useMemo(() => makeLevel(n, seed + n * 101), [n, seed]);
  const [got, setGot] = useState(0);
  const [won, setWon] = useState(false);
  const [started, setStarted] = useState(false);
  const [time, setTime] = useState(0);
  const [mode, setMode] = useState<CamMode>("top");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const input = useRef<Input>({ move: null, turns: 0 });
  const game = useRef<GameState>({ x: level.start[0], y: level.start[1], facing: 2, collected: new Set() });
  const moves = useRef(0);
  const [moveCount, setMoveCount] = useState(0);
  const canvasEl = useRef<HTMLCanvasElement | null>(null);
  const [hint, setHint] = useState<{ loading: boolean; text?: string; error?: string } | null>(null);
  const [showBoard, setShowBoard] = useState(false);
  const [name, setName] = useState("");
  const qc = useQueryClient();

  const pressDir = (d: Dir) => {
    if (modeRef.current !== "top" && d[0] !== 0) input.current.turns += d[0];
    else input.current.move = d;
  };
  const releaseDir = () => { input.current.move = null; };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const d = KEYS[e.code];
      if (d) { e.preventDefault(); if (!(e.repeat && modeRef.current !== "top" && d[0] !== 0)) pressDir(d); }
      if (e.code === "KeyC") setMode((m) => (m === "top" ? "tp" : m === "tp" ? "fp" : "top"));
    };
    const up = (e: KeyboardEvent) => { if (KEYS[e.code]) releaseDir(); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  useEffect(() => {
    if (!started || won) return;
    const id = setInterval(() => { setTime((t) => t + 1); setMoveCount(moves.current); }, 1000);
    return () => clearInterval(id);
  }, [started, won]);

  const reset = (next: number, newSeed = seed) => {
    const l = makeLevel(next, newSeed + next * 101);
    game.current = { x: l.start[0], y: l.start[1], facing: 2, collected: new Set() };
    setN(next); setSeed(newSeed); setGot(0); setWon(false); setTime(0); moves.current = 0; setMoveCount(0); setHint(null);
  };

  const askGuide = async () => {
    const cv = canvasEl.current;
    if (!cv || hint?.loading) return;
    if (got === level.ankhs.length) { setHint({ loading: false, text: "All ankhs are yours — follow the glow to the golden pyramid." }); return; }
    setHint({ loading: true });
    const g = game.current;
    try {
      const res = await getRouteHint({ data: {
        screenshot: cv.toDataURL("image/jpeg", 0.7),
        map: asciiMap(level, g),
        position: `column ${g.x}, row ${g.y}`,
        facing: FACING_NAME[((g.facing % 4) + 4) % 4]!,
      } });
      setHint(res.ok ? { loading: false, text: res.text } : { loading: false, error: res.error });
    } catch {
      setHint({ loading: false, error: "The guide could not answer right now." });
    }
  };

  const submit = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("leaderboard").insert({
        player_name: name.trim().slice(0, 24), chamber: n + 1, seconds: Math.max(1, time), steps: Math.max(1, moveCount), mode,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["leaderboard"] }); setShowBoard(true); },
  });

  const pad = (d: Dir) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); pressDir(d); },
    onPointerUp: releaseDir,
    onPointerLeave: releaseDir,
  });
  const fmt = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
  const modeLabel = { top: "Top view", tp: "Third person", fp: "First person" };

  return (
    <div style={{ position: "fixed", inset: 0, background: "#1a0f08", fontFamily: "Georgia, 'Times New Roman', serif", color: "#f6e3b4" }}>
      <Canvas camera={{ position: [1, 8, 6], fov: 60 }} dpr={[1, 2]} gl={{ preserveDrawingBuffer: true }}
        onCreated={({ gl }) => { canvasEl.current = gl.domElement; }}>
        <Scene key={`${n}-${seed}`} level={level} mode={mode} game={game} input={input} moves={moves}
          onCollect={setGot} onWin={() => { setWon(true); setMoveCount(moves.current); submit.reset(); }} />
      </Canvas>

      <div style={{ position: "absolute", top: 16, left: 16, right: 16, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ ...panel, padding: "8px 16px", letterSpacing: 2 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>CHAMBER</div>
            <div style={{ fontSize: 22, color: gold }}>{["I", "II", "III", "IV", "V", "VI", "VII"][n] ?? n + 1}</div>
          </div>
          <div role="group" aria-label="Camera mode" style={{ display: "flex" }}>
            {(["top", "tp", "fp"] as CamMode[]).map((m) => (
              <button key={m} style={{ ...btn, background: mode === m ? gold : panel.background, color: mode === m ? "#2a1606" : gold }}
                onClick={() => setMode(m)} aria-pressed={mode === m} title={modeLabel[m]}>{m === "top" ? "TOP" : m.toUpperCase()}</button>
            ))}
          </div>
          <button style={btn} onClick={() => setShowBoard(true)}>🏆 Leaderboard</button>
        </div>
        <div style={{ ...panel, padding: "8px 16px", textAlign: "right" }}>
          <div style={{ fontSize: 20, color: gold }}>☥ {got} / {level.ankhs.length}</div>
          <div style={{ fontSize: 13, opacity: 0.8 }}>⏳ {fmt} · {moveCount} steps</div>
        </div>
      </div>

      {started && !won && (
        <div style={{ position: "absolute", left: 16, bottom: 20, maxWidth: 360, display: "grid", gap: 8 }}>
          <button style={{ ...btn, padding: "10px 14px", justifySelf: "start" }} onClick={askGuide} disabled={hint?.loading}>
            𓂀 {hint?.loading ? "The guide is looking…" : "Ask the spirit guide"}
          </button>
          {hint && !hint.loading && (
            <div style={{ ...panel, padding: 12, fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
              {hint.error ?? hint.text}
              <div><button onClick={() => setHint(null)} style={{ background: "none", border: "none", color: gold, cursor: "pointer", padding: 0, marginTop: 6 }}>Dismiss</button></div>
            </div>
          )}
          <div style={{ fontSize: 12, opacity: 0.7 }}>
            {mode === "top" ? "Arrows / WASD move" : "▲▼ move · ◀▶ turn"} · C switches camera ·{" "}
            {got < level.ankhs.length ? "collect every ankh" : "reach the golden pyramid!"}
          </div>
        </div>
      )}

      <div style={{ position: "absolute", right: 20, bottom: 30, display: "grid", gridTemplateColumns: "repeat(3, 52px)", gap: 6, touchAction: "none" }}>
        {([["", null], ["▲", [0, -1]], ["", null], ["◀", [-1, 0]], ["▼", [0, 1]], ["▶", [1, 0]]] as [string, Dir | null][]).map(([l, d], i) =>
          d ? <button key={i} aria-label={l} {...pad(d)} style={{ ...btn, height: 52, fontSize: 20, borderRadius: 6, padding: 0 }}>{l}</button> : <span key={i} />,
        )}
      </div>

      {(!started || won) && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(20,10,4,0.7)" }}>
          <div style={{ textAlign: "center", width: "min(440px, 92vw)", padding: 32, border: `2px solid ${gold}`, background: "rgba(40,24,10,0.92)" }}>
            <div style={{ fontSize: 40, color: gold }}>𓂀</div>
            <h1 style={{ fontSize: 32, color: gold, letterSpacing: 4, margin: "8px 0" }}>{won ? "CHAMBER ESCAPED" : "TOMB OF ANUBIS"}</h1>
            <p style={{ opacity: 0.85, lineHeight: 1.5 }}>
              {won
                ? `You found all ${level.ankhs.length} ankhs in ${fmt} and ${moveCount} steps.`
                : "Lost in the pharaoh's tomb. Gather every sacred ankh, then reach the golden pyramid to escape. Switch between top, third-person and first-person views, and ask the spirit guide when lost."}
            </p>
            {won && (
              submit.isSuccess ? <p style={{ color: gold }}>Your name is carved into the Hall of Pharaohs.</p> : (
                <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) submit.mutate(); }} style={{ display: "flex", gap: 6, justifyContent: "center", marginBottom: 8 }}>
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="Your name" aria-label="Your name"
                    style={{ ...panel, color: "#f6e3b4", padding: "8px 10px", fontFamily: "inherit", minWidth: 0 }} />
                  <button type="submit" style={btn} disabled={!name.trim() || submit.isPending}>{submit.isPending ? "Saving…" : "Save score"}</button>
                </form>
              )
            )}
            {submit.isError && <p style={{ color: "#ff9a7a", fontSize: 13 }}>Could not save your score. Try again.</p>}
            <button onClick={() => { if (won) reset(n + 1); setStarted(true); }}
              style={{ marginTop: 12, padding: "12px 28px", background: gold, color: "#2a1606", border: "none", fontSize: 18, letterSpacing: 2, cursor: "pointer", fontFamily: "inherit" }}>
              {won ? "NEXT CHAMBER" : "ENTER THE TOMB"}
            </button>
            <div style={{ display: "flex", gap: 16, justifyContent: "center", marginTop: 10 }}>
              {won && <button onClick={() => reset(n, seed + 1)} style={{ background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer" }}>Replay a new maze</button>}
              <button onClick={() => setShowBoard(true)} style={{ background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer" }}>Leaderboard</button>
            </div>
          </div>
        </div>
      )}

      {showBoard && <Leaderboard chamber={n + 1} onClose={() => setShowBoard(false)} />}
    </div>
  );
}
