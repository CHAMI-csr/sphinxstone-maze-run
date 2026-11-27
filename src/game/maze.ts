// Pure maze rules: no React, no three.js.
export type Cell = 0 | 1; // 0 floor, 1 wall
export interface Level {
  size: number;
  grid: Cell[][];
  start: [number, number];
  exit: [number, number];
  ankhs: [number, number][];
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
      const nx = cx + dx, ny = cy + dy;
      return nx >= 0 && ny >= 0 && nx < cells && ny < cells && !seen.has(`${nx},${ny}`);
    });
    if (!dirs.length) { stack.pop(); continue; }
    const [dx, dy] = dirs[Math.floor(rand() * dirs.length)]!;
    const nx = cx + dx, ny = cy + dy;
    grid[cy * 2 + 1 + dy]![cx * 2 + 1 + dx] = 0;
    grid[ny * 2 + 1]![nx * 2 + 1] = 0;
    seen.add(`${nx},${ny}`);
    stack.push([nx, ny]);
  }
  const floors: [number, number][] = [];
  for (let y = 1; y < size; y += 2) for (let x = 1; x < size; x += 2) floors.push([x, y]);
  const ankhs: [number, number][] = [];
  const want = 2 + n;
  while (ankhs.length < want) {
    const c = floors[Math.floor(rand() * floors.length)]!;
    const key = c.join(",");
    if (key === "1,1" || key === `${size - 2},${size - 2}` || ankhs.some((a) => a.join(",") === key)) continue;
    ankhs.push(c);
  }
  return { size, grid, start: [1, 1], exit: [size - 2, size - 2], ankhs };
}

export function canMove(l: Level, x: number, y: number) {
  return x >= 0 && y >= 0 && x < l.size && y < l.size && l.grid[y]![x] === 0;
}
