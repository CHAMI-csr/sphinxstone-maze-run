import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function directSupabaseFetch(apiKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));

    // Supabase's new publishable keys are opaque and cannot be used as bearer JWTs.
    if (apiKey.startsWith("sb_publishable_") && headers.get("Authorization") === `Bearer ${apiKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", apiKey);
    return fetch(input, { ...init, headers });
  };
}

function createSupabaseClient() {
  const url = import.meta.env["VITE_SUPABASE_URL"];
  const apiKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !apiKey) {
    throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to connect your Supabase project.");
  }

  return createClient<Database>(url, apiKey, {
    global: { fetch: directSupabaseFetch(apiKey) },
    auth: { persistSession: true, autoRefreshToken: true },
  });
}

let client: ReturnType<typeof createSupabaseClient> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_target, property, receiver) {
    client ??= createSupabaseClient();
    return Reflect.get(client, property, receiver);
  },
});
