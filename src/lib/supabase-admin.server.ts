import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function createSupabaseAdminClient() {
  const url = process.env["SUPABASE_URL"];
  const secretKey = process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"];
  if (!url || !secretKey) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) for admin database actions.");
  }

  const fetchWithKey: typeof fetch = (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    if (secretKey.startsWith("sb_secret_") && headers.get("Authorization") === `Bearer ${secretKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", secretKey);
    return fetch(input, { ...init, headers });
  };

  return createClient<Database>(url, secretKey, {
    global: { fetch: fetchWithKey },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

let client: ReturnType<typeof createSupabaseAdminClient> | undefined;

export const supabaseAdmin = new Proxy({} as ReturnType<typeof createSupabaseAdminClient>, {
  get(_target, property, receiver) {
    client ??= createSupabaseAdminClient();
    return Reflect.get(client, property, receiver);
  },
});
