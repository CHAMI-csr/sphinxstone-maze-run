import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const AuthSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
});

const DeleteEntrySchema = AuthSchema.extend({
  id: z.string().uuid(),
});

const ClearBoardSchema = AuthSchema.extend({
  scope: z.enum(["all", "chamber1_only"]).default("all"),
});

function isValidAdmin(username: string, password: string): boolean {
  const expectedUser = process.env["ADMIN_USERNAME"] || "Admin";
  const expectedPass = process.env["ADMIN_PASSWORD"] || "Chiki@2026";
  return username === expectedUser && password === expectedPass;
}

export const adminVerifyLogin = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => AuthSchema.parse(d))
  .handler(async ({ data }) => {
    if (!isValidAdmin(data.username, data.password)) {
      return { ok: false as const, error: "Invalid Admin credentials. Access Denied." };
    }
    return { ok: true as const };
  });

// Helper: get a Supabase client with the best available key (service role > secret > publishable)
async function getAdminSupabaseClient() {
  const url = process.env["SUPABASE_URL"];
  // Support both naming conventions: SUPABASE_SERVICE_ROLE_KEY (classic) and SUPABASE_SECRET_KEY (Lovable new)
  const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"];
  const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];

  if (!url) throw new Error("SUPABASE_URL not set");

  // Prefer service role key (full bypass); fall back to publishable key (Lovable gateway)
  const key = serviceKey || publishableKey;
  if (!key) throw new Error("No Supabase key available (SUPABASE_SERVICE_ROLE_KEY or SUPABASE_PUBLISHABLE_KEY)");

  if (serviceKey) {
    // Use the pre-built admin client which uses service role key
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin;
  }

  // Build a fresh client with publishable key — on Lovable's platform the server-side
  // publishable key routes through their connector gateway with elevated permissions
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, key, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
        );
        if (init?.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
        // Strip bearer auth for new opaque keys — only send apikey header
        if (key.startsWith("sb_")) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const adminDeleteLeaderboardEntry = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => DeleteEntrySchema.parse(d))
  .handler(async ({ data }) => {
    if (!isValidAdmin(data.username, data.password)) {
      return { ok: false as const, error: "Unauthorized admin credentials." };
    }

    try {
      const db = await getAdminSupabaseClient();
      const { error } = await db.from("leaderboard").delete().eq("id", data.id);
      if (error) return { ok: false as const, error: error.message };
      return { ok: true as const };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "Delete failed" };
    }
  });

export const adminClearLeaderboard = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ClearBoardSchema.parse(d))
  .handler(async ({ data }) => {
    if (!isValidAdmin(data.username, data.password)) {
      return { ok: false as const, error: "Unauthorized admin credentials." };
    }

    try {
      const db = await getAdminSupabaseClient();
      let query = db.from("leaderboard").delete({ count: "exact" });
      if (data.scope === "chamber1_only") {
        query = query.eq("chamber", 1);
      } else {
        query = query.gte("chamber", 1);
      }

      const { error, count } = await query;
      if (error) return { ok: false as const, error: error.message };
      return { ok: true as const, deletedCount: count ?? 0 };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "Clear failed" };
    }
  });
