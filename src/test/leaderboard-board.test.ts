import { describe, expect, it, vi } from "vitest";
import {
  loadBoard,
  matchesNameSearch,
  normalizeName,
  searchableName,
  type LeaderboardBoardRow,
} from "@/lib/leaderboard-board";
import { explainServerError, maskKey, projectRefOf } from "@/lib/leaderboard-diagnostics.functions";
import { isUnregisteredKeyError } from "@/lib/leaderboard-client-write";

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
  it("checks the server when the public read is silently empty", async () => {
    const readServer = vi.fn(async () => ({ ok: true, rows }));
    const board = await loadBoard({
      readRanked: async () => ({ data: [], error: null }),
      readFeed: async () => ({ data: [], error: null }),
      readServer,
    });

    // An empty public result is ambiguous under RLS, so it must be re-checked.
    expect(readServer).toHaveBeenCalledTimes(1);
    expect(board.usedServerFallback).toBe(true);
    expect(board.ranked).toHaveLength(2);
    expect(board.diagnostic).toBeNull();
  });

  it("keeps the public empty result when the server also has no rows", async () => {
    const board = await loadBoard({
      readRanked: async () => ({ data: [], error: null }),
      readFeed: async () => ({ data: [], error: null }),
      readServer: async () => ({ ok: true, rows: [] }),
    });

    expect(board.usedServerFallback).toBe(false);
    expect(board.diagnostic).toBe("empty");
    expect(board.ranked).toHaveLength(0);
  });

  it("reports a missing server key instead of a silent empty board", async () => {
    const board = await loadBoard({
      readRanked: async () => ({ data: [], error: null }),
      readFeed: async () => ({ data: [], error: null }),
      readServer: async () => ({
        ok: false,
        rows: [],
        unavailable: true,
        error: "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
      }),
    });

    expect(board.diagnostic).toBe("server-unavailable");
    expect(board.serverError).toMatch(/SUPABASE_URL/);
  });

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
    expect(board.diagnostic).toBeNull();
  });

  it("surfaces the public error when nothing can read the board", async () => {
    const board = await loadBoard({
      readRanked: async () => denied,
      readFeed: async () => denied,
      readServer: async () => ({ ok: false, rows: [], error: "no key", unavailable: true }),
    }).catch((error: Error) => error);

    // Empty + public error + no server rows: the reason must be shown, not swallowed.
    expect(board).toBeInstanceOf(Error);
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

describe("diagnostics helpers", () => {
  it("extracts the Supabase project ref from a URL", () => {
    expect(projectRefOf("https://jesntvyjdgjgcdhaywnk.supabase.co")).toBe("jesntvyjdgjgcdhaywnk");
    expect(projectRefOf("https://abcdefghij.supabase.co/")).toBe("abcdefghij");
    expect(projectRefOf(null)).toBeNull();
    expect(projectRefOf("not a url")).toBeNull();
  });

  it("masks keys by type without leaking the value", () => {
    expect(maskKey("sb_secret_abcdefgh")).toBe("secret (18 chars)");
    expect(maskKey("sb_publishable_abc")).toBe("publishable (18 chars)");
    expect(maskKey("eyJhbGciOi.test.sig")).toBe("legacy-jwt (19 chars)");
    expect(maskKey(undefined)).toBe("missing");
    expect(maskKey("sb_secret_abcdefgh")).not.toContain("abcdefgh");
  });
});

describe("server key failures", () => {
  it("recognizes a revoked/rotated Supabase key", () => {
    expect(isUnregisteredKeyError("Unregistered API key")).toBe(true);
    expect(isUnregisteredKeyError("Invalid API key")).toBe(true);
    expect(isUnregisteredKeyError("permission denied")).toBe(false);
    expect(isUnregisteredKeyError(null)).toBe(false);
  });

  it("explains the unregistered key with the action to take", () => {
    const text = explainServerError("Unregistered API key");
    expect(text).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(text).toMatch(/rotated/);
  });

  it("passes other errors through unchanged", () => {
    expect(explainServerError("permission denied for table leaderboard")).toContain(
      "permission denied for table leaderboard",
    );
  });
});
