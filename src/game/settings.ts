export interface GameSettings {
  initialHearts: number; // default 3
  chamberTimeFactor: number; // default 1.0 (multiplier for level time)
  torchDecayRate: number; // default 1.2 (% per second)
  infiniteTorch: boolean; // default false
  enemySpeedSeconds: number; // default 1.0 (step interval in seconds)
  enemyDisabled: boolean; // default false
  godMode: boolean; // default false (infinite hearts)
  startChamber: number; // default 0 (0 = Chamber 1)
  trapDamage: number; // default 1 (hearts lost per trap)
  allowTryAgain: boolean; // default false; admin can enable live after game over
}

export const DEFAULT_SETTINGS: GameSettings = {
  initialHearts: 3,
  chamberTimeFactor: 1.0,
  torchDecayRate: 1.2,
  infiniteTorch: false,
  enemySpeedSeconds: 1.0,
  enemyDisabled: false,
  godMode: false,
  startChamber: 0,
  trapDamage: 1,
  allowTryAgain: false,
};

export function getGameSettings(): GameSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem("egypt_admin_settings");
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveGameSettings(settings: GameSettings) {
  if (typeof window === "undefined") return;
  localStorage.setItem("egypt_admin_settings", JSON.stringify(settings));
}
