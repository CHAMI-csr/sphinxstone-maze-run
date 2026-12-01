import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The app is previewed through a proxied sandbox host, so the dev server must
  // accept that Host header instead of rejecting it with "Blocked request".
  server: { host: true, allowedHosts: true },
  preview: { host: true, allowedHosts: true },
  resolve: { tsconfigPaths: true },
  plugins: [tanstackStart({ server: { entry: "server" } }), nitro(), tailwindcss(), viteReact()],
});
