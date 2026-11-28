import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const SubmitScoreSchema = z.object({
  playerName: z.string().trim().min(1).max(24),
  chamber: z.number().int().min(1),
  seconds: z.number().int().min(1),
  steps: z.number().int().min(1),
  retryExisting: z.boolean().default(false),
});

const UsernameSchema = z.object({ playerName: z.string().trim().min(1).max(24) });

type Score = z.infer<typeof SubmitScoreSchema>;

function isBetterScore(candidate: Score, existing: Pick<Score, "chamber" | "seconds" | "steps">) {
  if (candidate.chamber !== existing.chamber) return candidate.chamber > existing.chamber;
  if (candidate.seconds !== existing.seconds) return candidate.seconds < existing.seconds;
  return candidate.steps < existing.steps;
}

export const submitPlayerScore = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => SubmitScoreSchema.parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin;
    const score = {
      player_name: data.playerName,
      chamber: data.chamber,
      seconds: data.seconds,
      steps: data.steps,
      mode: "fp",
    };

    const findExisting = () =>
      db
        .from("leaderboard")
        .select("id, chamber, seconds, steps")
        .eq("player_name", data.playerName)
        .order("chamber", { ascending: false })
        .order("seconds", { ascending: true })
        .order("steps", { ascending: true })
        .limit(1)
        .maybeSingle();

    const { data: existing, error: lookupError } = await findExisting();
    if (lookupError)
      throw new Error(`Could not check the player's previous score: ${lookupError.message}`);

    if (existing) {
      if (!data.retryExisting) {
        throw new Error(
          "This username already has a tournament score. Use Try Again to replay it.",
        );
      }
      if (!isBetterScore(data, existing)) return { ok: true as const, improved: false };
      const { error } = await db.from("leaderboard").update(score).eq("id", existing.id);
      if (error) throw new Error(`Could not update the player's best score: ${error.message}`);
      return { ok: true as const, improved: true };
    }

    const { error: insertError } = await db.from("leaderboard").insert(score);
    if (!insertError) return { ok: true as const, improved: true };

    // A concurrent first run may insert the same username after our lookup.
    if (insertError.code !== "23505")
      throw new Error(`Could not save the score: ${insertError.message}`);
    if (!data.retryExisting) {
      throw new Error("This username already has a tournament score. Use Try Again to replay it.");
    }
    const { data: racedEntry, error: raceLookupError } = await findExisting();
    if (raceLookupError || !racedEntry) {
      throw new Error(
        `Could not save the score: ${raceLookupError?.message ?? insertError.message}`,
      );
    }
    if (!isBetterScore(data, racedEntry)) return { ok: true as const, improved: false };
    const { error: updateError } = await db
      .from("leaderboard")
      .update(score)
      .eq("id", racedEntry.id);
    if (updateError)
      throw new Error(`Could not update the player's best score: ${updateError.message}`);
    return { ok: true as const, improved: true };
  });

export const checkLeaderboardUsername = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => UsernameSchema.parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing, error } = await supabaseAdmin
      .from("leaderboard")
      .select("id")
      .eq("player_name", data.playerName)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`Could not check this username: ${error.message}`);
    return { available: !existing };
  });
