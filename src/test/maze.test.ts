import { describe, expect, it } from "vitest";
import { makeLevel, canMove, findPath, stepEnemy } from "../game/maze";

describe("Maze Game Logic (src/game/maze.ts)", () => {
  it("generates a valid chamber level with traps, keys, shield, and stone gate", () => {
    const level = makeLevel(0, 42);
    expect(level.size).toBeGreaterThan(5);
    expect(level.start).toEqual([1, 1]);
    expect(level.exit).toEqual([level.size - 2, level.size - 2]);
    expect(level.ankhs.length).toBe(2);
    expect(level.traps.length).toBeGreaterThan(0);
    expect(level.oilJars.length).toBeGreaterThan(0);
    expect(level.shieldAmulet).toBeDefined();
    expect(level.scarabKey).toBeDefined();
    expect(level.stoneGate).toBeDefined();
    expect(level.estimatedSeconds).toBeGreaterThan(30);
  });

  it("blocks movement through stone gate when locked and allows when open", () => {
    const level = makeLevel(0, 42);
    const [gx, gy] = level.stoneGate;
    expect(canMove(level, gx, gy, false)).toBe(false);
    expect(canMove(level, gx, gy, true)).toBe(true);
  });

  it("finds a path between two connected floor cells", () => {
    const level = makeLevel(0, 42);
    const path = findPath(level, level.start, level.scarabKey, true);
    expect(path).not.toBeNull();
    expect(Array.isArray(path)).toBe(true);
  });

  it("advances enemy when chasing or patrolling", () => {
    const level = makeLevel(0, 42);
    const nextPos = stepEnemy(level, level.enemyStart, level.start, true);
    expect(nextPos).toBeDefined();
    expect(nextPos.length).toBe(2);
    expect(canMove(level, nextPos[0], nextPos[1], true)).toBe(true);
  });
});
