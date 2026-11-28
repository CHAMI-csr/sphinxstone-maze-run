import { describe, expect, it } from "vitest";
import {
  makeLevel,
  canMove,
  findPath,
  stepEnemy,
  repelEnemyPosition,
  computeSpiritGuide,
  toRoman,
} from "../game/maze";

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
    expect(level.enemies.length).toBe(1);
    expect(level.chamberNumber).toBe(1);
    expect(level.chamberName.length).toBeGreaterThan(0);
    expect(level.estimatedSeconds).toBeGreaterThan(30);
  });

  it("scales levels with more traps, ankhs, and multiple Anubis Shadows", () => {
    const lvl4 = makeLevel(3, 101);
    const lvl9 = makeLevel(8, 202);
    expect(lvl4.enemies.length).toBe(2);
    expect(lvl9.enemies.length).toBe(3);
    expect(lvl9.traps.length).toBeGreaterThan(lvl4.traps.length);
    expect(lvl9.ankhs.length).toBeGreaterThan(lvl4.ankhs.length);
    expect(toRoman(12)).toBe("XII");
  });

  it("blocks movement through stone gate when locked and allows when open", () => {
    const level = makeLevel(0, 42);
    const [gx, gy] = level.stoneGate;
    expect(canMove(level, gx, gy, false)).toBe(false);
    expect(canMove(level, gx, gy, true)).toBe(true);
  });

  it("finds a path between start, scarab key, and all ankhs with gate locked", () => {
    const level = makeLevel(4, 77);
    const keyPath = findPath(level, level.start, level.scarabKey, false);
    expect(keyPath).not.toBeNull();
    for (const ankh of level.ankhs) {
      expect(findPath(level, level.start, ankh, false)).not.toBeNull();
    }
  });

  it("advances enemy and repels enemy safely onto walkable floor away from player", () => {
    const level = makeLevel(2, 42);
    const nextPos = stepEnemy(level, level.enemyStart, level.start, false);
    expect(nextPos.length).toBe(2);
    expect(canMove(level, nextPos[0], nextPos[1], false)).toBe(true);

    const repelled = repelEnemyPosition(
      level,
      [level.start[0] + 1, level.start[1]],
      level.start,
      false,
      4,
    );
    expect(canMove(level, repelled[0], repelled[1], false)).toBe(true);
    const dist = Math.abs(repelled[0] - level.start[0]) + Math.abs(repelled[1] - level.start[1]);
    expect(dist).toBeGreaterThanOrEqual(4);
  });

  it("computes Spirit Guide path and instructions without dead-end traps", () => {
    const level = makeLevel(3, 55);
    const guide = computeSpiritGuide(level, level.start, 2, new Set(), false, level.enemies);
    expect(guide.path.length).toBeGreaterThan(0);
    expect(guide.text).toContain("paces):");

    // Verify traps are never placed in 3-wall dead ends
    for (const trap of level.traps) {
      const openNeighbors = [
        level.grid[trap.y - 1]?.[trap.x] === 0,
        level.grid[trap.y + 1]?.[trap.x] === 0,
        level.grid[trap.y]?.[trap.x + 1] === 0,
        level.grid[trap.y]?.[trap.x - 1] === 0,
      ].filter(Boolean).length;
      expect(openNeighbors).toBeGreaterThanOrEqual(2);
    }
  });
});
