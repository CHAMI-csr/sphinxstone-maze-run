// Pure maze rules: no React, no three.js. Keeps logic testable.
export type Cell = 0 | 1; // 0 floor, 1 wall

export interface Trap {
  x: number;
  y: number;
  type: "spike" | "dart";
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
  oilJars: [number, number][];
  shieldAmulet: [number, number];
  enemyStart: [number, number];
  estimatedSeconds: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function makeLevel(n: number, seed: number): Level {
  const cells = 4 + n * 2; // cells per side
  const size = cells * 2 + 1;
  const rand = rng(seed);
  const grid: Cell[][] = Array.from({ length: size }, () => Array<Cell>(size).fill(1));
  const stack: [number, number][] = [[0, 0]];
  const seen = new Set<string>(["0,0"]);
  grid[1]![1] = 0;

  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1]!;
    const dirs = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).filter(([dx, dy]) => {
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

  // Collect all walkable floor coordinates
  const allFloors: [number, number][] = [];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (grid[y]![x] === 0) {
        allFloors.push([x, y]);
      }
    }
  }

  // Find gate tile leading directly into the exit
  const exitNeighbors: [number, number][] = [
    [exit[0] - 1, exit[1]],
    [exit[0], exit[1] - 1],
  ];
  const validGateTiles = exitNeighbors.filter(([gx, gy]) => grid[gy]?.[gx] === 0);
  const stoneGate: [number, number] =
    validGateTiles.length > 0
      ? validGateTiles[Math.floor(rand() * validGateTiles.length)]!
      : [exit[0] - 1, exit[1]];

  const occupied = new Set<string>([
    `${start[0]},${start[1]}`,
    `${exit[0]},${exit[1]}`,
    `${stoneGate[0]},${stoneGate[1]}`,
  ]);

  // Pick Scarab Key in a distant floor tile
  const sortedByDistToStart = [...allFloors].sort(([ax, ay], [bx, by]) => {
    const da = Math.abs(ax - start[0]) + Math.abs(ay - start[1]);
    const db = Math.abs(bx - start[0]) + Math.abs(by - start[1]);
    return db - da; // furthest first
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

  // Pick Sacred Ankhs
  const ankhs: [number, number][] = [];
  const wantAnkhs = 2 + n;
  const shuffledFloors = [...allFloors].sort(() => rand() - 0.5);

  for (const c of shuffledFloors) {
    if (ankhs.length >= wantAnkhs) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      ankhs.push(c);
      occupied.add(key);
    }
  }

  // Pick Traps (Spikes & Darts)
  const traps: Trap[] = [];
  const wantTraps = 2 + Math.min(n * 2, 6);
  for (const c of shuffledFloors) {
    if (traps.length >= wantTraps) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      traps.push({
        x: c[0],
        y: c[1],
        type: rand() > 0.4 ? "spike" : "dart",
      });
      occupied.add(key);
    }
  }

  // Pick Oil Jars for torch decay
  const oilJars: [number, number][] = [];
  const wantOil = 2 + Math.floor(n / 2);
  for (const c of shuffledFloors) {
    if (oilJars.length >= wantOil) break;
    const key = `${c[0]},${c[1]}`;
    if (!occupied.has(key)) {
      oilJars.push(c);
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

  // Pick Anubis Shadow / Mummy spawn (at least 6 steps away from player start)
  let enemyStart: [number, number] = [size - 3, size - 3];
  for (const c of shuffledFloors) {
    const d = Math.abs(c[0] - start[0]) + Math.abs(c[1] - start[1]);
    const key = `${c[0]},${c[1]}`;
    if (d >= 6 && !occupied.has(key)) {
      enemyStart = c;
      break;
    }
  }

  // Realistic estimated time based on chamber complexity (50s + 25s per chamber)
  const estimatedSeconds = 50 + n * 25;

  return {
    size,
    grid,
    start,
    exit,
    ankhs,
    scarabKey,
    stoneGate,
    traps,
    oilJars,
    shieldAmulet,
    enemyStart,
    estimatedSeconds,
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
): [number, number] {
  const dist = Math.abs(enemyPos[0] - playerPos[0]) + Math.abs(enemyPos[1] - playerPos[1]);
  // If player is within 7 blocks, chase!
  if (dist <= 7) {
    const path = findPath(l, enemyPos, playerPos, gateOpen);
    if (path && path.length > 0) {
      return path[0]!;
    }
  }
  // Otherwise patrol random adjacent floor
  const neighbors: [number, number][] = [
    [enemyPos[0], enemyPos[1] - 1],
    [enemyPos[0] + 1, enemyPos[1]],
    [enemyPos[0], enemyPos[1] + 1],
    [enemyPos[0] - 1, enemyPos[1]],
  ].filter(([nx, ny]) => canMove(l, nx, ny, gateOpen));

  if (!neighbors.length) return enemyPos;
  return neighbors[Math.floor(Math.random() * neighbors.length)]!;
}
