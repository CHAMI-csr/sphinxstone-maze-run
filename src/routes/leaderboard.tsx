import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { loadLeaderboardRows } from "@/lib/leaderboard-read.functions";
import { getLeaderboardDiagnostics } from "@/lib/leaderboard-diagnostics.functions";
import {
  loadBoard,
  matchesNameSearch,
  normalizeName,
  searchableName,
} from "@/lib/leaderboard-board";
import { toRoman } from "@/game/maze";

export const Route = createFileRoute("/leaderboard")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Hall of Pharaohs — Live Tournament Leaderboard" },
      {
        name: "description",
        content: "Real-time full-screen tournament dashboard for Tomb of Anubis.",
      },
    ],
  }),
  component: LiveLeaderboardPage,
});

interface LeaderboardEntry {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

const gold = "#f2c14e";
const panel: React.CSSProperties = {
  background: "linear-gradient(160deg, rgba(32,18,8,0.94), rgba(16,9,4,0.96))",
  border: `1px solid rgba(242,193,78,0.55)`,
  boxShadow: "0 10px 36px rgba(0,0,0,0.65)",
  borderRadius: 10,
};

function fmtDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function DiagnosticsPanel({
  query,
}: {
  query: {
    isFetching: boolean;
    isError: boolean;
    data?: Awaited<ReturnType<typeof getLeaderboardDiagnostics>> | undefined;
    error: unknown;
    refetch: () => void;
  };
}) {
  // Diagnostics live behind a server function; if even that cannot run, say so.
  if (query.isError && !query.data) {
    return (
      <div
        style={{
          marginTop: 16,
          textAlign: "left",
          border: "1px solid rgba(255,82,82,0.5)",
          background: "rgba(255,82,82,0.08)",
          padding: "12px 14px",
          borderRadius: 6,
          fontSize: 12,
        }}
      >
        Connection check could not run
        {query.error instanceof Error ? `: ${query.error.message}` : "."} The server functions are
        not responding, so this deployment cannot read the leaderboard at all.
      </div>
    );
  }

  return (
    <div
      style={{
        marginTop: 16,
        textAlign: "left",
        border: "1px solid rgba(242,193,78,0.35)",
        background: "rgba(0,0,0,0.3)",
        padding: "14px 16px",
        borderRadius: 6,
        fontSize: 12,
        lineHeight: 1.6,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          alignItems: "center",
          marginBottom: 10,
        }}
      >
        <strong style={{ color: gold, letterSpacing: 1 }}>CONNECTION CHECK</strong>
        <button
          onClick={() => query.refetch()}
          style={{
            background: "transparent",
            border: "1px solid rgba(242,193,78,0.4)",
            color: gold,
            borderRadius: 4,
            padding: "4px 10px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          {query.isFetching ? "checking…" : "re-run"}
        </button>
      </div>
      {!query.data ? (
        <div style={{ opacity: 0.75 }}>{query.isFetching ? "Checking…" : "No result"}</div>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {query.data.checks.map((check) => (
            <li key={check.id} style={{ marginBottom: 6 }}>
              <span style={{ color: check.ok ? "#81c784" : "#ff8a80" }}>
                {check.ok ? "✔" : "✘"} {check.label}
              </span>
              <div style={{ opacity: 0.75 }}>{check.detail}</div>
            </li>
          ))}
        </ul>
      )}
      {query.data && query.data.serverRowCount === 0 && (
        <p style={{ margin: "10px 0 0", color: "#ffb74d" }}>
          Both keys reach the same project, but the table is genuinely empty — the score is not
          being written when a run ends.
        </p>
      )}
    </div>
  );
}

function LiveLeaderboardPage() {
  const qc = useQueryClient();
  const channelId = useId();
  const [viewMode, setViewMode] = useState<"rankings" | "feed">("rankings");
  const [search, setSearch] = useState("");
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "live" | "polling">(
    "connecting",
  );
  const rankingsBodyRef = useRef<HTMLTableSectionElement>(null);
  const previousRowTopsRef = useRef(new Map<string, number>());

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Supabase Realtime listener for instant updates whenever any player submits or admin clears
  useEffect(() => {
    const channel = supabase
      .channel(`fullscreen-leaderboard-live-${channelId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "leaderboard" }, () => {
        qc.invalidateQueries({ queryKey: ["live_leaderboard_all"] });
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeStatus("live");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeStatus("polling");
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc, channelId]);

  const {
    data: boardData,
    isLoading,
    isError,
    dataUpdatedAt,
    refetch,
  } = useQuery({
    queryKey: ["live_leaderboard_all"],
    refetchInterval: autoRefresh ? 3000 : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    retry: 2,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const selectColumns = "id, player_name, chamber, seconds, steps, mode, created_at";
      return loadBoard({
        readRanked: async () =>
          (await supabase
            .from("leaderboard")
            .select(selectColumns)
            .order("chamber", { ascending: false })
            .order("seconds", { ascending: true })
            .order("steps", { ascending: true })
            .limit(500)) as unknown as {
            data: LeaderboardEntry[] | null;
            error: { message: string } | null;
          },
        readFeed: async () =>
          (await supabase
            .from("leaderboard")
            .select(selectColumns)
            .order("created_at", { ascending: false })
            .limit(200)) as unknown as {
            data: LeaderboardEntry[] | null;
            error: { message: string } | null;
          },
        readServer: () => loadLeaderboardRows({ data: { limit: 500 } }),
      });
    },
  });

  const diagnostics = useQuery({
    queryKey: ["leaderboard_diagnostics"],
    enabled: showDiagnostics,
    retry: 0,
    staleTime: 0,
    queryFn: () => getLeaderboardDiagnostics({ data: {} }),
  });

  const lastUpdated = dataUpdatedAt > 0 ? new Date(dataUpdatedAt) : null;

  const uniqueRankings = useMemo(() => {
    if (!boardData?.ranked) return [];
    const map = new Map<string, LeaderboardEntry>();
    for (const row of boardData.ranked) {
      const key = normalizeName(row.player_name) || row.id;
      const existing = map.get(key);
      if (
        !existing ||
        row.chamber > existing.chamber ||
        (row.chamber === existing.chamber && row.seconds < existing.seconds) ||
        (row.chamber === existing.chamber &&
          row.seconds === existing.seconds &&
          row.steps < existing.steps)
      ) {
        map.set(key, row);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.chamber !== a.chamber) return b.chamber - a.chamber;
      if (a.seconds !== b.seconds) return a.seconds - b.seconds;
      return a.steps - b.steps;
    });
  }, [boardData]);

  const filteredList = useMemo(() => {
    const base = viewMode === "rankings" ? uniqueRankings : (boardData?.feed ?? []);
    if (!searchableName(search)) return base;
    return base.filter((r) => matchesNameSearch(r.player_name, search));
  }, [viewMode, uniqueRankings, boardData, search]);

  useLayoutEffect(() => {
    const rows =
      rankingsBodyRef.current?.querySelectorAll<HTMLTableRowElement>("tr[data-player-key]");
    if (!rows) return;

    const nextTops = new Map<string, number>();
    rows.forEach((row) => {
      const playerKey = row.dataset["playerKey"];
      if (!playerKey) return;
      const top = row.getBoundingClientRect().top;
      const previousTop = previousRowTopsRef.current.get(playerKey);
      nextTops.set(playerKey, top);

      // FLIP animation: rows smoothly travel from their old rank to the new rank.
      if (viewMode === "rankings" && previousTop !== undefined) {
        const distance = previousTop - top;
        if (Math.abs(distance) > 2) {
          row.animate(
            [
              { transform: `translateY(${distance}px)`, boxShadow: "0 0 20px rgba(242,193,78,.5)" },
              { transform: "translateY(0)", boxShadow: "0 0 0 rgba(242,193,78,0)" },
            ],
            { duration: 850, easing: "cubic-bezier(.2,.8,.2,1)" },
          );
        }
      }
    });
    previousRowTopsRef.current = nextTops;
  }, [filteredList, viewMode]);

  const stats = useMemo(() => {
    const totalRuns = boardData?.ranked.length ?? 0;
    const totalExplorers = uniqueRankings.length;
    const topChampion = uniqueRankings[0] ?? null;
    const highestChamber = topChampion?.chamber ?? 0;
    return { totalRuns, totalExplorers, topChampion, highestChamber };
  }, [boardData, uniqueRankings]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        width: "100%",
        background: "radial-gradient(ellipse at top, #271508 0%, #100803 55%, #070301 100%)",
        color: "#f6e3b4",
        fontFamily: "Georgia, 'Times New Roman', serif",
        padding: "20px 24px 36px",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: 1400, margin: "0 auto", display: "grid", gap: 20 }}>
        {/* Top Broadcast Bar */}
        <header
          style={{
            ...panel,
            padding: "18px 24px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ fontSize: 38, color: gold, lineHeight: 1 }}>𓂀</div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, letterSpacing: 2.5, color: gold, opacity: 0.85 }}>
                  TOMB OF ANUBIS · TOURNAMENT BROADCAST
                </span>
                <span
                  style={{
                    fontSize: 11,
                    padding: "2px 9px",
                    borderRadius: 999,
                    background: autoRefresh ? "rgba(76,175,80,0.18)" : "rgba(255,152,0,0.18)",
                    border: `1px solid ${autoRefresh ? "#4caf50" : "#ff9800"}`,
                    color: autoRefresh ? "#81c784" : "#ffb74d",
                    letterSpacing: 1,
                    fontWeight: "bold",
                  }}
                >
                  {autoRefresh
                    ? realtimeStatus === "live"
                      ? "● LIVE REALTIME (3s SYNC)"
                      : "● LIVE AUTO-UPDATE (3s)"
                    : "⏸ PAUSED"}
                </span>
              </div>
              <h1 style={{ margin: "4px 0 0", fontSize: 28, letterSpacing: 3, color: gold }}>
                HALL OF PHARAOHS DASHBOARD
              </h1>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, opacity: 0.7 }}>
              {isError && boardData
                ? "Reconnecting…"
                : lastUpdated
                  ? `Updated ${lastUpdated.toLocaleTimeString()}`
                  : "Connecting…"}
            </span>
            {boardData?.usedServerFallback && (
              <span
                title="The public browser key cannot read the leaderboard table. Rows are being read through the server key instead."
                style={{
                  fontSize: 11,
                  color: "#ffb74d",
                  border: "1px solid rgba(255,183,77,0.5)",
                  borderRadius: 4,
                  padding: "3px 8px",
                }}
              >
                ● SERVER READ
              </span>
            )}
            <button
              onClick={() => setAutoRefresh((v) => !v)}
              style={{
                background: "rgba(242,193,78,0.1)",
                border: `1px solid ${gold}`,
                color: gold,
                padding: "8px 14px",
                borderRadius: 6,
                cursor: "pointer",
                fontFamily: "inherit",
                fontSize: 12,
                fontWeight: "bold",
              }}
            >
              {autoRefresh ? "⏸ Pause Live" : "▶ Resume Live"}
            </button>
            <button
              onClick={() => refetch()}
              style={{
                background: "rgba(242,193,78,0.1)",
                border: `1px solid ${gold}`,
                color: gold,
                padding: "8px 14px",
                borderRadius: 6,
                cursor: "pointer",
                fontFamily: "inherit",
                fontSize: 12,
                fontWeight: "bold",
              }}
            >
              🔄 Refresh
            </button>
            <button
              onClick={toggleFullscreen}
              style={{
                background: gold,
                border: `1px solid ${gold}`,
                color: "#241205",
                padding: "8px 16px",
                borderRadius: 6,
                cursor: "pointer",
                fontFamily: "inherit",
                fontSize: 13,
                fontWeight: "bold",
                letterSpacing: 1,
              }}
            >
              {isFullscreen ? "🗗 Exit Full Screen" : "⛶ Full Screen"}
            </button>
            <a
              href="/"
              style={{
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(242,193,78,0.45)",
                color: "#f6e3b4",
                padding: "8px 14px",
                borderRadius: 6,
                textDecoration: "none",
                fontSize: 13,
                fontWeight: "bold",
              }}
            >
              🎮 Play Game
            </a>
          </div>
        </header>

        {/* KPI Overview Strip */}
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 14,
          }}
        >
          <div style={{ ...panel, padding: "16px 20px" }}>
            <div style={{ fontSize: 11, letterSpacing: 1.5, opacity: 0.72 }}>REIGNING PHARAOH</div>
            <div
              style={{
                fontSize: 22,
                color: gold,
                fontWeight: "bold",
                marginTop: 4,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {stats.topChampion ? `👑 ${stats.topChampion.player_name}` : "—"}
            </div>
          </div>
          <div style={{ ...panel, padding: "16px 20px" }}>
            <div style={{ fontSize: 11, letterSpacing: 1.5, opacity: 0.72 }}>
              HIGHEST CHAMBER CLEARED
            </div>
            <div style={{ fontSize: 22, color: gold, fontWeight: "bold", marginTop: 4 }}>
              {stats.highestChamber > 0
                ? `Chamber ${toRoman(stats.highestChamber)} (${stats.highestChamber})`
                : "—"}
            </div>
          </div>
          <div style={{ ...panel, padding: "16px 20px" }}>
            <div style={{ fontSize: 11, letterSpacing: 1.5, opacity: 0.72 }}>UNIQUE EXPLORERS</div>
            <div style={{ fontSize: 22, color: "#80cbc4", fontWeight: "bold", marginTop: 4 }}>
              {stats.totalExplorers}
            </div>
          </div>
          <div style={{ ...panel, padding: "16px 20px" }}>
            <div style={{ fontSize: 11, letterSpacing: 1.5, opacity: 0.72 }}>
              TOTAL RECORDED RUNS
            </div>
            <div style={{ fontSize: 22, color: "#f6e3b4", fontWeight: "bold", marginTop: 4 }}>
              {stats.totalRuns}
            </div>
          </div>
        </section>

        {/* Top 3 Champions Podium */}
        {uniqueRankings.length > 0 && (
          <section
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 16,
            }}
          >
            {uniqueRankings.slice(0, 3).map((champ, idx) => {
              const medals = [
                "🥇 1ST PLACE · GRAND PHARAOH",
                "🥈 2ND PLACE · HIGH VIZIER",
                "🥉 3RD PLACE · ROYAL GUARD",
              ];
              const borders = ["#ffd700", "#cfd8dc", "#cd7f32"];
              return (
                <div
                  key={champ.id}
                  style={{
                    ...panel,
                    border: `2px solid ${borders[idx]}`,
                    padding: "20px 22px",
                    background:
                      idx === 0
                        ? "linear-gradient(155deg, rgba(66,42,10,0.96), rgba(22,12,4,0.98))"
                        : panel.background,
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      letterSpacing: 1.5,
                      color: borders[idx],
                      fontWeight: "bold",
                    }}
                  >
                    {medals[idx]}
                  </div>
                  <div
                    style={{
                      fontSize: 24,
                      fontWeight: "bold",
                      margin: "8px 0 6px",
                      color: "#fff5d6",
                    }}
                  >
                    {champ.player_name}
                  </div>
                  <div style={{ display: "flex", gap: 18, fontSize: 14, color: gold }}>
                    <span>Chamber {champ.chamber}</span>
                    <span>⏱ {fmtDuration(champ.seconds)}</span>
                    <span>👣 {champ.steps} steps</span>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* Controls & Full Leaderboard Table */}
        <section style={{ ...panel, padding: "22px 24px" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
              marginBottom: 16,
            }}
          >
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => setViewMode("rankings")}
                style={{
                  padding: "9px 16px",
                  borderRadius: 6,
                  border: `1px solid ${gold}`,
                  background: viewMode === "rankings" ? gold : "transparent",
                  color: viewMode === "rankings" ? "#241205" : gold,
                  fontWeight: "bold",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 13,
                }}
              >
                🏆 Top Explorers (Best Run)
              </button>
              <button
                onClick={() => setViewMode("feed")}
                style={{
                  padding: "9px 16px",
                  borderRadius: 6,
                  border: `1px solid ${gold}`,
                  background: viewMode === "feed" ? gold : "transparent",
                  color: viewMode === "feed" ? "#241205" : gold,
                  fontWeight: "bold",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 13,
                }}
              >
                ⚡ Live Runs Feed
              </button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearch("");
                }}
                placeholder="Search explorer name…"
                aria-label="Search explorer name"
                style={{
                  background: "rgba(12,6,2,0.85)",
                  border: "1px solid rgba(242,193,78,0.45)",
                  color: "#f6e3b4",
                  padding: "9px 14px",
                  borderRadius: 6,
                  width: "min(280px, 100%)",
                  fontFamily: "inherit",
                  fontSize: 14,
                }}
              />
              {search && (
                <>
                  <span style={{ fontSize: 12, opacity: 0.75, color: gold }}>
                    {filteredList.length} match{filteredList.length === 1 ? "" : "es"}
                  </span>
                  <button
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    style={{
                      background: "transparent",
                      border: "1px solid rgba(242,193,78,0.45)",
                      color: gold,
                      padding: "8px 12px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: 12,
                      fontWeight: "bold",
                    }}
                  >
                    ✕ Clear
                  </button>
                </>
              )}
            </div>
          </div>

          {isLoading && !boardData ? (
            <p style={{ textAlign: "center", padding: 48, color: gold, fontSize: 16 }}>
              Unrolling live temple records…
            </p>
          ) : isError && !boardData ? (
            <p style={{ textAlign: "center", padding: 48, color: "#ff8a80", fontSize: 16 }}>
              Could not reach the temple records database. Retrying automatically…
            </p>
          ) : filteredList.length === 0 ? (
            <div style={{ textAlign: "center", padding: 40, opacity: 0.8, fontSize: 15 }}>
              {search ? (
                <p style={{ margin: 0 }}>No explorers match your search.</p>
              ) : (
                <>
                  <p style={{ margin: 0, fontSize: 16 }}>
                    No expedition scores recorded yet. Enter the Tomb to claim #1!
                  </p>
                  {boardData?.diagnostic === "server-unavailable" && boardData.serverError && (
                    <p style={{ margin: "12px 0 0", color: "#ffb74d", fontSize: 13 }}>
                      Server read unavailable: {boardData.serverError}
                    </p>
                  )}
                  {boardData?.diagnostic === "public-error" && boardData.publicError && (
                    <p style={{ margin: "12px 0 0", color: "#ff8a80", fontSize: 13 }}>
                      Browser read failed: {boardData.publicError}
                    </p>
                  )}
                  <button
                    onClick={() => setShowDiagnostics((value) => !value)}
                    style={{
                      marginTop: 18,
                      background: "transparent",
                      border: "1px solid rgba(242,193,78,0.5)",
                      color: gold,
                      padding: "8px 14px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: 12,
                      fontWeight: "bold",
                    }}
                  >
                    {showDiagnostics ? "Hide connection check" : "🔍 Run connection check"}
                  </button>
                  {showDiagnostics && <DiagnosticsPanel query={diagnostics} />}
                </>
              )}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
                <thead>
                  <tr
                    style={{
                      borderBottom: "2px solid rgba(242,193,78,0.4)",
                      color: gold,
                      textAlign: "left",
                      fontSize: 13,
                      letterSpacing: 1,
                    }}
                  >
                    <th style={{ padding: "12px 10px" }}>
                      {viewMode === "rankings" ? "RANK" : "#"}
                    </th>
                    <th style={{ padding: "12px 10px" }}>EXPLORER</th>
                    <th style={{ padding: "12px 10px", textAlign: "center" }}>CHAMBER CONQUERED</th>
                    <th style={{ padding: "12px 10px", textAlign: "right" }}>TIME</th>
                    <th style={{ padding: "12px 10px", textAlign: "right" }}>STEPS</th>
                    <th style={{ padding: "12px 10px", textAlign: "right" }}>RECORDED AT</th>
                  </tr>
                </thead>
                <tbody ref={rankingsBodyRef}>
                  {filteredList.slice(0, 100).map((row, idx) => {
                    const rankDisplay =
                      viewMode === "rankings"
                        ? idx === 0
                          ? "🥇 1"
                          : idx === 1
                            ? "🥈 2"
                            : idx === 2
                              ? "🥉 3"
                              : `${idx + 1}`
                        : `${idx + 1}`;
                    return (
                      <tr
                        key={`${viewMode}-${row.id}`}
                        data-player-key={normalizeName(row.player_name) || row.id}
                        style={{
                          borderBottom: "1px solid rgba(242,193,78,0.14)",
                          background:
                            viewMode === "rankings" && idx < 3
                              ? "rgba(242,193,78,0.07)"
                              : "transparent",
                        }}
                      >
                        <td style={{ padding: "12px 10px", fontWeight: "bold", color: gold }}>
                          {rankDisplay}
                        </td>
                        <td
                          style={{
                            padding: "12px 10px",
                            fontWeight: idx < 3 ? "bold" : "normal",
                            fontSize: 16,
                          }}
                        >
                          {row.player_name}
                        </td>
                        <td style={{ padding: "12px 10px", textAlign: "center", color: gold }}>
                          Chamber {toRoman(row.chamber)} ({row.chamber})
                        </td>
                        <td
                          style={{
                            padding: "12px 10px",
                            textAlign: "right",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {fmtDuration(row.seconds)}
                        </td>
                        <td
                          style={{
                            padding: "12px 10px",
                            textAlign: "right",
                            opacity: 0.85,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {row.steps}
                        </td>
                        <td
                          style={{
                            padding: "12px 10px",
                            textAlign: "right",
                            fontSize: 12,
                            opacity: 0.65,
                          }}
                        >
                          {new Date(row.created_at).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
