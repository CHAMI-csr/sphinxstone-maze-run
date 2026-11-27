import { createFileRoute } from "@tanstack/react-router";
import { MazeGame } from "../game/MazeGame";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Tomb of Anubis — 3D Egyptian Maze Puzzle" },
      { name: "description", content: "Find the sacred ankhs and escape the pharaoh's tomb in this 3D maze puzzle." },
      { property: "og:title", content: "Tomb of Anubis — 3D Egyptian Maze Puzzle" },
      { property: "og:description", content: "Find the sacred ankhs and escape the pharaoh's tomb." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MazeGame,
});
