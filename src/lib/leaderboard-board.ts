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

export interface ServerReadResult {
  ok: boolean;
  rows?: LeaderboardBoardRow[];
  error?: string;
  /** Set when the server read could not even be attempted (e.g. missing secret key). */
  unavailable?: boolean;
}

export interface BoardDeps {
  readRanked: () => Promise<ReadResult>;
  readFeed: () => Promise<ReadResult>;
  readServer: () => Promise<ServerReadResult>;
}

/** Human-readable reason the board is empty, shown instead of a silent "0 players". */
export type BoardDiagnostic = "public-error" | "server-unavailable" | "empty" | null;

export interface BoardData {
  ranked: LeaderboardBoardRow[];
  feed: LeaderboardBoardRow[];
  /** True when the public (browser) read failed and the server key was used. */
  usedServerFallback: boolean;
  /** Why the board has no rows, when it has none. */
  diagnostic: BoardDiagnostic;
  /** Error text from the public read, when it failed. */
  publicError: string | null;
  /** Error text from the server read, when it failed or was unavailable. */
  serverError: string | null;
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

  const publicError =
    rankedRes.error?.message ??
    feedRes.error?.message ??
    (rankedRes.error || feedRes.error ? "Unknown read error" : null);
  const publicMissing = rankedRes.data == null || feedRes.data == null;
  let serverError: string | null = null;
  let usedServerFallback = false;

  let rankedRows = rankedRes.data;
  let feedRows = feedRes.data;

  // Retry through the server key whenever the public read errored, returned no data,
  // or came back completely empty. An empty result is ambiguous (RLS can silently
  // filter every row), so it must be double-checked before telling the operator the
  // tournament has no players.
  const publicEmpty = (rankedRows?.length ?? 0) === 0 && (feedRows?.length ?? 0) === 0;

  if (publicError || publicMissing || publicEmpty) {
    const server = await deps.readServer();
    serverError = server.error ?? null;

    if (server.ok && server.rows) {
      const rows = normalizeBoardRows(server.rows);
      const serverHasRows = rows.length > 0;
      // Trust the server copy when the public read failed, or when it disagrees by
      // actually having rows the public read could not see.
      if (publicError || publicMissing || serverHasRows) {
        usedServerFallback = true;
        rankedRows = sortRanked(rows);
        feedRows = sortFeed(rows);
      }
    }
  }

  const ranked = sortRanked(normalizeBoardRows(rankedRows));
  const feed = sortFeed(normalizeBoardRows(feedRows));
  const isEmpty = ranked.length === 0 && feed.length === 0;

  let diagnostic: BoardDiagnostic = null;
  if (isEmpty) {
    if (publicError && !usedServerFallback) diagnostic = "public-error";
    else if (serverError) diagnostic = "server-unavailable";
    else diagnostic = "empty";
  }

  if (publicError && !usedServerFallback && isEmpty) {
    throw new Error(publicError);
  }

  return {
    ranked,
    feed,
    usedServerFallback,
    diagnostic,
    publicError,
    serverError,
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
