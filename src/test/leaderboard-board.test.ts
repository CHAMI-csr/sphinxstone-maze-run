import { describe, expect, it, vi } from "vitest";
import {
  loadBoard,
  matchesNameSearch,
  normalizeName,
  searchableName,
  type LeaderboardBoardRow,
} from "@/lib/leaderboard-board";

const rows: LeaderboardBoardRow[] = [
  {
    id: "a",
    player_name: "SphinxStone",
    chamber: 3,
    seconds: 210,
    steps: 88,
    mode: "fp",
    created_at: "2026-11-30T10:00:00Z",
  },
  {
    id: "b",
    player_name: "Chamika S",
    chamber: 5,
    seconds: 150,
    steps: 61,
    mode: "fp",
    created_at: "2026-11-30T11:00:00Z",
  },
];

const denied = { data: null, error: { message: "permission denied for table leaderboard" } };

describe("leaderboard board loading", () => {
  it("serves public rows when the browser key can read them", async () => {
    const readServer = vi.fn();
    const board = await loadBoard({
      readRanked: async () => ({ data: rows, error: null }),
      readFeed: async () => ({ data: [...rows].reverse(), error: null }),
      readServer,
    });

    expect(readServer).not.toHaveBeenCalled();
    expect(board.usedServerFallback).toBe(false);
    expect(board.ranked.map((r) => r.id)).toEqual(["b", "a"]);
    expect(board.feed.map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("falls back to the server read when RLS blocks the public key", async () => {
    const board = await loadBoard({
      readRanked: async () => denied,
      readFeed: async () => denied,
      readServer: async () => ({ ok: true, rows }),
    });

    expect(board.usedServerFallback).toBe(true);
    expect(board.ranked).toHaveLength(2);
    expect(board.ranked[0]?.player_name).toBe("Chamika S");
    expect(board.feed[0]?.created_at).toBe("2026-11-30T11:00:00Z");
  });

  it("throws only when both the public and server reads fail", async () => {
    await expect(
      loadBoard({
        readRanked: async () => denied,
        readFeed: async () => denied,
        readServer: async () => ({ ok: false, rows: [], error: "no key" }),
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("never drops stored rows with odd values", async () => {
    const board = await loadBoard({
      readRanked: async () => ({
        data: [{ ...rows[0]!, player_name: "  ", chamber: Number.NaN }],
        error: null,
      }),
      readFeed: async () => ({ data: rows, error: null }),
      readServer: async () => ({ ok: false, rows: [] }),
    });

    expect(board.ranked).toHaveLength(1);
    expect(board.ranked[0]?.player_name).toBe("Unknown Explorer");
    expect(board.ranked[0]?.chamber).toBe(0);
  });
});

describe("explorer search", () => {
  it("matches case-insensitively and ignores surrounding spaces", () => {
    expect(matchesNameSearch("SphinxStone", "  sphinx ")).toBe(true);
    expect(matchesNameSearch("Nefertiti", "sphinx")).toBe(false);
  });

  it("treats separators as spaces so multi-word queries work", () => {
    expect(searchableName("Sphinx_Stone")).toBe("sphinx stone");
    expect(matchesNameSearch("Sphinx_Stone", "stone sphinx")).toBe(true);
  });

  it("matches every query token in any order", () => {
    expect(matchesNameSearch("Chamika S", "s chamika")).toBe(true);
    expect(matchesNameSearch("Chamika S", "chamika x")).toBe(false);
  });

  it("shows everything for an empty query", () => {
    expect(matchesNameSearch("Anyone", "")).toBe(true);
    expect(matchesNameSearch("Anyone", "   ")).toBe(true);
  });

  it("normalizes names for duplicate detection", () => {
    expect(normalizeName("  Sphinx   Stone ")).toBe("sphinx stone");
  });
});
