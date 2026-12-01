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

/**
 * Reads stored leaderboard rows with the server-only Supabase key.
 *
 * The browser client uses the public (anon/publishable) role, which may be denied
 * SELECT on `leaderboard` by Row Level Security. When that happens the dashboards
 * used to render "no scores recorded yet" even though the rows exist. This
 * server function is the fallback read path so operators always see the real data.
 */
export const loadLeaderboardRows = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ReadSchema.parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean; rows: LeaderboardRow[]; error?: string }> => {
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
      return {
        ok: false,
        rows: [],
        error: error instanceof Error ? error.message : "Leaderboard read failed",
      };
    }
  });
