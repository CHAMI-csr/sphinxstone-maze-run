import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { canMove, makeLevel, type Level } from "./maze";

const MOVE_SPEED = 12; // smoothing rate toward target cell
const WALL_H = 1.4;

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

function Scene({ level, onCollect, onWin, inputRef, moves }: {
  level: Level;
  onCollect: (i: number) => void;
  onWin: () => void;
  inputRef: React.MutableRefObject<Dir | null>;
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

  const pos = useRef({ x: level.start[0], y: level.start[1] });
  const player = useRef<THREE.Group>(null);
  const torch = useRef<THREE.PointLight>(null);
  const collected = useRef<Set<number>>(new Set());
  const ankhRefs = useRef<(THREE.Group | null)[]>([]);
  const door = useRef<THREE.Mesh>(null);
  const won = useRef(false);
  const { camera, gl } = useThree();

  useEffect(() => {
    pos.current = { x: level.start[0], y: level.start[1] };
    collected.current = new Set();
    won.current = false;
    player.current?.position.set(level.start[0], 0.35, level.start[1]);
    gl.domElement.parentElement?.setAttribute("data-scene-ready", "true");
  }, [level, gl]);

  useFrame((state, raw) => {
    const dt = Math.min(raw, 0.05);
    const p = player.current;
    if (!p) return;
    // input: one cell at a time, only once near the target
    const d = inputRef.current;
    const near = Math.abs(p.position.x - pos.current.x) + Math.abs(p.position.z - pos.current.y) < 0.15;
    if (d && near && !won.current) {
      const nx = pos.current.x + d[0], ny = pos.current.y + d[1];
      if (canMove(level, nx, ny)) { pos.current = { x: nx, y: ny }; moves.current++; }
    }
    const k = 1 - Math.exp(-MOVE_SPEED * dt);
    p.position.x += (pos.current.x - p.position.x) * k;
    p.position.z += (pos.current.y - p.position.z) * k;
    p.position.y = 0.35 + Math.sin(state.clock.elapsedTime * 4) * 0.04;
    p.rotation.y += dt * 1.5;
    torch.current?.position.set(p.position.x, 1.6, p.position.z);
    camera.position.lerp(new THREE.Vector3(p.position.x, 7.5, p.position.z + 5), k * 0.5);
    camera.lookAt(p.position.x, 0, p.position.z - 0.5);

    level.ankhs.forEach(([ax, ay], i) => {
      const g = ankhRefs.current[i];
      if (!g) return;
      if (!collected.current.has(i) && ax === pos.current.x && ay === pos.current.y) {
        collected.current.add(i);
        onCollect(collected.current.size);
      }
      const gone = collected.current.has(i);
      g.scale.setScalar(THREE.MathUtils.lerp(g.scale.x, gone ? 0 : 1, k));
      g.rotation.y = state.clock.elapsedTime * 1.5;
      g.position.y = 0.55 + Math.sin(state.clock.elapsedTime * 2 + i) * 0.08;
    });
    const open = collected.current.size === level.ankhs.length;
    if (door.current) {
      const mat = door.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = open ? 1.2 + Math.sin(state.clock.elapsedTime * 3) * 0.4 : 0.05;
    }
    if (open && !won.current && pos.current.x === level.exit[0] && pos.current.y === level.exit[1]) {
      won.current = true;
      onWin();
    }
  });

  const c = (level.size - 1) / 2;
  return (
    <>
      <color attach="background" args={["#1a0f08"]} />
      <fog attach="fog" args={["#1a0f08", 8, 20]} />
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

      {/* player: lapis scarab orb */}
      <group ref={player}>
        <mesh>
          <sphereGeometry args={[0.28, 24, 16]} />
          <meshStandardMaterial color="#1f4fd1" metalness={0.6} roughness={0.2} emissive="#0a2a90" emissiveIntensity={0.6} />
        </mesh>
        <mesh rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.32, 0.04, 8, 24]} />
          <meshStandardMaterial color="#e8b830" metalness={1} roughness={0.25} />
        </mesh>
      </group>

      {level.ankhs.map(([x, y], i) => (
        <group key={`${level.size}-${i}`} position={[x, 0.55, y]} ref={(g) => { ankhRefs.current[i] = g; }}>
          <mesh position={[0, 0.18, 0]}>
            <torusGeometry args={[0.1, 0.035, 8, 16]} />
            <meshStandardMaterial color="#ffc93c" metalness={1} roughness={0.2} emissive="#a06000" emissiveIntensity={0.7} />
          </mesh>
          <mesh position={[0, -0.08, 0]}>
            <boxGeometry args={[0.06, 0.32, 0.06]} />
            <meshStandardMaterial color="#ffc93c" metalness={1} roughness={0.2} emissive="#a06000" emissiveIntensity={0.7} />
          </mesh>
          <mesh position={[0, 0.04, 0]}>
            <boxGeometry args={[0.28, 0.06, 0.06]} />
            <meshStandardMaterial color="#ffc93c" metalness={1} roughness={0.2} emissive="#a06000" emissiveIntensity={0.7} />
          </mesh>
        </group>
      ))}

      {/* exit: golden pyramid */}
      <mesh ref={door} position={[level.exit[0], 0.4, level.exit[1]]} rotation-y={Math.PI / 4}>
        <coneGeometry args={[0.5, 0.8, 4]} />
        <meshStandardMaterial color="#d4a017" metalness={0.9} roughness={0.3} emissive="#ffb000" emissiveIntensity={0.05} />
      </mesh>
    </>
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
  const inputRef = useRef<Dir | null>(null);
  const moves = useRef(0);
  const [moveCount, setMoveCount] = useState(0);

  useEffect(() => {
    const down = (e: KeyboardEvent) => { const d = KEYS[e.code]; if (d) { inputRef.current = d; e.preventDefault(); } };
    const up = (e: KeyboardEvent) => { const d = KEYS[e.code]; if (d && inputRef.current === d) inputRef.current = null; };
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
    setN(next); setSeed(newSeed); setGot(0); setWon(false); setTime(0); moves.current = 0; setMoveCount(0);
  };

  const pad = (d: Dir) => ({
    onPointerDown: () => { inputRef.current = d; },
    onPointerUp: () => { inputRef.current = null; },
    onPointerLeave: () => { inputRef.current = null; },
  });
  const fmt = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
  const gold = "#f2c14e";

  return (
    <div style={{ position: "fixed", inset: 0, background: "#1a0f08", fontFamily: "Georgia, 'Times New Roman', serif", color: "#f6e3b4" }}>
      <Canvas camera={{ position: [1, 8, 6], fov: 50 }} dpr={[1, 2]}>
        <Scene key={`${n}-${seed}`} level={level} inputRef={inputRef} moves={moves}
          onCollect={setGot} onWin={() => { setWon(true); setMoveCount(moves.current); }} />
      </Canvas>

      <div style={{ position: "absolute", top: 16, left: 16, right: 16, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, pointerEvents: "none" }}>
        <div style={{ background: "rgba(30,18,8,0.75)", border: `1px solid ${gold}`, padding: "8px 16px", letterSpacing: 2 }}>
          <div style={{ fontSize: 12, opacity: 0.7 }}>CHAMBER</div>
          <div style={{ fontSize: 22, color: gold }}>{["I", "II", "III", "IV", "V", "VI", "VII"][n] ?? n + 1}</div>
        </div>
        <div style={{ background: "rgba(30,18,8,0.75)", border: `1px solid ${gold}`, padding: "8px 16px", textAlign: "right" }}>
          <div style={{ fontSize: 20, color: gold }}>☥ {got} / {level.ankhs.length}</div>
          <div style={{ fontSize: 13, opacity: 0.8 }}>⏳ {fmt} · {moveCount} steps</div>
        </div>
      </div>

      {started && !won && (
        <div style={{ position: "absolute", bottom: 20, left: "50%", transform: "translateX(-50%)", fontSize: 13, opacity: 0.75, textAlign: "center" }}>
          {got < level.ankhs.length ? "Collect every ankh to awaken the golden pyramid" : "The pyramid awakens — reach it to escape!"}
        </div>
      )}

      <div style={{ position: "absolute", right: 20, bottom: 50, display: "grid", gridTemplateColumns: "repeat(3, 52px)", gap: 6, touchAction: "none" }}>
        {([["", null], ["▲", [0, -1]], ["", null], ["◀", [-1, 0]], ["▼", [0, 1]], ["▶", [1, 0]]] as [string, Dir | null][]).map(([l, d], i) =>
          d ? <button key={i} aria-label={l} {...pad(d)} style={{ height: 52, background: "rgba(30,18,8,0.8)", border: `1px solid ${gold}`, color: gold, fontSize: 20, borderRadius: 6 }}>{l}</button> : <span key={i} />,
        )}
      </div>

      {(!started || won) && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(20,10,4,0.7)" }}>
          <div style={{ textAlign: "center", maxWidth: 440, padding: 32, border: `2px solid ${gold}`, background: "rgba(40,24,10,0.92)" }}>
            <div style={{ fontSize: 40, color: gold }}>𓂀</div>
            <h1 style={{ fontSize: 34, color: gold, letterSpacing: 4, margin: "8px 0" }}>
              {won ? "CHAMBER ESCAPED" : "TOMB OF ANUBIS"}
            </h1>
            <p style={{ opacity: 0.85, lineHeight: 1.5 }}>
              {won
                ? `You found all ${level.ankhs.length} ankhs in ${fmt} and ${moveCount} steps.`
                : "Lost in the pharaoh's tomb. Gather every sacred ankh, then reach the golden pyramid to escape. Use arrow keys / WASD or the on-screen pad."}
            </p>
            <button
              onClick={() => { if (won) reset(n + 1); setStarted(true); }}
              style={{ marginTop: 16, padding: "12px 28px", background: gold, color: "#2a1606", border: "none", fontSize: 18, letterSpacing: 2, cursor: "pointer" }}
            >
              {won ? "NEXT CHAMBER" : "ENTER THE TOMB"}
            </button>
            {won && (
              <div><button onClick={() => reset(n, seed + 1)} style={{ marginTop: 10, background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer" }}>Replay a new maze</button></div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
