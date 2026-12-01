/**
 * Data plumbing for the leaderboard dashboards (/admin and /leaderboard).
 *
 * Kept free of React so the fallback behaviour can be unit tested: the public
 * Supabase key can be denied SELECT on `leaderboard` by Row Level Security, in
 * which case the dashboards must fall back to the server read path instead of
 * telling the operator that no players are stored.
 */

export interface LeaderboardBoardRow {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

export interface ReadResult {
  data: LeaderboardBoardRow[] | null;
  error: { message: string } | null;
}

export interface BoardDeps {
  readRanked: () => Promise<ReadResult>;
  readFeed: () => Promise<ReadResult>;
  readServer: () => Promise<{ ok: boolean; rows: LeaderboardBoardRow[]; error?: string }>;
}

export interface BoardData {
  ranked: LeaderboardBoardRow[];
  feed: LeaderboardBoardRow[];
  /** True when the public (browser) read failed and the server key was used. */
  usedServerFallback: boolean;
}

export function normalizeBoardRows(rows: LeaderboardBoardRow[] | null | undefined) {
  return (rows ?? [])
    .filter((row) => Boolean(row?.id))
    .map((row) => ({
      ...row,
      player_name: (row.player_name ?? "").trim() || "Unknown Explorer",
      chamber: Number.isFinite(row.chamber) ? Number(row.chamber) : 0,
      seconds: Number.isFinite(row.seconds) ? Number(row.seconds) : 0,
      steps: Number.isFinite(row.steps) ? Number(row.steps) : 0,
    }));
}

export function sortRanked(rows: LeaderboardBoardRow[]) {
  return [...rows].sort((a, b) => {
    if (b.chamber !== a.chamber) return b.chamber - a.chamber;
    if (a.seconds !== b.seconds) return a.seconds - b.seconds;
    return a.steps - b.steps;
  });
}

export function sortFeed(rows: LeaderboardBoardRow[]) {
  return [...rows].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
}

export async function loadBoard(deps: BoardDeps): Promise<BoardData> {
  const [rankedRes, feedRes] = await Promise.all([deps.readRanked(), deps.readFeed()]);

  const publicReadFailed = Boolean(rankedRes.error || feedRes.error);
  let rankedRows = rankedRes.data;
  let feedRows = feedRes.data;
  let usedServerFallback = false;

  if (publicReadFailed || !rankedRows || !feedRows) {
    const server = await deps.readServer();
    if (server.ok) {
      usedServerFallback = true;
      const rows = normalizeBoardRows(server.rows);
      rankedRows = sortRanked(rows);
      feedRows = sortFeed(rows);
    } else if (publicReadFailed) {
      throw new Error(
        rankedRes.error?.message ??
          feedRes.error?.message ??
          server.error ??
          "Could not read the leaderboard.",
      );
    }
  }

  // Sort locally as well: rankings must be correct no matter what order the API returns.
  return {
    ranked: sortRanked(normalizeBoardRows(rankedRows)),
    feed: sortFeed(normalizeBoardRows(feedRows)),
    usedServerFallback,
  };
}

/** Lowercase, collapse whitespace so search and duplicate detection match reliably. */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** "Sphinx_Stone" becomes "sphinx stone" so a multi-word search finds it. */
export function searchableName(value: string | null | undefined): string {
  return normalizeName(value)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Every word of the query must appear in the name, in any order. */
export function matchesNameSearch(name: string | null | undefined, query: string): boolean {
  const q = searchableName(query);
  if (!q) return true;
  const haystack = searchableName(name);
  return q.split(" ").every((token) => haystack.includes(token));
}
