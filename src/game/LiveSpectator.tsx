import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { enemyKindFor, makeLevel } from "./maze";
import type { LivePlayerState } from "./MazeGame";

function createEgyptStoneTexture(kind: "wall" | "floor") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d");
  if (!context) return new THREE.CanvasTexture(canvas);

  context.fillStyle = kind === "wall" ? "#c99a5b" : "#d8b47a";
  context.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const shade = Math.random() > 0.5 ? "rgba(255,228,165,0.11)" : "rgba(85,43,18,0.09)";
    context.fillStyle = shade;
    context.fillRect(
      Math.random() * 256,
      Math.random() * 256,
      1 + Math.random() * 3,
      1 + Math.random() * 2,
    );
  }

  if (kind === "wall") {
    context.strokeStyle = "rgba(92,48,22,0.45)";
    context.lineWidth = 5;
    context.strokeRect(10, 12, 236, 232);
    context.strokeStyle = "rgba(241,190,92,0.8)";
    context.lineWidth = 3;
    context.strokeRect(18, 20, 220, 216);
    context.strokeStyle = "rgba(91,45,20,0.72)";
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(25, 68);
    context.lineTo(231, 68);
    context.moveTo(25, 205);
    context.lineTo(231, 205);
    context.stroke();
    context.fillStyle = "rgba(137,72,27,0.72)";
    context.beginPath();
    context.arc(128, 112, 18, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "rgba(137,72,27,0.72)";
    context.lineWidth = 5;
    for (let i = 0; i < 7; i++) {
      const y = 89 + i * 7;
      context.beginPath();
      context.moveTo(50, y);
      context.lineTo(90 + (i % 2) * 8, y);
      context.moveTo(166 - (i % 2) * 8, y);
      context.lineTo(206, y);
      context.stroke();
    }
    context.beginPath();
    context.moveTo(53, 154);
    context.lineTo(53, 187);
    context.lineTo(72, 174);
    context.lineTo(91, 187);
    context.lineTo(91, 154);
    context.moveTo(165, 154);
    context.lineTo(165, 187);
    context.lineTo(184, 174);
    context.lineTo(203, 187);
    context.lineTo(203, 154);
    context.stroke();
  } else {
    context.strokeStyle = "rgba(104,63,31,0.45)";
    context.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      const p = i * 64;
      context.beginPath();
      context.moveTo(p, 0);
      context.lineTo(p, 256);
      context.moveTo(0, p);
      context.lineTo(256, p);
      context.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function TopDownCamera({ size }: { size: number }) {
  const { camera } = useThree();
  useEffect(() => {
    const center = (size - 1) / 2;
    const fov = 42;
    const distance = (size / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2))) * 1.14;
    camera.position.set(center, distance, center);
    camera.up.set(0, 0, -1);
    camera.lookAt(center, 0, center);
    camera.near = 0.1;
    camera.far = size * 5;
    if (camera instanceof THREE.PerspectiveCamera) camera.fov = fov;
    camera.updateProjectionMatrix();
  }, [camera, size]);

  return null;
}

function SpectatorScene({ player }: { player: LivePlayerState }) {
  const level = useMemo(
    () => makeLevel(player.chamberIndex, player.seed + player.chamberIndex * 101),
    [player.chamberIndex, player.seed],
  );
  const wallRef = useRef<THREE.InstancedMesh>(null);
  const wallCapRef = useRef<THREE.InstancedMesh>(null);
  const playerRef = useRef<THREE.Group>(null);
  const avatarTarget = useMemo(() => new THREE.Vector3(), []);
  const wallTexture = useMemo(() => createEgyptStoneTexture("wall"), []);
  const floorTexture = useMemo(() => createEgyptStoneTexture("floor"), []);
  const walls = useMemo(
    () => level.grid.flatMap((row, y) => row.flatMap((cell, x) => (cell ? [[x, y] as const] : []))),
    [level],
  );

  useEffect(() => {
    const matrix = new THREE.Matrix4();
    walls.forEach(([x, y], index) => {
      matrix.makeTranslation(x, 0.82, y);
      wallRef.current?.setMatrixAt(index, matrix);
      matrix.makeTranslation(x, 1.69, y);
      wallCapRef.current?.setMatrixAt(index, matrix);
    });
    if (wallRef.current) wallRef.current.instanceMatrix.needsUpdate = true;
    if (wallCapRef.current) wallCapRef.current.instanceMatrix.needsUpdate = true;
  }, [walls]);

  useEffect(
    () => () => {
      wallTexture.dispose();
      floorTexture.dispose();
    },
    [wallTexture, floorTexture],
  );

  useFrame((_, dt) => {
    const avatar = playerRef.current;
    if (!avatar) return;
    avatarTarget.set(player.x, 0, player.y);
    avatar.position.lerp(avatarTarget, 1 - Math.exp(-12 * dt));
    avatar.rotation.y +=
      (player.facing * (Math.PI / 2) - avatar.rotation.y) * (1 - Math.exp(-10 * dt));
  });

  return (
    <>
      <color attach="background" args={[level.theme.fogColor]} />
      <fog attach="fog" args={[level.theme.fogColor, level.size * 0.8, level.size * 2.4]} />
      <ambientLight intensity={0.72} color="#ffcf90" />
      <hemisphereLight args={["#b98854", "#190d05", 0.65]} />
      <directionalLight position={[4, 15, 3]} intensity={2.6} castShadow />
      <TopDownCamera size={level.size} />

      <mesh
        rotation-x={-Math.PI / 2}
        position={[(level.size - 1) / 2, -0.03, (level.size - 1) / 2]}
      >
        <planeGeometry args={[level.size, level.size]} />
        <meshStandardMaterial map={floorTexture} color={level.theme.floorTint} roughness={0.94} />
      </mesh>
      <instancedMesh
        ref={wallRef}
        args={[undefined, undefined, walls.length]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1.65, 1]} />
        <meshStandardMaterial map={wallTexture} color={level.theme.wallTint} roughness={0.88} />
      </instancedMesh>
      <instancedMesh ref={wallCapRef} args={[undefined, undefined, walls.length]} castShadow>
        <boxGeometry args={[1.04, 0.12, 1.04]} />
        <meshStandardMaterial color="#8d4c25" metalness={0.28} roughness={0.7} />
      </instancedMesh>

      {level.traps.map((trap, index) => (
        <mesh key={`trap-${index}`} rotation-x={-Math.PI / 2} position={[trap.x, 0.015, trap.y]}>
          <circleGeometry args={[0.36, 4]} />
          <meshStandardMaterial color="#a92718" metalness={0.3} />
        </mesh>
      ))}
      <group position={[level.stoneGate[0], 0, level.stoneGate[1]]}>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.025, 0]}>
          <circleGeometry args={[0.47, 12]} />
          <meshStandardMaterial
            color={player.gateOpen ? "#164c3d" : "#542915"}
            emissive={player.gateOpen ? "#00a878" : "#8a3b08"}
            emissiveIntensity={player.gateOpen ? 0.8 : 0.55}
            metalness={0.55}
            roughness={0.4}
          />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.045, 0]}>
          <ringGeometry args={[0.36, 0.44, 12]} />
          <meshStandardMaterial
            color={player.gateOpen ? "#63e6be" : "#ffd45c"}
            emissive={player.gateOpen ? "#00a878" : "#b66a0b"}
            emissiveIntensity={1.2}
            metalness={0.8}
            roughness={0.25}
          />
        </mesh>
        {!player.gateOpen && (
          <group position={[0, 0.82, 0]}>
            <mesh castShadow>
              <boxGeometry args={[0.76, 1.65, 0.76]} />
              <meshStandardMaterial color="#9a5b2e" map={wallTexture} roughness={0.76} />
            </mesh>
            <mesh position={[0, 0.83, 0]} rotation-x={Math.PI / 2}>
              <torusGeometry args={[0.26, 0.055, 8, 20]} />
              <meshStandardMaterial
                color="#ffe27a"
                metalness={0.85}
                roughness={0.28}
                emissive="#bd7900"
                emissiveIntensity={0.9}
              />
            </mesh>
          </group>
        )}
      </group>
      {!player.hasKey && (
        <group position={[level.scarabKey[0], 0.45, level.scarabKey[1]]}>
          <mesh rotation-x={Math.PI / 2}>
            <torusGeometry args={[0.24, 0.06, 10, 20]} />
            <meshStandardMaterial
              color="#19c7ce"
              metalness={0.82}
              emissive="#087780"
              emissiveIntensity={0.8}
            />
          </mesh>
          <pointLight color="#14d5dc" intensity={1.4} distance={3} />
        </group>
      )}
      {!player.hasShield && (
        <mesh
          position={[level.shieldAmulet[0], 0.18, level.shieldAmulet[1]]}
          rotation-x={Math.PI / 2}
        >
          <cylinderGeometry args={[0.18, 0.18, 0.08, 8]} />
          <meshStandardMaterial
            color="#f2c14e"
            metalness={0.88}
            emissive="#8d5100"
            emissiveIntensity={0.45}
          />
        </mesh>
      )}
      {level.oilJars.map(([x, y], index) =>
        player.collectedOil.includes(index) ? null : (
          <mesh key={`oil-${index}`} position={[x, 0.23, y]}>
            <cylinderGeometry args={[0.13, 0.1, 0.42, 8]} />
            <meshStandardMaterial color="#a75b2d" roughness={0.82} />
          </mesh>
        ),
      )}
      <group position={[level.exit[0], 0.03, level.exit[1]]}>
        <mesh rotation-x={-Math.PI / 2}>
          <torusGeometry args={[0.42, 0.06, 8, 24]} />
          <meshStandardMaterial color="#e6b83e" metalness={0.82} emissive="#684000" />
        </mesh>
        <pointLight color="#ffbb44" intensity={0.8} distance={3} />
      </group>
      {level.ankhs.map(([x, y], index) =>
        player.collectedAnkhs.includes(index) ? null : (
          <mesh key={`ankh-${index}`} position={[x, 0.55, y]} rotation-y={Math.PI / 4}>
            <torusGeometry args={[0.2, 0.055, 8, 12]} />
            <meshStandardMaterial color="#ffd24c" emissive="#ad6500" emissiveIntensity={0.6} />
          </mesh>
        ),
      )}
      {level.enemies.map((_, index) => {
        const position = player.enemies[index] ?? level.enemies[index]!;
        const kind = enemyKindFor(level.chamberNumber, index);
        const color = kind === "wraith" ? "#29c7c0" : kind === "sentinel" ? "#ff9a3c" : "#d64075";
        return (
          <mesh key={`enemy-${index}`} position={[position[0], 0.48, position[1]]}>
            <sphereGeometry args={[kind === "sentinel" ? 0.36 : 0.3, 10, 8]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.8} />
          </mesh>
        );
      })}

      <group ref={playerRef}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <cylinderGeometry args={[0.25, 0.34, 0.72, 8]} />
          <meshStandardMaterial color="#197b84" roughness={0.78} />
        </mesh>
        <mesh position={[0, 1.0, 0]} castShadow>
          <sphereGeometry args={[0.2, 12, 10]} />
          <meshStandardMaterial color="#d39b6c" roughness={0.8} />
        </mesh>
        <mesh position={[0, 1.17, 0]} castShadow>
          <cylinderGeometry args={[0.22, 0.16, 0.12, 8]} />
          <meshStandardMaterial color="#e9b936" metalness={0.72} roughness={0.3} />
        </mesh>
        <pointLight position={[0.22, 0.6, -0.18]} color="#ff9a3c" intensity={3} distance={5} />
      </group>
    </>
  );
}

export function LiveSpectator({ player }: { player: LivePlayerState }) {
  const level = useMemo(
    () => makeLevel(player.chamberIndex, player.seed + player.chamberIndex * 101),
    [player.chamberIndex, player.seed],
  );

  return (
    <div
      style={{
        position: "relative",
        height: "min(62vh, 620px)",
        minHeight: 320,
        background: level.theme.fogColor,
      }}
    >
      <Canvas shadows camera={{ position: [0, 3, 4], fov: 62 }} dpr={[1, 1.5]}>
        <SpectatorScene player={player} />
      </Canvas>
      <div
        style={{
          position: "absolute",
          top: 14,
          left: 14,
          padding: "7px 10px",
          color: "#f2c14e",
          background: "rgba(15,8,3,0.82)",
          border: "1px solid rgba(242,193,78,0.7)",
          fontSize: 11,
          letterSpacing: 1,
          pointerEvents: "none",
        }}
      >
        FULL MAP · TOP-DOWN VIEW
      </div>
      <div
        style={{
          position: "absolute",
          top: 14,
          right: 14,
          padding: "7px 10px",
          color: player.gateOpen ? "#63e6be" : "#ffd45c",
          background: "rgba(15,8,3,0.82)",
          border: `1px solid ${player.gateOpen ? "#63e6be" : "#ffd45c"}`,
          fontSize: 11,
          letterSpacing: 1,
          pointerEvents: "none",
        }}
      >
        {player.gateOpen ? "● STONE GATE OPEN" : "● STONE GATE SEALED"}
      </div>
      <div
        style={{
          position: "absolute",
          left: 14,
          bottom: 14,
          padding: "8px 12px",
          color: "#fff1c2",
          background: "rgba(15,8,3,0.82)",
          border: "1px solid rgba(242,193,78,0.7)",
          fontSize: 12,
          pointerEvents: "none",
        }}
      >
        LIVE · {player.name} · CHAMBER {level.chamberNumber} · {player.hearts} LIVES · TORCH{" "}
        {Math.round(player.torchOil)}% · {player.stepCount} STEPS
      </div>
    </div>
  );
}
