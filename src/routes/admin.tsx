import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getGameSettings, saveGameSettings, DEFAULT_SETTINGS, type GameSettings } from "@/game/settings";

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

export function AdminPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    if (typeof window !== "undefined") {
      return sessionStorage.getItem("pharaoh_admin_auth") === "true";
    }
    return false;
  });
  const [loginError, setLoginError] = useState("");

  const [settings, setSettings] = useState<GameSettings>(() => getGameSettings());
  const [activeTab, setActiveTab] = useState<"settings" | "leaderboard">("settings");
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Fetch all leaderboard entries for admin moderation
  const { data: scores, isLoading, refetch } = useQuery({
    queryKey: ["admin_leaderboard_all"],
    enabled: isAuthenticated,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leaderboard")
        .select("id, player_name, chamber, seconds, steps, mode, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as LeaderboardEntry[];
    },
  });

  // Delete an entry from leaderboard
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("leaderboard").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin_leaderboard_all"] });
      qc.invalidateQueries({ queryKey: ["tournament_leaderboard"] });
    },
  });

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (username === "Admin" && password === "Chiki@2026") {
      sessionStorage.setItem("pharaoh_admin_auth", "true");
      setIsAuthenticated(true);
      setLoginError("");
    } else {
      setLoginError("Invalid Admin credentials. Access Denied.");
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem("pharaoh_admin_auth");
    setIsAuthenticated(false);
  };

  const handleSaveSettings = () => {
    saveGameSettings(settings);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const handleResetSettings = () => {
    setSettings(DEFAULT_SETTINGS);
    saveGameSettings(DEFAULT_SETTINGS);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  if (!isAuthenticated) {
    return (
      <div style={{ position: "fixed", inset: 0, background: "#0c0603", fontFamily: "Georgia, 'Times New Roman', serif", color: "#f6e3b4", display: "grid", placeItems: "center", padding: 16 }}>
        <div style={{ ...panel, width: "min(420px, 92vw)", padding: "36px 28px", textAlign: "center" }}>
          <div style={{ fontSize: 36, color: gold }}>𓂀 ⚙️</div>
          <h1 style={{ color: gold, letterSpacing: 3, margin: "8px 0 20px 0", fontSize: 24 }}>SANCTUM OF THE HIGH PRIEST</h1>
          <p style={{ fontSize: 13, opacity: 0.8, marginBottom: 24 }}>ENTER ADMIN CREDENTIALS TO ACCESS TOMB CONTROLS</p>

          <form onSubmit={handleLogin} style={{ display: "grid", gap: 14, textAlign: "left" }}>
            <div>
              <label style={{ fontSize: 12, color: gold, letterSpacing: 1, display: "block", marginBottom: 4 }}>USERNAME</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Admin"
                required
                style={{ ...panel, width: "100%", boxSizing: "border-box", padding: "10px 12px", color: "#f6e3b4", fontFamily: "inherit" }}
              />
            </div>

            <div>
              <label style={{ fontSize: 12, color: gold, letterSpacing: 1, display: "block", marginBottom: 4 }}>PASSWORD</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                required
                style={{ ...panel, width: "100%", boxSizing: "border-box", padding: "10px 12px", color: "#f6e3b4", fontFamily: "inherit" }}
              />
            </div>

            {loginError && <p style={{ color: "#ff5252", fontSize: 13, margin: "4px 0" }}>{loginError}</p>}

            <button type="submit" style={{ ...btn, background: gold, color: "#2a1606", marginTop: 8 }}>
              AUTHENTICATE ADMIN
            </button>
          </form>

          <div style={{ marginTop: 20 }}>
            <button
              onClick={() => navigate({ to: "/" })}
              style={{ background: "none", border: "none", color: "#f6e3b4", textDecoration: "underline", cursor: "pointer", fontSize: 13 }}
            >
              ← Return to Tomb of Anubis
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "#0c0603", fontFamily: "Georgia, 'Times New Roman', serif", color: "#f6e3b4", padding: "24px 16px" }}>
      <div style={{ maxWidth: 980, margin: "0 auto" }}>
        {/* Header */}
        <div style={{ ...panel, padding: "20px 24px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14, marginBottom: 20 }}>
          <div>
            <div style={{ fontSize: 13, letterSpacing: 2, color: gold, opacity: 0.8 }}>PHARAOH ADMIN DASHBOARD</div>
            <h1 style={{ margin: "4px 0 0 0", fontSize: 24, letterSpacing: 2, color: gold }}>TOMB OF ANUBIS CONTROL CENTER</h1>
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button style={{ ...btn, background: activeTab === "settings" ? gold : panel.background, color: activeTab === "settings" ? "#2a1606" : gold }} onClick={() => setActiveTab("settings")}>
              ⚙️ Game Settings
            </button>
            <button style={{ ...btn, background: activeTab === "leaderboard" ? gold : panel.background, color: activeTab === "leaderboard" ? "#2a1606" : gold }} onClick={() => setActiveTab("leaderboard")}>
              🏆 Leaderboard Manager
            </button>
            <button style={{ ...btn, borderColor: "#ff5252", color: "#ff8a80" }} onClick={handleLogout}>
              Logout
            </button>
            <button style={{ ...btn, background: gold, color: "#2a1606" }} onClick={() => navigate({ to: "/" })}>
              Play Game ➔
            </button>
          </div>
        </div>

        {/* TAB 1: GAME SETTINGS */}
        {activeTab === "settings" && (
          <div style={{ ...panel, padding: "28px 24px" }}>
            <h2 style={{ color: gold, letterSpacing: 2, margin: "0 0 20px 0", fontSize: 20 }}>
              GAMEPLAY BALANCE & TUNING CONFIGURATION
            </h2>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 20 }}>
              {/* Hearts / Lives */}
              <div style={{ ...panel, padding: 16 }}>
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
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
                        background: settings.initialHearts === val ? gold : "transparent",
                        color: settings.initialHearts === val ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, initialHearts: val, godMode: val === 99 }))}
                    >
                      {val === 99 ? "God Mode (99)" : `${val} Hearts`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Chamber Base Time Multiplier */}
              <div style={{ ...panel, padding: 16 }}>
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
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
                        fontSize: 12,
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
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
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
                        background: settings.infiniteTorch === item.inf && settings.torchDecayRate === item.rate ? gold : "transparent",
                        color: settings.infiniteTorch === item.inf && settings.torchDecayRate === item.rate ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, torchDecayRate: item.rate, infiniteTorch: item.inf }))}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Anubis Shadow AI */}
              <div style={{ ...panel, padding: 16 }}>
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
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
                        background: settings.enemyDisabled === item.dis && settings.enemySpeedSeconds === item.spd ? gold : "transparent",
                        color: settings.enemyDisabled === item.dis && settings.enemySpeedSeconds === item.spd ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, enemySpeedSeconds: item.spd, enemyDisabled: item.dis }))}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Floor Spike Trap Severity */}
              <div style={{ ...panel, padding: 16 }}>
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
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

              {/* Level / Chamber Warp */}
              <div style={{ ...panel, padding: 16 }}>
                <label style={{ color: gold, fontWeight: "bold", display: "block", marginBottom: 6 }}>
                  🚪 Level Warp (Starting Chamber):
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[0, 1, 2, 3, 4, 5].map((lvl) => (
                    <button
                      key={lvl}
                      style={{
                        ...btn,
                        flex: 1,
                        padding: "8px 0",
                        fontSize: 12,
                        background: settings.startChamber === lvl ? gold : "transparent",
                        color: settings.startChamber === lvl ? "#2a1606" : gold,
                      }}
                      onClick={() => setSettings((s) => ({ ...s, startChamber: lvl }))}
                    >
                      Chamber {lvl + 1}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ marginTop: 28, display: "flex", gap: 14, alignItems: "center" }}>
              <button style={{ ...btn, background: gold, color: "#2a1606", padding: "12px 28px", fontSize: 16 }} onClick={handleSaveSettings}>
                💾 SAVE ADMIN SETTINGS
              </button>
              <button style={{ ...btn, background: "transparent", color: "#ccc" }} onClick={handleResetSettings}>
                Reset to Defaults
              </button>
              {saveSuccess && <span style={{ color: "#4caf50", fontWeight: "bold" }}>✓ Settings Saved Successfully!</span>}
            </div>
          </div>
        )}

        {/* TAB 2: LEADERBOARD DATABASE MANAGER */}
        {activeTab === "leaderboard" && (
          <div style={{ ...panel, padding: "28px 24px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ color: gold, letterSpacing: 2, margin: 0, fontSize: 20 }}>
                LEADERBOARD RECORDS MODERATION
              </h2>
              <button style={{ ...btn, padding: "6px 14px", fontSize: 12 }} onClick={() => refetch()}>
                🔄 Refresh Records
              </button>
            </div>

            <p style={{ opacity: 0.8, fontSize: 13, marginBottom: 16 }}>
              View and delete spam, offensive entries, or unwanted test scores directly from the Supabase database.
            </p>

            {isLoading ? (
              <p style={{ textAlign: "center", padding: 30, color: gold }}>Loading temple archives…</p>
            ) : !scores?.length ? (
              <p style={{ textAlign: "center", padding: 30, opacity: 0.7 }}>No scores recorded in database.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                  <thead>
                    <tr style={{ borderBottom: "2px solid rgba(242,193,78,0.4)", color: gold, textAlign: "left" }}>
                      <th style={{ padding: 10 }}>EXPLORER</th>
                      <th style={{ padding: 10, textAlign: "center" }}>CHAMBER</th>
                      <th style={{ padding: 10, textAlign: "right" }}>TIME</th>
                      <th style={{ padding: 10, textAlign: "right" }}>STEPS</th>
                      <th style={{ padding: 10, textAlign: "center" }}>DATE</th>
                      <th style={{ padding: 10, textAlign: "center" }}>ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scores.map((row) => (
                      <tr key={row.id} style={{ borderBottom: "1px solid rgba(242,193,78,0.15)" }}>
                        <td style={{ padding: 10, fontWeight: "bold" }}>{row.player_name}</td>
                        <td style={{ padding: 10, textAlign: "center", color: gold }}>Chamber {row.chamber}</td>
                        <td style={{ padding: 10, textAlign: "right" }}>
                          {Math.floor(row.seconds / 60)}:{String(row.seconds % 60).padStart(2, "0")}
                        </td>
                        <td style={{ padding: 10, textAlign: "right", opacity: 0.8 }}>{row.steps}</td>
                        <td style={{ padding: 10, textAlign: "center", fontSize: 12, opacity: 0.7 }}>
                          {new Date(row.created_at).toLocaleDateString()}
                        </td>
                        <td style={{ padding: 10, textAlign: "center" }}>
                          <button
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
    </div>
  );
}
