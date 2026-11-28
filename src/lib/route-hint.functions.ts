import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  map: z.string().max(20_000),
  position: z.string().max(100),
  facing: z.string().max(20),
});

export const getRouteHint = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }) => {
    return {
      ok: true as const,
      text: `Spirit compass active from ${data.position} facing ${data.facing}. Follow the golden trail.`,
    };
  });
