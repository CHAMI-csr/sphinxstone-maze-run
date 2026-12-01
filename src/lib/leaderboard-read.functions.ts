import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const ReadSchema = z.object({
  limit: z.number().int().min(1).max(1000).default(500),
});

export interface LeaderboardRow {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

export interface LeaderboardReadResult {
  ok: boolean;
  rows: LeaderboardRow[];
  error?: string;
  /** True when the server key is not configured, so the read could not be attempted. */
  unavailable?: boolean;
}

function isMissingConfig(message: string): boolean {
  return /SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/.test(message);
}

/**
 * Reads stored leaderboard rows with the server-only Supabase key.
 *
 * Used as the second opinion for both dashboards: the browser (anon) client can be
 * blocked or silently filtered by Row Level Security, which previously made the
 * dashboards claim "no scores recorded yet" while scores existed.
 */
export const loadLeaderboardRows = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ReadSchema.parse(d))
  .handler(async ({ data }): Promise<LeaderboardReadResult> => {
    try {
      const { supabaseAdmin } = await import("@/lib/supabase-admin.server");
      const { data: rows, error } = await supabaseAdmin
        .from("leaderboard")
        .select("id, player_name, chamber, seconds, steps, mode, created_at")
        .order("created_at", { ascending: false })
        .limit(data.limit);

      if (error) return { ok: false, rows: [], error: error.message };
      return { ok: true, rows: (rows ?? []) as LeaderboardRow[] };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Leaderboard read failed";
      return { ok: false, rows: [], error: message, unavailable: isMissingConfig(message) };
    }
  });
