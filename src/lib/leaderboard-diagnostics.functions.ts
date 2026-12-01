import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Deployment diagnostics for the leaderboard dashboards.
 *
 * Answers the question "why does /leaderboard show no players?" without needing
 * access to the hosting logs: which Supabase project the browser reads, which one
 * the server reads, whether the secret key is configured, and how many rows each
 * side can actually see.
 *
 * Never returns a secret value — only whether each variable is present and a
 * masked tail of the public browser key so two projects can be compared safely.
 */

export interface LeaderboardDiagnostics {
  ok: boolean;
  checks: { id: string; label: string; ok: boolean; detail: string }[];
  /** Rows the server-side (secret key) read could see, and a sample of names. */
  serverRowCount: number | null;
  serverSampleNames: string[];
  /** Public project ref the browser client is built against. */
  publicProjectRef: string | null;
  serverProjectRef: string | null;
  projectMismatch: boolean | null;
  probedAt: string;
}

const DiagnosticsSchema = z.object({}).default({});

export function projectRefOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    // https://<ref>.supabase.co
    const [ref] = host.split(".");
    return ref && ref !== "localhost" && ref !== "127" ? ref : host;
  } catch {
    return null;
  }
}

export function maskKey(value: string | null | undefined): string {
  if (!value) return "missing";
  const trimmed = value.trim();
  const kind = trimmed.startsWith("sb_secret_")
    ? "secret"
    : trimmed.startsWith("sb_publishable_")
      ? "publishable"
      : trimmed.startsWith("eyJ")
        ? "legacy-jwt"
        : "unknown";
  return `${kind} (${trimmed.length} chars)`;
}

/**
 * Turns a Supabase/driver error into the action the operator must take. The most
 * common one by far is a rotated or revoked secret key.
 */
export function explainServerError(message: string): string {
  if (/unregistered api key|invalid api key|no api key found/i.test(message)) {
    return `Read failed: ${message} — SUPABASE_SERVICE_ROLE_KEY does not belong to this Supabase project (it was likely rotated or copied from another project). Replace it in the deployment environment with the current service_role key.`;
  }
  if (/SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/i.test(message)) {
    return `Read failed: ${message} — add those environment variables to the deployment.`;
  }
  return `Read failed: ${message}`;
}

export const getLeaderboardDiagnostics = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => DiagnosticsSchema.parse(d ?? {}))
  .handler(async (): Promise<LeaderboardDiagnostics> => {
    const checks: LeaderboardDiagnostics["checks"] = [];

    const serverUrl = process.env["SUPABASE_URL"]?.trim() || null;
    const secretKey =
      process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() ||
      process.env["SUPABASE_SECRET_KEY"]?.trim() ||
      null;

    // The browser bundle compiles VITE_* at build time; mirror the same lookup the
    // client uses so the comparison is truthful. If the build did not inline them,
    // fall back to the equivalent server variables instead of reporting "missing".
    const viteUrl = (import.meta.env?.["VITE_SUPABASE_URL"] as string | undefined)?.trim();
    const viteKey = (
      import.meta.env?.["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined
    )?.trim();
    const publicUrl = viteUrl || process.env["SUPABASE_URL"]?.trim() || null;
    const publicKey = viteKey || process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() || null;
    const publicSource = viteUrl && viteKey ? "build-time VITE_*" : "server SUPABASE_*";

    checks.push({
      id: "public-env",
      label: "Browser Supabase URL/key",
      ok: Boolean(publicUrl && publicKey),
      detail: publicUrl
        ? `${publicUrl} · key ${maskKey(publicKey)} · via ${publicSource}`
        : "VITE_SUPABASE_URL / SUPABASE_URL not configured",
    });

    checks.push({
      id: "server-env",
      label: "Server Supabase URL/key",
      ok: Boolean(serverUrl && secretKey),
      detail: serverUrl
        ? `${serverUrl} · key ${maskKey(secretKey)}`
        : "SUPABASE_URL missing on the server",
    });

    const serverProjectRef = projectRefOf(serverUrl);
    const publicProjectRef = projectRefOf(publicUrl);
    const projectMismatch =
      serverProjectRef && publicProjectRef ? serverProjectRef !== publicProjectRef : null;

    checks.push({
      id: "project-match",
      label: "Browser and server use the same project",
      ok: projectMismatch === false,
      detail:
        projectMismatch === null
          ? "Cannot compare (one of the URLs is missing)"
          : projectMismatch
            ? `Mismatch: browser ${publicProjectRef} vs server ${serverProjectRef} — the game and the dashboard use different databases`
            : `Both use ${serverProjectRef}`,
    });

    let serverRowCount: number | null = null;
    let serverSampleNames: string[] = [];
    if (serverUrl && secretKey) {
      try {
        const { supabaseAdmin } = await import("@/lib/supabase-admin.server");
        const { data, error, count } = await supabaseAdmin
          .from("leaderboard")
          .select("player_name", { count: "exact" })
          .order("created_at", { ascending: false })
          .limit(5);
        if (error) {
          checks.push({
            id: "server-read",
            label: "Server can read the leaderboard table",
            ok: false,
            detail: explainServerError(error.message),
          });
        } else {
          serverRowCount = count ?? data?.length ?? 0;
          serverSampleNames = (data ?? [])
            .map((row) => (row as { player_name?: string }).player_name ?? "")
            .filter(Boolean);
          checks.push({
            id: "server-read",
            label: "Server can read the leaderboard table",
            ok: true,
            detail: `${serverRowCount} row(s)${serverSampleNames.length ? ` · e.g. ${serverSampleNames.join(", ")}` : ""}`,
          });
        }
      } catch (error) {
        checks.push({
          id: "server-read",
          label: "Server can read the leaderboard table",
          ok: false,
          detail: explainServerError(error instanceof Error ? error.message : "Read failed"),
        });
      }
    } else {
      checks.push({
        id: "server-read",
        label: "Server can read the leaderboard table",
        ok: false,
        detail:
          "Skipped — SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in the deployment",
      });
    }

    if (publicUrl && publicKey) {
      try {
        const response = await fetch(
          `${publicUrl.replace(/\/+$/, "")}/rest/v1/leaderboard?select=id&limit=1`,
          { headers: { apikey: publicKey, accept: "application/json" } },
        );
        const body = await response.text();
        const rows = (() => {
          try {
            const parsed = JSON.parse(body);
            return Array.isArray(parsed) ? parsed.length : null;
          } catch {
            return null;
          }
        })();
        checks.push({
          id: "public-read",
          label: "Browser key can read the leaderboard table",
          ok: response.ok,
          detail: response.ok
            ? `HTTP ${response.status}${
                rows === null
                  ? ""
                  : rows > 0
                    ? " · rows visible"
                    : " · ZERO rows visible (read policy filters every row, or the table is empty)"
              }`
            : `HTTP ${response.status} · ${body.slice(0, 160)}`,
        });
      } catch (error) {
        checks.push({
          id: "public-read",
          label: "Browser key can read the leaderboard table",
          ok: false,
          detail: error instanceof Error ? error.message : "Request failed",
        });
      }
    }

    return {
      ok: checks.every((check) => check.ok),
      checks,
      serverRowCount,
      serverSampleNames,
      publicProjectRef,
      serverProjectRef,
      projectMismatch,
      probedAt: new Date().toISOString(),
    };
  });
