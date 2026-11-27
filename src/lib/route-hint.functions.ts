import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

const Input = z.object({
  screenshot: z.string().startsWith("data:image/").max(3_000_000),
  map: z.string().max(20_000),
  position: z.string().max(100),
  facing: z.string().max(20),
});

const INSTRUCTIONS = `You are the spirit guide of an Egyptian tomb maze game.
You get a screenshot of the player's current view and an exact text map of the chamber.
Map legend: # wall, . floor, P player, A uncollected ankh, X exit pyramid. North is up (row 0), east is right.
Find the shortest path that only walks on floor tiles from P to the nearest A. Never pass through walls.
Reply in at most 4 short lines: first the route as compressed compass moves (e.g. "North 3 → East 2 → South 1"),
then one mystical-sounding sentence of encouragement. Plain text only.`;

export const getRouteHint = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }) => {
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, error: "The AI guide is not configured." };
    const { createResponsesCall } = await import("./ai/responses.server");
    try {
      const { result } = createResponsesCall(
        getRequest(),
        { baseURL: "https://ai.gateway.lovable.dev/v1", apiKey, model: "openai/gpt-6-astra" },
        [
          {
            role: "user",
            content: [
              { type: "text", text: `Player at ${data.position}, facing ${data.facing}.\nMap:\n${data.map}` },
              { type: "image", image: new URL(data.screenshot) },
            ],
          },
        ],
        INSTRUCTIONS,
      );
      const text = (await result.text).trim();
      if (!text) return { ok: false as const, error: "The spirits are silent. Try again later." };
      return { ok: true as const, text };
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      console.error("route hint failed", status, e);
      if (status === 429) return { ok: false as const, error: "Too many requests — wait a moment and ask again." };
      if (status === 402) return { ok: false as const, error: "AI credits are used up for this workspace." };
      if (status === 403) return { ok: false as const, error: "AI access is blocked for this workspace." };
      return { ok: false as const, error: "The guide could not answer right now." };
    }
  });
