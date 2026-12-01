/**
 * Browser-side fallbacks for leaderboard writes.
 *
 * Score submission and the "is this name taken?" check normally run through
 * server functions that use the Supabase secret key. When that key is missing or
 * invalid, those functions fail and *no score is ever saved*. The public
 * (publishable) key can still INSERT under the standard policy, so these helpers
 * keep the tournament working and make the degraded mode explicit in the result.
 */
import { supabase } from "@/lib/supabase";

/** Error text Supabase returns when the server key is rotated/revoked/mistyped. */
export function isUnregisteredKeyError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /unregistered api key|invalid api key|no api key found|jwt/i.test(message);
}

export interface PlayerScoreInput {
  playerName: string;
  chamber: number;
  seconds: number;
  steps: number;
  retryExisting?: boolean;
}

export interface ScoreWriteResult {
  ok: boolean;
  improved: boolean;
  /** True when the score was written with the public browser key instead of the server key. */
  viaPublicKey?: boolean;
  error?: string;
}

type ScoreRow = {
  id: string;
  chamber: number | null;
  seconds: number | null;
  steps: number | null;
};

function isBetterScore(
  candidate: PlayerScoreInput,
  existing: Pick<ScoreRow, "chamber" | "seconds" | "steps">,
): boolean {
  const existingChamber = existing.chamber ?? 0;
  if (candidate.chamber !== existingChamber) return candidate.chamber > existingChamber;
  const existingSeconds = existing.seconds ?? Number.MAX_SAFE_INTEGER;
  if (candidate.seconds !== existingSeconds) return candidate.seconds < existingSeconds;
  const existingSteps = existing.steps ?? Number.MAX_SAFE_INTEGER;
  return candidate.steps < existingSteps;
}

/** Inserts or improves a score using the public browser key. */
export async function writeScoreWithPublicKey(input: PlayerScoreInput): Promise<ScoreWriteResult> {
  const score = {
    player_name: input.playerName,
    chamber: input.chamber,
    seconds: input.seconds,
    steps: input.steps,
    mode: "fp",
  };

  const lookup = () =>
    supabase
      .from("leaderboard")
      .select("id, chamber, seconds, steps")
      .eq("player_name", input.playerName)
      .order("chamber", { ascending: false })
      .order("seconds", { ascending: true })
      .order("steps", { ascending: true })
      .limit(1)
      .maybeSingle();

  const { data: existing, error: lookupError } = await lookup();
  if (lookupError) {
    return {
      ok: false,
      improved: false,
      error: `Could not check previous score: ${lookupError.message}`,
    };
  }

  if (existing) {
    const row = existing as ScoreRow;
    if (!input.retryExisting) {
      return {
        ok: false,
        improved: false,
        error: "This username already has a tournament score. Use Try Again to replay it.",
      };
    }
    if (!isBetterScore(input, row)) return { ok: true, improved: false, viaPublicKey: true };
    const { error } = await supabase.from("leaderboard").update(score).eq("id", row.id);
    if (error)
      return { ok: false, improved: false, error: `Could not update score: ${error.message}` };
    return { ok: true, improved: true, viaPublicKey: true };
  }

  const { error: insertError } = await supabase.from("leaderboard").insert(score);
  if (!insertError) return { ok: true, improved: true, viaPublicKey: true };

  // 23505 = unique violation from a concurrent first run; re-read and retry as an update.
  if (insertError.code !== "23505") {
    return { ok: false, improved: false, error: `Could not save score: ${insertError.message}` };
  }
  const { data: raced, error: raceError } = await lookup();
  if (raceError || !raced) {
    return { ok: false, improved: false, error: `Could not save score: ${insertError.message}` };
  }
  const racedRow = raced as ScoreRow;
  if (!input.retryExisting) {
    return {
      ok: false,
      improved: false,
      error: "This username already has a tournament score. Use Try Again to replay it.",
    };
  }
  if (!isBetterScore(input, racedRow)) return { ok: true, improved: false, viaPublicKey: true };
  const { error: updateError } = await supabase
    .from("leaderboard")
    .update(score)
    .eq("id", racedRow.id);
  if (updateError)
    return { ok: false, improved: false, error: `Could not update score: ${updateError.message}` };
  return { ok: true, improved: true, viaPublicKey: true };
}

/** Checks whether a player name is already on the board, using the public browser key. */
export async function isNameTakenWithPublicKey(
  playerName: string,
): Promise<{ taken: boolean; error?: string }> {
  const { data, error } = await supabase
    .from("leaderboard")
    .select("id")
    .eq("player_name", playerName)
    .limit(1)
    .maybeSingle();
  if (error) return { taken: false, error: error.message };
  return { taken: Boolean(data) };
}
