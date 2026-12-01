import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  getGameSettings,
  saveGameSettings,
  DEFAULT_SETTINGS,
  type GameSettings,
} from "@/game/settings";
import { toRoman } from "@/game/maze";
import { LiveSpectator } from "@/game/LiveSpectator";
import type { LivePlayerState } from "@/game/MazeGame";
import {
  adminClearLeaderboard,
  adminDeleteLeaderboardEntry,
  adminVerifyLogin,
} from "@/lib/leaderboard-admin.functions";
import { loadLeaderboardRows } from "@/lib/leaderboard-read.functions";
import { matchesNameSearch } from "@/lib/leaderboard-board";

export const Route = createFileRoute("/admin")({
  ssr: false,
  component: AdminPage,
});

const gold = "#f2c14e";
const panel: React.CSSProperties = {
  background: "rgba(25,14,6,0.92)",
  border: `1px solid ${gold}`,
  boxShadow: "0 4px 24px rgba(0,0,0,0.7)",
};
const btn: React.CSSProperties = {
  ...panel,
  color: gold,
  padding: "10px 18px",
  cursor: "pointer",
  fontFamily: "inherit",
  letterSpacing: 1.5,
  fontWeight: "bold",
  fontSize: 14,
  transition: "all 0.15s ease",
};

interface LeaderboardEntry {
  id: string;
  player_name: string;
  chamber: number;
  seconds: number;
  steps: number;
  mode: string;
  created_at: string;
}

function AdminPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Credentials stay in memory for this page only. Nothing is written to
  // localStorage/sessionStorage/cookies, and a refresh always asks to sign in again.
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  const [settings, setSettings] = useState<GameSettings>(() => getGameSettings());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const settingsChannelRef = useRef<RealtimeChannel | null>(null);
  const [activeTab, setActiveTab] = useState<"settings" | "leaderboard" | "live">("settings");
  const [livePlayers, setLivePlayers] = useState<LivePlayerState[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [liveConnection, setLiveConnection] = useState<"connecting" | "live" | "offline">(
    "connecting",
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [recordSearch, setRecordSearch] = useState("");
  const [serverReadIssue, setServerReadIssue] = useState<string | null>(null);

  const [adminMessage, setAdminMessage] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );
  const [confirmClearModal, setConfirmClearModal] = useState<"all" | "chamber1_only" | null>(null);
  const [confirmText, setConfirmText] = useState("");

  const adminChannelId = useId();

  // Older builds saved the admin username/password in the browser. Remove any leftovers.
  useEffect(() => {
    if (typeof window === "undefined") return;
    for (const key of ["pharaoh_admin_auth", "pharaoh_admin_user", "pharaoh_admin_pass"]) {
      try {
        sessionStorage.removeItem(key);
        localStorage.removeItem(key);
      } catch {
        // Storage may be unavailable; nothing to clean up.
      }
    }
  }, []);

  // Auto-dismiss admin messages after 5 seconds
  useEffect(() => {
    if (!adminMessage) return;
    const t = setTimeout(() => setAdminMessage(null), 5000);
    return () => clearTimeout(t);
  }, [adminMessage]);

  // Live Realtime updates on admin leaderboard tab
  useEffect(() => {
    if (!isAuthenticated) return;
    const channel = supabase
      .channel(`admin-leaderboard-live-${adminChannelId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "leaderboard" }, () => {
        qc.invalidateQueries({ queryKey: ["admin_leaderboard_all"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [isAuthenticated, qc, adminChannelId]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const channel = supabase.channel("game-admin-controls", {
      config: { private: false, presence: { key: "admin-settings" }, broadcast: { self: false } },
    });
    settingsChannelRef.current = channel;
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      const allowTryAgain = settingsRef.current.allowTryAgain;
      void channel
        .track({ role: "admin-controls", allowTryAgain })
        .then(() =>
          channel.send({ type: "broadcast", event: "game-settings", payload: { allowTryAgain } }),
        )
        .catch(() => {});
    });
    return () => {
      if (settingsChannelRef.current === channel) settingsChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const channel = supabase
      .channel("live-game-spectators", { config: { private: false, broadcast: { self: false } } })
      .on("broadcast", { event: "player-state" }, ({ payload }) => {
        const player = payload as LivePlayerState;
        if (
          !player?.sessionId ||
          !player.name ||
          player.name.length > 24 ||
          !Number.isFinite(player.sentAt) ||
          Date.now() - player.sentAt > 3000 ||
          !Number.isInteger(player.chamberIndex) ||
          player.chamberIndex < 0 ||
          player.chamberIndex > 50 ||
          !Number.isFinite(player.x) ||
          !Number.isFinite(player.y) ||
          !Number.isFinite(player.facing) ||
          !Array.isArray(player.enemies)
        )
          return;
        setLivePlayers((current) => [
          ...current.filter((entry) => entry.sessionId !== player.sessionId),
          player,
        ]);
        setSelectedPlayerId((current) => current ?? player.sessionId);
      })
      .subscribe((status) => {
        setLiveConnection(
          status === "SUBSCRIBED"
            ? "live"
            : status === "CHANNEL_ERROR" || status === "TIMED_OUT"
              ? "offline"
              : "connecting",
        );
      });

    const expireTimer = setInterval(() => {
      const cutoff = Date.now() - 3000;
      setLivePlayers((current) => current.filter((player) => player.sentAt >= cutoff));
    }, 1000);

    return () => {
      clearInterval(expireTimer);
      setLivePlayers([]);
      setSelectedPlayerId(null);
      setLiveConnection("offline");
      void supabase.removeChannel(channel);
    };
  }, [isAuthenticated]);

  // Fetch all leaderboard entries for admin moderation (auto-refresh every 4s)
  const {
    data: scores,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["admin_leaderboard_all"],
    enabled: isAuthenticated,
    refetchInterval: 4000,
    retry: 2,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leaderboard")
        .select("id, player_name, chamber, seconds, steps, mode, created_at")
        .order("created_at", { ascending: false });

      // Read through the server key whenever the browser read fails *or* comes back
      // empty: an empty result can be RLS filtering every row, not a real empty table.
      const publicEmpty = !error && (data?.length ?? 0) === 0;
      if (!error && data && !publicEmpty) return data as LeaderboardEntry[];

      const server = await loadLeaderboardRows({ data: { limit: 800 } });
      if (server.ok) {
        setServerReadIssue(server.unavailable ? (server.error ?? null) : null);
        return server.rows as LeaderboardEntry[];
      }

      // Both reads failed. Show the browser rows if we have any, otherwise explain why.
      if (!error && data) {
        setServerReadIssue(server.error ?? null);
        return data as LeaderboardEntry[];
      }
      setServerReadIssue(server.error ?? null);
      throw new Error(error?.message ?? server.error ?? "Could not read the leaderboard.");
    },
  });

  const getCreds = () => ({ username, password });

  // Delete single entry — tries server fn first (needs SERVICE_ROLE_KEY), falls back to direct client
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const creds = getCreds();
      let serverOk = false;
      try {
        const res = await adminDeleteLeaderboardEntry({ data: { ...creds, id } });
        if (res.ok) serverOk = true;
      } catch {
        // server fn unavailable, fall through to direct delete
      }

      if (!serverOk) {
        // Direct client-side delete as a fallback when database permissions allow it.
        const { error } = await supabase.from("leaderboard").delete().eq("id", id);
        if (error) {
          throw new Error(
            `Delete failed: ${error.message}. If this persists, add SUPABASE_SERVICE_ROLE_KEY to your project secrets.`,
          );
        }
      }
      return id;
    },
    onSuccess: () => {
      setAdminMessage({ type: "ok", text: "✓ Record deleted from leaderboard." });
      qc.invalidateQueries({ queryKey: ["admin_leaderboard_all"] });
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
      qc.invalidateQueries({ queryKey: ["live_leaderboard_all"] });
    },
    onError: (err) => {
      setAdminMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to delete record.",
      });
    },
  });

  // Clear leaderboard — tries server fn first, falls back to batched client deletes
  const clearMutation = useMutation({
    mutationFn: async (scope: "all" | "chamber1_only") => {
      const creds = getCreds();
      let serverOk = false;
      try {
        const res = await adminClearLeaderboard({ data: { ...creds, scope } });
        if (res.ok) serverOk = true;
      } catch {
        // server fn unavailable
      }

      if (!serverOk) {
        // Direct client-side delete (fetch all IDs then delete them)
        let query = supabase.from("leaderboard").select("id");
        if (scope === "chamber1_only") {
          query = query.eq("chamber", 1) as typeof query;
        }
        const { data: rows, error: fetchErr } = await query;
        if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
        if (!rows || rows.length === 0) return { ok: true as const, deletedCount: 0 };

        const ids = rows.map((r) => r.id);
        const { error: delErr } = await supabase.from("leaderboard").delete().in("id", ids);
        if (delErr) {
          throw new Error(
            `Clear failed: ${delErr.message}. Add SUPABASE_SERVICE_ROLE_KEY to project secrets for full admin access.`,
          );
        }
        return { ok: true as const, deletedCount: ids.length };
      }

      return { ok: true as const, deletedCount: 0 };
    },
    onSuccess: (_res, scope) => {
      setConfirmClearModal(null);
      setConfirmText("");
      setAdminMessage({
        type: "ok",
        text:
          scope === "all"
            ? "✓ Entire Hall of Pharaohs leaderboard has been cleared!"
            : "✓ All Chamber 1 entries cleared from leaderboard!",
      });
      qc.invalidateQueries({ queryKey: ["admin_leaderboard_all"] });
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
      qc.invalidateQueries({ queryKey: ["live_leaderboard_all"] });
    },
    onError: (err) => {
      setAdminMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to clear leaderboard.",
      });
    },
  });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError("");
    try {
      const res = await adminVerifyLogin({ data: { username, password } });
      if (res.ok) {
        // Keep the session in memory only — no credential is stored in the browser.
        setIsAuthenticated(true);
      } else {
        setLoginError(res.error);
      }
    } catch {
      setLoginError(
        "Could not verify admin credentials. Check the server connection and try again.",
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    setIsAuthenticated(false);
    setUsername("");
    setPassword("");
    setLoginError("");
    // Clear credentials left behind by older builds of this page.
    if (typeof window !== "undefined") {
      for (const key of ["pharaoh_admin_auth", "pharaoh_admin_user", "pharaoh_admin_pass"]) {
        try {
          sessionStorage.removeItem(key);
          localStorage.removeItem(key);
        } catch {
          // Storage may be unavailable; nothing else to clean up.
        }
      }
    }
  };

  const handleSaveSettings = () => {
    saveGameSettings(settings);
    publishTryAgainSetting(settings.allowTryAgain);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const publishTryAgainSetting = (allowTryAgain: boolean) => {
    const channel = settingsChannelRef.current;
    if (!channel) return;
    void channel.track({ role: "admin-controls", allowTryAgain }).catch(() => {});
    void channel
      .send({ type: "broadcast", event: "game-settings", payload: { allowTryAgain } })
      .catch(() => {});
  };

  const handleTryAgainSettingChange = (allowTryAgain: boolean) => {
    const nextSettings = { ...settings, allowTryAgain };
    setSettings(nextSettings);
    saveGameSettings(nextSettings);
    publishTryAgainSetting(allowTryAgain);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const recordQuery = recordSearch.trim();
  const visibleScores = (scores ?? []).filter((row) =>
    matchesNameSearch(row.player_name, recordQuery),
  );

  const activeLivePlayers = livePlayers.filter((player) => Date.now() - player.sentAt < 3000);
  const viewingPlayer =
    activeLivePlayers.find((player) => player.sessionId === selectedPlayerId) ??
    activeLivePlayers[0] ??
    null;

  const handleResetSettings = () => {
    setSettings(DEFAULT_SETTINGS);
    saveGameSettings(DEFAULT_SETTINGS);
    publishTryAgainSetting(DEFAULT_SETTINGS.allowTryAgain);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  if (!isAuthenticated) {
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          background: "#0c0603",
          fontFamily: "Georgia, 'Times New Roman', serif",
          color: "#f6e3b4",
          display: "grid",
          placeItems: "center",
          padding: 16,
        }}
      >
        <div
          style={{ ...panel, width: "min(420px, 92vw)", padding: "36px 28px", textAlign: "center" }}
        >
          <div style={{ fontSize: 36, color: gold }}>𓂀 ⚙️</div>
          <h1 style={{ color: gold, letterSpacing: 3, margin: "8px 0 20px 0", fontSize: 24 }}>
            SANCTUM OF THE HIGH PRIEST
          </h1>
          <p style={{ fontSize: 13, opacity: 0.8, marginBottom: 24 }}>
            ENTER ADMIN CREDENTIALS TO ACCESS TOMB CONTROLS
          </p>

          <form
            onSubmit={handleLogin}
            autoComplete="off"
            style={{ display: "grid", gap: 14, textAlign: "left" }}
          >
            <div>
              <label
                style={{
                  fontSize: 12,
                  color: gold,
                  letterSpacing: 1,
                  display: "block",
                  marginBottom: 4,
                }}
              >
                USERNAME
              </label>
              <input
                type="text"
                name="tomb-admin-user"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Admin"
                autoComplete="off"
                required
                style={{
                  ...panel,
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "10px 12px",
                  color: "#f6e3b4",
                  fontFamily: "inherit",
                }}
              />
            </div>

            <div>
              <label
                style={{
                  fontSize: 12,
                  color: gold,
                  letterSpacing: 1,
                  display: "block",
                  marginBottom: 4,
                }}
              >
                PASSWORD
              </label>
              <input
                type="password"
                name="tomb-admin-pass"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                autoComplete="new-password"
                required
                style={{
                  ...panel,
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "10px 12px",
                  color: "#f6e3b4",
                  fontFamily: "inherit",
                }}
              />
            </div>

            {loginError && (
              <p style={{ color: "#ff5252", fontSize: 13, margin: "4px 0" }}>{loginError}</p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              style={{ ...btn, background: gold, color: "#2a1606", marginTop: 8 }}
            >
              {loginLoading ? "VERIFYING..." : "AUTHENTICATE ADMIN"}
            </button>
          </form>

          <p style={{ marginTop: 16, fontSize: 11, opacity: 0.6, lineHeight: 1.5 }}>
            Credentials are checked on the server and are never stored in this browser.
          </p>

          <div style={{ marginTop: 12, display: "flex", justifyContent: "center", gap: 16 }}>
            <button
              onClick={() => navigate({ to: "/" })}
              style={{
                background: "none",
                border: "none",
                color: "#f6e3b4",
                textDecoration: "underline",
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              ← Return to Tomb of Anubis
            </button>
            <a href="/leaderboard" style={{ color: "#80cbc4", fontSize: 13 }}>
              📺 Live Leaderboard
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#0c0603",
        fontFamily: "Georgia, 'Times New Roman', serif",
        color: "#f6e3b4",
        padding: "24px 16px",
      }}
    >
      <div style={{ maxWidth: 1040, margin: "0 auto" }}>
        {/* Header */}
        <div
          style={{
            ...panel,
            padding: "20px 24px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 14,
            marginBottom: 20,
          }}
        >
          <div>
            <div style={{ fontSize: 13, letterSpacing: 2, color: gold, opacity: 0.8 }}>
              PHARAOH ADMIN DASHBOARD
            </div>
            <h1 style={{ margin: "4px 0 0 0", fontSize: 24, letterSpacing: 2, color: gold }}>
              TOMB OF ANUBIS CONTROL CENTER
            </h1>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              style={{
                ...btn,
                background: activeTab === "settings" ? gold : panel.background,
                color: activeTab === "settings" ? "#2a1606" : gold,
              }}
              onClick={() => setActiveTab("settings")}
            >
              ⚙️ Game Settings
            </button>
            <button
              style={{
                ...btn,
                background: activeTab === "leaderboard" ? gold : panel.background,
                color: activeTab === "leaderboard" ? "#2a1606" : gold,
              }}
              onClick={() => setActiveTab("leaderboard")}
            >
              🏆 Leaderboard Manager
            </button>
            <button
              style={{
                ...btn,
                background: activeTab === "live" ? gold : panel.background,
                color: activeTab === "live" ? "#2a1606" : gold,
              }}
              onClick={() => setActiveTab("live")}
            >
              Live Players
            </button>
            <a
              href="/leaderboard"
              target="_blank"
              rel="noopener noreferrer"
              style={{ ...btn, textDecoration: "none", color: "#80cbc4", borderColor: "#80cbc4" }}
            >
              📺 Live Dashboard ↗
            </a>
            <button
              style={{ ...btn, borderColor: "#ff5252", color: "#ff8a80" }}
              onClick={handleLogout}
            >
              Logout
            </button>
            <button
              style={{ ...btn, background: gold, color: "#2a1606" }}
              onClick={() => navigate({ to: "/" })}
            >
              Play Game ➔
            </button>
          </div>
        </div>

        {activeTab === "live" && (
          <section style={{ ...panel, padding: "22px 24px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
                marginBottom: 16,
              }}
            >
              <div>
                <h2 style={{ color: gold, letterSpacing: 2, margin: 0, fontSize: 20 }}>
                  LIVE PLAYER SPECTATOR
                </h2>
                <div
                  style={{
                    marginTop: 6,
                    fontSize: 12,
                    color: liveConnection === "live" ? "#81c784" : "#ffb74d",
                  }}
                >
                  {liveConnection === "live" ? "● Realtime connected" : "● Realtime reconnecting"}
                  {` · ${activeLivePlayers.length} players playing now`}
                </div>
              </div>
              {activeLivePlayers.length > 0 && (
                <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                  Player
                  <select
                    value={viewingPlayer?.sessionId ?? ""}
                    onChange={(event) => setSelectedPlayerId(event.target.value)}
                    style={{
                      ...panel,
                      color: "#f6e3b4",
                      padding: "9px 12px",
                      fontFamily: "inherit",
                    }}
                  >
                    {activeLivePlayers.map((player) => (
                      <option key={player.sessionId} value={player.sessionId}>
                        {player.name} · Chamber {player.chamberIndex + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {viewingPlayer ? (
              <LiveSpectator player={viewingPlayer} />
            ) : (
              <div
                style={{
                  minHeight: 260,
                  display: "grid",
                  placeItems: "center",
                  textAlign: "center",
                  color: "#f6e3b4",
                  opacity: 0.78,
                  border: "1px solid rgba(242,193,78,0.25)",
                  background: "rgba(0,0,0,0.18)",
                  padding: 24,
                }}
              >
                {liveConnection === "offline"
                  ? "Supabase Realtime is unavailable. Check Broadcast access for the public live-game-spectators channel."
                  : "Waiting for a player to enter the tomb. Start a game in another browser to see its live full-map top-down view here."}
              </div>
            )}
          </section>
        )}

        {/* TAB 1: GAME SETTINGS */}
        {activeTab === "settings" && (
          <div style={{ ...panel, padding: "28px 24px" }}>
            <h2 style={{ color: gold, letterSpacing: 2, margin: "0 0 20px 0", fontSize: 20 }}>
              GAMEPLAY BALANCE &amp; TUNING CONFIGURATION
            </h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                gap: 20,
              }}
            >
              {/* Hearts / Lives */}
              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}
                >
                  ❤️ Starting Lives (Hearts):
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[1, 3, 5, 99].map((val) => (
                    <button
                      key={val}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 12,
                        background: settings.initialHearts === val ? gold : "transparent",
                        color: settings.initialHearts === val ? "#2a1606" : gold,
                      }}
                      onClick={() =>
                        setSettings((s) => ({ ...s, initialHearts: val, godMode: val === 99 }))
                      }
                    >
                      {val === 99 ? "God (99)" : `${val} Hearts`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Chamber Base Time Multiplier */}
              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}
                >
                  ⏳ Chamber Time Multiplier:
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { label: "Fast (0.75x)", val: 0.75 },
                    { label: "Normal (1.0x)", val: 1.0 },
                    { label: "Generous (1.5x)", val: 1.5 },
                    { label: "Infinite", val: 999 },
                  ].map((item) => (
                    <button
                      key={item.label}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 11,
                        background: settings.chamberTimeFactor === item.val ? gold : "transparent",
                        color: settings.chamberTimeFactor === item.val ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, chamberTimeFactor: item.val }))}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Torch Oil Decay */}
              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}
                >
                  🔥 Torch Oil Decay Rate:
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { label: "Normal (1.2%/s)", rate: 1.2, inf: false },
                    { label: "Slow (0.5%/s)", rate: 0.5, inf: false },
                    { label: "Infinite Torch", rate: 0, inf: true },
                  ].map((item) => (
                    <button
                      key={item.label}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 12,
                        background:
                          settings.infiniteTorch === item.inf &&
                          settings.torchDecayRate === item.rate
                            ? gold
                            : "transparent",
                        color:
                          settings.infiniteTorch === item.inf &&
                          settings.torchDecayRate === item.rate
                            ? "#2a1606"
                            : gold,
                      }}
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          torchDecayRate: item.rate,
                          infiniteTorch: item.inf,
                        }))
                      }
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Anubis Shadow AI */}
              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}
                >
                  💀 Anubis Shadow Behavior:
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { label: "Normal (1.0s)", spd: 1.0, dis: false },
                    { label: "Slow (2.5s)", spd: 2.5, dis: false },
                    { label: "Nightmare (0.5s)", spd: 0.5, dis: false },
                    { label: "Disabled", spd: 99, dis: true },
                  ].map((item) => (
                    <button
                      key={item.label}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 11,
                        background:
                          settings.enemyDisabled === item.dis &&
                          settings.enemySpeedSeconds === item.spd
                            ? gold
                            : "transparent",
                        color:
                          settings.enemyDisabled === item.dis &&
                          settings.enemySpeedSeconds === item.spd
                            ? "#2a1606"
                            : gold,
                      }}
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          enemySpeedSeconds: item.spd,
                          enemyDisabled: item.dis,
                        }))
                      }
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Floor Spike Trap Severity */}
              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}
                >
                  ⚡ Spike Trap Damage:
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { label: "Harmless (0 Dmg)", dmg: 0 },
                    { label: "Standard (-1 Heart)", dmg: 1 },
                    { label: "Instant Kill (-3)", dmg: 3 },
                  ].map((item) => (
                    <button
                      key={item.label}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 12,
                        background: settings.trapDamage === item.dmg ? gold : "transparent",
                        color: settings.trapDamage === item.dmg ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, trapDamage: item.dmg }))}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ ...panel, padding: 16 }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 8 }}
                >
                  TRY AGAIN AFTER GAME OVER:
                </label>
                <button
                  type="button"
                  aria-pressed={settings.allowTryAgain}
                  onClick={() => handleTryAgainSettingChange(!settings.allowTryAgain)}
                  style={{
                    ...btn,
                    width: "100%",
                    background: settings.allowTryAgain ? "rgba(76,175,80,0.22)" : "transparent",
                    borderColor: settings.allowTryAgain ? "#4caf50" : "#ff9800",
                    color: settings.allowTryAgain ? "#a5d6a7" : "#ffb74d",
                  }}
                >
                  {settings.allowTryAgain ? "ON · SHOW TRY AGAIN" : "OFF · HIDDEN"}
                </button>
                <p style={{ fontSize: 12, opacity: 0.72, margin: "10px 0 0" }}>
                  Changes apply immediately to players who are online, including players already on
                  the Game Over screen. Default: OFF.
                </p>
              </div>

              {/* Level / Chamber Warp (Up to 12 Chambers) */}
              <div style={{ ...panel, padding: 16, gridColumn: "1 / -1" }}>
                <label
                  style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 10 }}
                >
                  🚪 Level Warp (Starting Chamber — 12 Named Tiers):
                </label>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
                    gap: 8,
                  }}
                >
                  {Array.from({ length: 12 }).map((_, lvl) => (
                    <button
                      key={lvl}
                      style={{
                        ...btn,
                        padding: "8px 4px",
                        fontSize: 12,
                        background: settings.startChamber === lvl ? gold : "transparent",
                        color: settings.startChamber === lvl ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, startChamber: lvl }))}
                    >
                      Chamber {toRoman(lvl + 1)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: 28,
                display: "flex",
                gap: 14,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <button
                style={{
                  ...btn,
                  background: gold,
                  color: "#2a1606",
                  padding: "12px 28px",
                  fontSize: 16,
                }}
                onClick={handleSaveSettings}
              >
                💾 SAVE ADMIN SETTINGS
              </button>
              <button
                style={{ ...btn, background: "transparent", color: "#ccc" }}
                onClick={handleResetSettings}
              >
                Reset to Defaults
              </button>
              {saveSuccess && (
                <span style={{ color: "#4caf50", fontWeight: "bold" }}>
                  ✓ Settings Saved Successfully!
                </span>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: LEADERBOARD DATABASE MANAGER */}
        {activeTab === "leaderboard" && (
          <div style={{ ...panel, padding: "28px 24px" }}>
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
              <div>
                <h2 style={{ color: gold, letterSpacing: 2, margin: 0, fontSize: 20 }}>
                  LEADERBOARD RECORDS MODERATION
                </h2>
                <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>
                  <span style={{ color: "#4caf50" }}>● LIVE SYNC</span> · Auto-refreshing every 4s ·{" "}
                  {scores?.length ?? 0} total records
                  {recordQuery
                    ? ` · ${visibleScores.length} matching “${recordSearch.trim()}”`
                    : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  style={{ ...btn, padding: "8px 14px", fontSize: 12 }}
                  onClick={() => refetch()}
                >
                  🔄 Refresh Now
                </button>
                <button
                  style={{
                    ...btn,
                    padding: "8px 14px",
                    fontSize: 12,
                    borderColor: "#ff9800",
                    color: "#ffb74d",
                  }}
                  disabled={!scores?.length || clearMutation.isPending}
                  onClick={() => {
                    setConfirmClearModal("chamber1_only");
                    setConfirmText("");
                  }}
                >
                  🧹 Clear Chamber 1 Only
                </button>
                <button
                  style={{
                    ...btn,
                    padding: "8px 16px",
                    fontSize: 12,
                    background: "rgba(211,47,47,0.22)",
                    borderColor: "#ff5252",
                    color: "#ff8a80",
                  }}
                  disabled={!scores?.length || clearMutation.isPending}
                  onClick={() => {
                    setConfirmClearModal("all");
                    setConfirmText("");
                  }}
                >
                  🗑️ CLEAR ENTIRE LEADERBOARD
                </button>
              </div>
            </div>

            {adminMessage && (
              <div
                style={{
                  padding: "10px 14px",
                  marginBottom: 16,
                  border: `1px solid ${adminMessage.type === "ok" ? "#4caf50" : "#ff5252"}`,
                  background:
                    adminMessage.type === "ok" ? "rgba(76,175,80,0.12)" : "rgba(255,82,82,0.12)",
                  color: adminMessage.type === "ok" ? "#a5d6a7" : "#ff8a80",
                  fontSize: 13,
                }}
              >
                {adminMessage.text}
              </div>
            )}

            <p style={{ opacity: 0.8, fontSize: 13, marginBottom: 12 }}>
              Delete individual spam scores or wipe the entire tournament leaderboard for a fresh
              event/round.
            </p>

            <div
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                flexWrap: "wrap",
                marginBottom: 16,
              }}
            >
              <input
                type="search"
                value={recordSearch}
                onChange={(e) => setRecordSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRecordSearch("");
                }}
                placeholder="Search stored explorer name…"
                aria-label="Search stored explorer name"
                style={{
                  ...panel,
                  padding: "9px 12px",
                  color: "#f6e3b4",
                  fontFamily: "inherit",
                  fontSize: 14,
                  width: "min(320px, 100%)",
                  boxSizing: "border-box",
                }}
              />
              {recordSearch && (
                <button
                  style={{ ...btn, padding: "8px 12px", fontSize: 12 }}
                  onClick={() => setRecordSearch("")}
                >
                  ✕ Clear search
                </button>
              )}
            </div>

            {isLoading ? (
              <p style={{ textAlign: "center", padding: 30, color: gold }}>
                Loading temple archives…
              </p>
            ) : !scores?.length ? (
              <div style={{ textAlign: "center", padding: 30, opacity: 0.75 }}>
                <p style={{ margin: 0 }}>
                  No scores recorded in database. Scores appear here as soon as a player finishes a
                  run.
                </p>
                {serverReadIssue && (
                  <p style={{ margin: "10px 0 0", fontSize: 12, color: "#ffb74d" }}>
                    Server read unavailable: {serverReadIssue}
                  </p>
                )}
              </div>
            ) : !visibleScores.length ? (
              <p style={{ textAlign: "center", padding: 30, opacity: 0.7 }}>
                No stored explorer matches “{recordQuery}”.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                  <thead>
                    <tr
                      style={{
                        borderBottom: "2px solid rgba(242,193,78,0.4)",
                        color: gold,
                        textAlign: "left",
                      }}
                    >
                      <th style={{ padding: 10 }}>EXPLORER</th>
                      <th style={{ padding: 10, textAlign: "center" }}>CHAMBER</th>
                      <th style={{ padding: 10, textAlign: "right" }}>TIME</th>
                      <th style={{ padding: 10, textAlign: "right" }}>STEPS</th>
                      <th style={{ padding: 10, textAlign: "center" }}>DATE</th>
                      <th style={{ padding: 10, textAlign: "center" }}>ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleScores.map((row) => (
                      <tr key={row.id} style={{ borderBottom: "1px solid rgba(242,193,78,0.15)" }}>
                        <td style={{ padding: 10, fontWeight: "bold" }}>{row.player_name}</td>
                        <td style={{ padding: 10, textAlign: "center", color: gold }}>
                          Chamber {row.chamber}
                        </td>
                        <td style={{ padding: 10, textAlign: "right" }}>
                          {Math.floor(row.seconds / 60)}:{String(row.seconds % 60).padStart(2, "0")}
                        </td>
                        <td style={{ padding: 10, textAlign: "right", opacity: 0.8 }}>
                          {row.steps}
                        </td>
                        <td
                          style={{ padding: 10, textAlign: "center", fontSize: 12, opacity: 0.7 }}
                        >
                          {new Date(row.created_at).toLocaleString()}
                        </td>
                        <td style={{ padding: 10, textAlign: "center" }}>
                          <button
                            disabled={deleteMutation.isPending}
                            style={{
                              background: "rgba(255,0,0,0.15)",
                              border: "1px solid #ff5252",
                              color: "#ff5252",
                              padding: "4px 10px",
                              borderRadius: 4,
                              cursor: "pointer",
                              fontSize: 12,
                            }}
                            onClick={() => {
                              if (confirm(`Delete record for "${row.player_name}"?`)) {
                                deleteMutation.mutate(row.id);
                              }
                            }}
                          >
                            🗑️ Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Confirmation Modal for Clearing Leaderboard */}
      {confirmClearModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 90,
            display: "grid",
            placeItems: "center",
            background: "rgba(0,0,0,0.85)",
            backdropFilter: "blur(6px)",
            padding: 16,
          }}
        >
          <div
            style={{
              ...panel,
              borderColor: "#ff5252",
              width: "min(440px, 94vw)",
              padding: "28px 24px",
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 38 }}>⚠️</div>
            <h3 style={{ color: "#ff8a80", letterSpacing: 2, margin: "8px 0" }}>
              {confirmClearModal === "all"
                ? "CLEAR ENTIRE LEADERBOARD?"
                : "CLEAR CHAMBER 1 RECORDS?"}
            </h3>
            <p style={{ fontSize: 13, opacity: 0.88, lineHeight: 1.6 }}>
              {confirmClearModal === "all"
                ? "This will permanently delete ALL player scores from the Hall of Pharaohs database. Type CLEAR below to confirm."
                : "This will permanently delete all Chamber 1 runs while keeping higher chamber achievements. Type CLEAR below to confirm."}
            </p>
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type CLEAR"
              style={{
                ...panel,
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                color: "#f6e3b4",
                textAlign: "center",
                letterSpacing: 3,
                fontFamily: "inherit",
                marginTop: 8,
              }}
            />
            <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 18 }}>
              <button
                style={{ ...btn, color: "#ccc" }}
                onClick={() => {
                  setConfirmClearModal(null);
                  setConfirmText("");
                }}
              >
                Cancel
              </button>
              <button
                disabled={confirmText.trim().toUpperCase() !== "CLEAR" || clearMutation.isPending}
                style={{
                  ...btn,
                  background: confirmText.trim().toUpperCase() === "CLEAR" ? "#d32f2f" : "#3a1c1c",
                  borderColor: "#ff5252",
                  color: "#fff",
                  opacity: confirmText.trim().toUpperCase() === "CLEAR" ? 1 : 0.5,
                }}
                onClick={() => clearMutation.mutate(confirmClearModal)}
              >
                {clearMutation.isPending ? "CLEARING..." : "CONFIRM WIPE"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
