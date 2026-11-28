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
  const expectedUser = process.env["ADMIN_USERNAME"];
  const expectedPass = process.env["ADMIN_PASSWORD"];
  if (!expectedUser || !expectedPass) return false;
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

// Admin database operations use a server-only Supabase secret key.
async function getAdminSupabaseClient() {
  const { supabaseAdmin } = await import("@/lib/supabase-admin.server");
  return supabaseAdmin;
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
