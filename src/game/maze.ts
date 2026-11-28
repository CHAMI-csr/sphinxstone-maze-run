// Pure maze rules: no React, no three.js. Keeps logic testable.
export type Cell = 0 | 1; // 0 floor, 1 wall
export type EnemyKind = "stalker" | "wraith" | "sentinel";

export function enemyKindFor(chamberNumber: number, enemyIndex: number): EnemyKind {
  if (chamberNumber >= 8 && enemyIndex >= 2) return "sentinel";
  if (chamberNumber >= 4 && enemyIndex >= 1) return "wraith";
  return "stalker";
}

export interface Trap {
  x: number;
  y: number;
  type: "spike" | "dart";
}

export interface ChamberTheme {
  name: string;
  wallTint: string;
  floorTint: string;
  fogColor: string;
  accentColor: string;
}

export interface Level {
  size: number;
  grid: Cell[][];
  start: [number, number];
  exit: [number, number];
  ankhs: [number, number][];
  scarabKey: [number, number];
  stoneGate: [number, number];
  traps: Trap[];
  fallingTraps: [number, number][];
  oilJars: [number, number][];
  spiritBooks: [number, number][];
  shieldAmulet: [number, number];
  enemyStart: [number, number];
  enemies: [number, number][];
  braziers: [number, number][];
  estimatedSeconds: number;
  chamberNumber: number;
  chamberName: string;
  chaseRange: number;
  theme: ChamberTheme;
}

const CHAMBER_THEMES: ChamberTheme[] = [
  {
    name: "Hall of Awakening Sands",
    wallTint: "#c99a5b",
    floorTint: "#d8b47a",
    fogColor: "#0e0703",
    accentColor: "#ff8e36",
  },
  {
    name: "Corridor of the Scarab",
    wallTint: "#bf8c4c",
    floorTint: "#cda466",
    fogColor: "#100703",
    accentColor: "#ff9b42",
  },
  {
    name: "Vault of Whispering Stone",
    wallTint: "#b2824b",
    floorTint: "#bd9562",
    fogColor: "#0c0705",
    accentColor: "#ff7b29",
  },
  {
    name: "Crypt of Crimson Dust",
    wallTint: "#a96d49",
    floorTint: "#b67e59",
    fogColor: "#130605",
    accentColor: "#ff6633",
  },
  {
    name: "Sanctum of Eternal Echoes",
    wallTint: "#997856",
    floorTint: "#a88a67",
    fogColor: "#0a0706",
    accentColor: "#ffaa44",
  },
  {
    name: "Labyrinth of Obsidian",
    wallTint: "#7b6c61",
    floorTint: "#8c7b6e",
    fogColor: "#070608",
    accentColor: "#ff8533",
  },
  {
    name: "Gallery of Fallen Priests",
    wallTint: "#8f674a",
    floorTint: "#9c785b",
    fogColor: "#0d0604",
    accentColor: "#ff6e2e",
  },
  {
    name: "Catacombs of Set",
    wallTint: "#735a4b",
    floorTint: "#816a5a",
    fogColor: "#090507",
    accentColor: "#ff5722",
  },
  {
    name: "Chamber of the Solar Eclipse",
    wallTint: "#695c57",
    floorTint: "#776b64",
    fogColor: "#060609",
    accentColor: "#ffb74d",
  },
  {
    name: "Deep Tomb of Shadows",
    wallTint: "#5a4d48",
    floorTint: "#695b55",
    fogColor: "#050407",
    accentColor: "#ff4d2e",
  },
  {
    name: "Throne Hall of Anubis",
    wallTint: "#57433c",
    floorTint: "#675148",
    fogColor: "#080305",
    accentColor: "#ff3d2e",
  },
  {
    name: "Abyssal Pyramid Core",
    wallTint: "#4a3b38",
    floorTint: "#594844",
    fogColor: "#040306",
    accentColor: "#ff9100",
  },
];

export function toRoman(num: number): string {
  if (num <= 0) return "I";
  const numerals: [number, string][] = [
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let n = Math.floor(num);
  let out = "";
  for (const [val, sym] of numerals) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function makeLevel(n: number, seed: number): Level {
  const safeN = Math.max(0, Math.floor(n));
  // Smooth progressive sizing: grows rapidly early, then scales reasonably so high levels stay playable
  const cells = 4 + Math.min(safeN, 6) * 2 + Math.max(0, safeN - 6);
  const size = cells * 2 + 1;
  const rand = rng(seed);
  const grid: Cell[][] = Array.from({ length: size }, () => Array<Cell>(size).fill(1));
  const stack: [number, number][] = [[0, 0]];
  const seen = new Set<string>(["0,0"]);
  grid[1]![1] = 0;

  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1]!;
    const dirs = (
      [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const
    ).filter(([dx, dy]) => {
      const nx = cx + dx;
      const ny = cy + dy;
      return nx >= 0 && ny >= 0 && nx < cells && ny < cells && !seen.has(`${nx},${ny}`);
    });
    if (!dirs.length) {
      stack.pop();
      continue;
    }
    const [dx, dy] = dirs[Math.floor(rand() * dirs.length)]!;
    const nx = cx + dx;
    const ny = cy + dy;
    grid[cy * 2 + 1 + dy]![cx * 2 + 1 + dx] = 0;
    grid[ny * 2 + 1]![nx * 2 + 1] = 0;
    seen.add(`${nx},${ny}`);
    stack.push([nx, ny]);
  }

  const exit: [number, number] = [size - 2, size - 2];
  const start: [number, number] = [1, 1];

  // Add subtle tactical loops in deeper chambers (far from exit) so players can outmaneuver multiple shadows
  const extraLoops = Math.min(safeN, 6);
  for (let i = 0; i < extraLoops; i++) {
    const wx = 2 + Math.floor(rand() * Math.max(1, size - 5));
    const wy = 2 + Math.floor(rand() * Math.max(1, size - 5));
    const nearExit = Math.abs(wx - exit[0]) + Math.abs(wy - exit[1]) <= 2;
    if (nearExit || grid[wy]?.[wx] !== 1) continue;
    const horiz =
      grid[wy]?.[wx - 1] === 0 &&
      grid[wy]?.[wx + 1] === 0 &&
      grid[wy - 1]?.[wx] === 1 &&
      grid[wy + 1]?.[wx] === 1;
    const vert =
      grid[wy - 1]?.[wx] === 0 &&
      grid[wy + 1]?.[wx] === 0 &&
      grid[wy]?.[wx - 1] === 1 &&
      grid[wy]?.[wx + 1] === 1;
    if (horiz || vert) {
      grid[wy]![wx] = 0;
    }
  }

  // Find gate tile leading directly into the exit
  const exitNeighbors: [number, number][] = [
    [exit[0] - 1, exit[1]],
    [exit[0], exit[1] - 1],
  ];
  // Find the shortest route to the exit without stepping onto the exit itself.
  // The gate belongs on that route so it can never spawn off to a side passage.
  const distancesFromStart = new Map<string, number>([[`${start[0]},${start[1]}`, 0]]);
  const distanceQueue: [number, number][] = [start];
  for (let cursor = 0; cursor < distanceQueue.length; cursor++) {
    const [x, y] = distanceQueue[cursor]!;
    const nextDistance = distancesFromStart.get(`${x},${y}`)! + 1;
    const neighbors: [number, number][] = [
      [x, y - 1],
      [x + 1, y],
      [x, y + 1],
      [x - 1, y],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx === exit[0] && ny === exit[1]) continue;
      const key = `${nx},${ny}`;
      if (grid[ny]?.[nx] !== 0 || distancesFromStart.has(key)) continue;
      distancesFromStart.set(key, nextDistance);
      distanceQueue.push([nx, ny]);
    }
  }
  const validGateTiles = exitNeighbors
    .filter(([gx, gy]) => grid[gy]?.[gx] === 0 && distancesFromStart.has(`${gx},${gy}`))
    .sort(
      ([ax, ay], [bx, by]) =>
        distancesFromStart.get(`${ax},${ay}`)! - distancesFromStart.get(`${bx},${by}`)!,
    );
  const stoneGate: [number, number] =
    validGateTiles.length > 0 ? validGateTiles[0]! : [exit[0] - 1, exit[1]];

  // The exit must have exactly one entrance, so the player cannot see or use an ungated side passage.
  for (const [gx, gy] of exitNeighbors) {
    const isChosenGate = gx === stoneGate[0] && gy === stoneGate[1];
    if (!isChosenGate && grid[gy]?.[gx] === 0) grid[gy]![gx] = 1;
  }

  // Collect walkable floors after sealing the alternate entrance to the exit.
  const allFloors: [number, number][] = [];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (grid[y]![x] === 0) allFloors.push([x, y]);
    }
  }

  const occupied = new Set<string>([
    `${start[0]},${start[1]}`,
    `${exit[0]},${exit[1]}`,
    `${stoneGate[0]},${stoneGate[1]}`,
  ]);

  // Compute reachable tiles from start when gate is locked so key/ankhs/enemies are never trapped behind the gate
  const baseLevelForReach: Level = {
    size,
    grid,
    start,
    exit,
    ankhs: [],
    scarabKey: start,
    stoneGate,
    traps: [],
    fallingTraps: [],
    oilJars: [],
    spiritBooks: [],
    shieldAmulet: start,
    enemyStart: start,
    enemies: [],
    braziers: [],
    estimatedSeconds: 60,
    chamberNumber: safeN + 1,
    chamberName: "",
    chaseRange: 7,
    theme: CHAMBER_THEMES[0]!,
  };

  const reachableFloors = allFloors.filter(([fx, fy]) => {
    if (fx === exit[0] && fy === exit[1]) return false;
    const path = findPath(baseLevelForReach, start, [fx, fy], false);
    return path !== null;
  });
  const candidatePool = reachableFloors.length > 6 ? reachableFloors : allFloors;

  // Pick Scarab Key in a distant reachable floor tile
  const sortedByDistToStart = [...candidatePool].sort(([ax, ay], [bx, by]) => {
    const da = Math.abs(ax - start[0]) + Math.abs(ay - start[1]);
    const db = Math.abs(bx - start[0]) + Math.abs(by - start[1]);
    return db - da;
  });

  let scarabKey: [number, number] = [exit[0] - 2, exit[1] - 2];
  for (const c of sortedByDistToStart) {
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      scarabKey = c;
      occupied.add(key);
      break;
    }
  }

  const shuffledFloors = [...candidatePool].sort(() => rand() - 0.5);

  // Pick Sacred Ankhs (2 in Chamber 1, scaling up to 12 in deep chambers)
  const ankhs: [number, number][] = [];
  const wantAnkhs = 2 + Math.min(safeN, 10);
  for (const c of shuffledFloors) {
    if (ankhs.length >= wantAnkhs) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      ankhs.push(c);
      occupied.add(key);
    }
  }

  // Pick Traps (Spikes & Darts) - prefer straight open corridors (never tight dead-ends or corners)
  const isStraightCorridor = (x: number, y: number) => {
    const nOpen = grid[y - 1]?.[x] === 0;
    const sOpen = grid[y + 1]?.[x] === 0;
    const eOpen = grid[y]?.[x + 1] === 0;
    const wOpen = grid[y]?.[x - 1] === 0;
    return (nOpen && sOpen && !eOpen && !wOpen) || (eOpen && wOpen && !nOpen && !sOpen);
  };
  const openExitsCount = (x: number, y: number) =>
    [
      grid[y - 1]?.[x] === 0,
      grid[y + 1]?.[x] === 0,
      grid[y]?.[x + 1] === 0,
      grid[y]?.[x - 1] === 0,
    ].filter(Boolean).length;

  const traps: Trap[] = [];
  const wantTraps = 2 + Math.min(safeN * 2, 18);
  const straightTrapCandidates = shuffledFloors.filter(([x, y]) => isStraightCorridor(x, y));
  const junctionTrapCandidates = shuffledFloors.filter(
    ([x, y]) => !isStraightCorridor(x, y) && openExitsCount(x, y) >= 3,
  );
  for (const c of [...straightTrapCandidates, ...junctionTrapCandidates]) {
    if (traps.length >= wantTraps) break;
    const dStart = Math.abs(c[0] - start[0]) + Math.abs(c[1] - start[1]);
    const farFromOtherTraps = traps.every((t) => Math.abs(t.x - c[0]) + Math.abs(t.y - c[1]) >= 2);
    const key = `${c[0]},${c[1]}`;
    if (dStart >= 2 && farFromOtherTraps && !occupied.has(key)) {
      traps.push({
        x: c[0],
        y: c[1],
        type: rand() > 0.4 ? "spike" : "dart",
      });
      occupied.add(key);
    }
  }

  // Ceiling stones start appearing from Chamber III, increasing slowly with depth.
  const fallingTraps: [number, number][] = [];
  const wantFallingTraps = Math.min(Math.floor((safeN + 1) / 3), 5);
  for (const c of shuffledFloors) {
    if (fallingTraps.length >= wantFallingTraps) break;
    const distanceFromStart = Math.abs(c[0] - start[0]) + Math.abs(c[1] - start[1]);
    const key = `${c[0]},${c[1]}`;
    if (distanceFromStart >= 4 && !occupied.has(key)) {
      fallingTraps.push(c);
      occupied.add(key);
    }
  }

  // Pick Oil Jars for torch decay
  const oilJars: [number, number][] = [];
  const wantOil = 2 + Math.floor(safeN / 2);
  for (const c of shuffledFloors) {
    if (oilJars.length >= wantOil) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      oilJars.push(c);
      occupied.add(key);
    }
  }

  // Papyrus guide books are rare finds, and each one grants a single hint.
  const spiritBooks: [number, number][] = [];
  const wantSpiritBooks = rand() < 0.3 ? 1 : 0;
  for (const c of shuffledFloors) {
    if (spiritBooks.length >= wantSpiritBooks) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      spiritBooks.push(c);
      occupied.add(key);
    }
  }

  // Pick Shield Amulet of Ra
  let shieldAmulet: [number, number] = [start[0] + 2, start[1] + 2];
  for (const c of shuffledFloors) {
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      shieldAmulet = c;
      occupied.add(key);
      break;
    }
  }

  // Pick Anubis Shadows (1 in Chambers 1-3, 2 in Chambers 4-7, 3 in Chambers 8+)
  const wantEnemies = safeN >= 7 ? 3 : safeN >= 3 ? 2 : 1;
  const enemies: [number, number][] = [];
  for (const c of shuffledFloors) {
    if (enemies.length >= wantEnemies) break;
    const d = Math.abs(c[0] - start[0]) + Math.abs(c[1] - start[1]);
    const farFromOtherEnemies = enemies.every(
      ([ex, ey]) => Math.abs(ex - c[0]) + Math.abs(ey - c[1]) >= 4,
    );
    const key = `${c[0]},${c[1]}`;
    if (d >= 6 && farFromOtherEnemies && !occupied.has(key)) {
      enemies.push(c);
      occupied.add(key);
    }
  }
  if (enemies.length === 0) {
    const fallback = sortedByDistToStart.find(
      ([fx, fy]) => `${fx},${fy}` !== `${exit[0]},${exit[1]}`,
    ) ?? [Math.max(1, size - 3), Math.max(1, size - 3)];
    enemies.push(fallback);
  }
  const enemyStart = enemies[0]!;

  // Decorative wall braziers for realistic warm pools of light down corridors
  const braziers: [number, number][] = [];
  const wantBraziers = Math.min(10, 3 + Math.floor(safeN * 0.8));
  for (const c of shuffledFloors) {
    if (braziers.length >= wantBraziers) break;
    const farEnough = braziers.every(([bx, by]) => Math.abs(bx - c[0]) + Math.abs(by - c[1]) >= 5);
    if (farEnough) {
      braziers.push(c);
    }
  }

  const theme = CHAMBER_THEMES[safeN % CHAMBER_THEMES.length]!;
  const chamberNumber = safeN + 1;
  const chamberName =
    safeN < CHAMBER_THEMES.length ? theme.name : `${theme.name} (Depth ${toRoman(chamberNumber)})`;

  // Realistic estimated time based on chamber complexity
  const estimatedSeconds = 55 + Math.min(safeN, 12) * 24;
  const chaseRange = 7 + Math.min(safeN, 8);

  return {
    size,
    grid,
    start,
    exit,
    ankhs,
    scarabKey,
    stoneGate,
    traps,
    fallingTraps,
    oilJars,
    spiritBooks,
    shieldAmulet,
    enemyStart,
    enemies,
    braziers,
    estimatedSeconds,
    chamberNumber,
    chamberName,
    chaseRange,
    theme,
  };
}

export function canMove(l: Level, x: number, y: number, gateOpen = false): boolean {
  if (x < 0 || y < 0 || x >= l.size || y >= l.size) return false;
  if (l.grid[y]![x] !== 0) return false;
  // If gate is closed, player cannot pass through the stone gate tile
  if (!gateOpen && x === l.stoneGate[0] && y === l.stoneGate[1]) return false;
  return true;
}

// Shortest path calculation (BFS)
export function findPath(
  l: Level,
  start: [number, number],
  target: [number, number],
  gateOpen = false,
): [number, number][] | null {
  if (start[0] === target[0] && start[1] === target[1]) return [];
  const queue: [number, number, [number, number][]][] = [[start[0], start[1], []]];
  const seen = new Set<string>([`${start[0]},${start[1]}`]);

  while (queue.length > 0) {
    const [cx, cy, path] = queue.shift()!;
    if (cx === target[0] && cy === target[1]) {
      return path;
    }
    const neighbors: [number, number][] = [
      [cx, cy - 1], // N
      [cx + 1, cy], // E
      [cx, cy + 1], // S
      [cx - 1, cy], // W
    ];
    for (const [nx, ny] of neighbors) {
      const key = `${nx},${ny}`;
      if (!seen.has(key) && canMove(l, nx, ny, gateOpen)) {
        seen.add(key);
        queue.push([nx, ny, [...path, [nx, ny]]]);
      }
    }
  }
  return null;
}

// AI Enemy step: Anubis shadow wanders or chases player if close
export function stepEnemy(
  l: Level,
  enemyPos: [number, number],
  playerPos: [number, number],
  gateOpen = false,
  prevPos?: [number, number],
  kind: EnemyKind = "stalker",
): [number, number] {
  const dist = Math.abs(enemyPos[0] - playerPos[0]) + Math.abs(enemyPos[1] - playerPos[1]);
  const baseChaseRange = l.chaseRange || 7;
  const chaseRange =
    kind === "wraith" ? baseChaseRange + 3 : kind === "sentinel" ? 4 : baseChaseRange;
  if (dist <= chaseRange) {
    const path = findPath(l, enemyPos, playerPos, gateOpen);
    if (path && path.length > 0) {
      return path[0]!;
    }
  }
  // Otherwise patrol adjacent floor, preferring forward momentum rather than oscillating
  const candidateDirs: [number, number][] = [
    [enemyPos[0], enemyPos[1] - 1],
    [enemyPos[0] + 1, enemyPos[1]],
    [enemyPos[0], enemyPos[1] + 1],
    [enemyPos[0] - 1, enemyPos[1]],
  ];
  const neighbors = candidateDirs.filter(
    ([nx, ny]) => canMove(l, nx, ny, gateOpen) && !(nx === l.exit[0] && ny === l.exit[1]),
  );

  if (!neighbors.length) return enemyPos;
  const nonBacktrack = prevPos
    ? neighbors.filter(([nx, ny]) => nx !== prevPos[0] || ny !== prevPos[1])
    : neighbors;
  const pool = nonBacktrack.length > 0 ? nonBacktrack : neighbors;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

// Find a safe walkable tile away from the player when an enemy is repelled or blinded
export function repelEnemyPosition(
  l: Level,
  enemyPos: [number, number],
  playerPos: [number, number],
  gateOpen = false,
  minDistance = 4,
): [number, number] {
  const candidates: [number, number][] = [];
  for (let y = 1; y < l.size - 1; y++) {
    for (let x = 1; x < l.size - 1; x++) {
      if (!canMove(l, x, y, gateOpen)) continue;
      if (x === l.exit[0] && y === l.exit[1]) continue;
      const d = Math.abs(x - playerPos[0]) + Math.abs(y - playerPos[1]);
      if (d >= minDistance) {
        candidates.push([x, y]);
      }
    }
  }
  if (!candidates.length) return enemyPos;
  // Prefer tiles further away in the opposite direction of the player
  const dx = enemyPos[0] - playerPos[0];
  const dy = enemyPos[1] - playerPos[1];
  candidates.sort((a, b) => {
    const dotA = (a[0] - playerPos[0]) * dx + (a[1] - playerPos[1]) * dy;
    const dotB = (b[0] - playerPos[0]) * dx + (b[1] - playerPos[1]) * dy;
    const distA = Math.abs(a[0] - playerPos[0]) + Math.abs(a[1] - playerPos[1]);
    const distB = Math.abs(b[0] - playerPos[0]) + Math.abs(b[1] - playerPos[1]);
    return dotB + distB - (dotA + distA);
  });
  const topSlice = candidates.slice(0, Math.min(6, candidates.length));
  return topSlice[Math.floor(Math.random() * topSlice.length)]!;
}

export interface SpiritGuideResult {
  goalLabel: string;
  path: [number, number][];
  text: string;
}

const COMPASS_NAMES = ["North", "East", "South", "West"] as const;

function dirToFacingIdx(dx: number, dy: number): number {
  if (dx === 0 && dy === -1) return 0; // North
  if (dx === 1 && dy === 0) return 1; // East
  if (dx === 0 && dy === 1) return 2; // South
  return 3; // West
}

export function computeSpiritGuide(
  l: Level,
  playerPos: [number, number],
  facing: number,
  collectedAnkhs: Set<number>,
  hasKey: boolean,
  enemyPositions: [number, number][] = [],
  gateOpen = hasKey,
): SpiritGuideResult {
  // Choose closest reachable objective among uncollected Ankhs and Scarab Key (if not owned), then Exit
  const candidates: { target: [number, number]; label: string }[] = [];
  if (!hasKey) {
    candidates.push({ target: l.scarabKey, label: "Scarab Key" });
  }
  l.ankhs.forEach((pos, idx) => {
    if (!collectedAnkhs.has(idx)) {
      candidates.push({ target: pos, label: "Sacred Ankh" });
    }
  });

  let best: { target: [number, number]; label: string; path: [number, number][] } | null = null;
  for (const c of candidates) {
    const path = findPath(l, playerPos, c.target, gateOpen);
    if (path && (!best || path.length < best.path.length)) {
      best = { ...c, path };
    }
  }

  if (!best) {
    const exitPath = findPath(l, playerPos, l.exit, gateOpen) ?? [];
    best = { target: l.exit, label: "Exit Pyramid", path: exitPath };
  }

  const path = best.path;
  if (path.length === 0) {
    return {
      goalLabel: best.label,
      path: [],
      text: `You stand right upon the ${best.label}!`,
    };
  }

  // Compress path into first-person turn-by-turn moves AND compass moves
  let curX = playerPos[0];
  let curY = playerPos[1];
  let curFacing = ((facing % 4) + 4) % 4;

  const fpMoves: string[] = [];
  const compassMoves: { dir: string; count: number }[] = [];

  let i = 0;
  while (i < path.length) {
    const step = path[i]!;
    const dx = step[0] - curX;
    const dy = step[1] - curY;
    const targetFacing = dirToFacingIdx(dx, dy);
    const compassName = COMPASS_NAMES[targetFacing]!;

    // Count straight run in same direction
    let run = 0;
    while (i + run < path.length) {
      const prev: [number, number] = run === 0 ? [curX, curY] : path[i + run - 1]!;
      const nxt = path[i + run]!;
      if (nxt[0] - prev[0] === dx && nxt[1] - prev[1] === dy) {
        run++;
      } else {
        break;
      }
    }

    compassMoves.push({ dir: compassName, count: run });

    const diff = (((targetFacing - curFacing) % 4) + 4) % 4;
    if (diff === 1) fpMoves.push("Turn Right");
    else if (diff === 3) fpMoves.push("Turn Left");
    else if (diff === 2) fpMoves.push("Turn Around");
    fpMoves.push(`Forward ${run}`);

    const lastInRun = path[i + run - 1]!;
    curX = lastInRun[0];
    curY = lastInRun[1];
    curFacing = targetFacing;
    i += run;
  }

  const trapSet = new Set(l.traps.map((t) => `${t.x},${t.y}`));
  const trapsOnPath = path.filter(([px, py]) => trapSet.has(`${px},${py}`)).length;
  const nearEnemy = enemyPositions.some(
    ([ex, ey]) => Math.abs(ex - playerPos[0]) + Math.abs(ey - playerPos[1]) <= 5,
  );

  const fpPreview = fpMoves.slice(0, 6).join(" → ") + (fpMoves.length > 6 ? " → …" : "");
  const compassPreview = compassMoves
    .slice(0, 4)
    .map((m) => `${m.dir} ${m.count}`)
    .join(" → ");

  const lines = [
    `Nearest ${best.label} (${path.length} paces):`,
    fpPreview,
    `Compass: ${compassPreview}`,
  ];
  if (trapsOnPath > 0) {
    lines.push(
      `⚠️ ${trapsOnPath} spike trap${trapsOnPath > 1 ? "s" : ""} on route — press Space to leap!`,
    );
  } else if (nearEnemy) {
    lines.push("💀 Anubis Shadow is close — keep Torch Flare [F] ready!");
  }

  return {
    goalLabel: best.label,
    path,
    text: lines.join("\n"),
  };
}
