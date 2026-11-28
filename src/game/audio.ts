// Procedural Web Audio API sound effects for Tomb of Anubis
// Zero external asset downloads - runs reliably in any modern browser.

let audioCtx: AudioContext | null = null;
let muted = false;
let paused = false;
let effectsVolume = 0.8;
let ambienceVolume = 0.35;
let effectsBus: GainNode | null = null;
let ambienceBus: GainNode | null = null;
let ambientSource: AudioBufferSourceNode | null = null;
let heartbeatTimeout: number | null = null;
let heartbeatIntensity = 0.16;

function getAudioBus(ctx: AudioContext, kind: "effects" | "ambience"): GainNode {
  const existingBus = kind === "effects" ? effectsBus : ambienceBus;
  if (existingBus) return existingBus;

  const bus = ctx.createGain();
  bus.gain.value = muted || paused ? 0 : kind === "effects" ? effectsVolume : ambienceVolume;
  bus.connect(ctx.destination);
  if (kind === "effects") {
    effectsBus = bus;
  } else {
    ambienceBus = bus;
  }
  return bus;
}

function updateOutputVolume() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  effectsBus?.gain.setTargetAtTime(muted || paused ? 0 : effectsVolume, now, 0.03);
  ambienceBus?.gain.setTargetAtTime(muted || paused ? 0 : ambienceVolume, now, 0.03);
}

function getAudioContext(): AudioContext | null {
  if (muted) return null;
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playHeartbeatPulse() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const intensity = heartbeatIntensity;
  const now = ctx.currentTime;
  const interval = 0.15 - intensity * 0.035;
  [0, interval].forEach((offset, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + offset;
    const peak = 0.035 + intensity * (index === 0 ? 0.14 : 0.2);
    osc.type = "sine";
    osc.frequency.setValueAtTime(48 + intensity * 12, start);
    osc.frequency.exponentialRampToValueAtTime(27, start + 0.13);
    gain.gain.setValueAtTime(peak, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
    osc.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));
    osc.start(start);
    osc.stop(start + 0.18);
  });
}

function scheduleHeartbeatPulse() {
  if (heartbeatTimeout !== null || typeof window === "undefined") return;
  const delay = Math.round(1120 - heartbeatIntensity * 620);
  heartbeatTimeout = window.setTimeout(() => {
    heartbeatTimeout = null;
    playHeartbeatPulse();
    scheduleHeartbeatPulse();
  }, delay);
}

export const sound = {
  isMuted(): boolean {
    return muted;
  },

  setMuted(next: boolean) {
    muted = next;
    updateOutputVolume();
  },

  getEffectsVolume(): number {
    return effectsVolume;
  },

  setEffectsVolume(next: number) {
    effectsVolume = Math.max(0, Math.min(1, next));
    updateOutputVolume();
  },

  getAmbienceVolume(): number {
    return ambienceVolume;
  },

  setAmbienceVolume(next: number) {
    ambienceVolume = Math.max(0, Math.min(1, next));
    updateOutputVolume();
  },

  setPaused(next: boolean) {
    paused = next;
    updateOutputVolume();
  },

  startAmbience() {
    if (muted || typeof window === "undefined") return;
    const ctx = getAudioContext();
    if (!ctx || ambientSource) return;
    try {
      // Filtered brown-ish noise simulating deep tomb air & distant wind
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i]!;
        data[i]! *= 2.5;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 180;

      const gain = ctx.createGain();
      gain.gain.value = muted ? 0 : 0.06;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(getAudioBus(ctx, "ambience"));
      src.start();

      ambientSource = src;
    } catch {
      // Ignore audio autoplay errors
    }
  },

  stopAmbience() {
    try {
      ambientSource?.stop();
      ambientSource?.disconnect();
    } catch {
      // Ignore
    }
    ambientSource = null;
  },

  // Soft gritty footstep on sandstone
  footstep() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(92 + Math.random() * 16, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.08);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(240, t);

    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(t);
    osc.stop(t + 0.095);
  },

  // Leaping / Jumping whoosh
  jump() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(320, t + 0.15);

    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

    osc.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(t);
    osc.stop(t + 0.23);
  },

  // Blinding Torch Flash wave (whoosh and sizzle)
  torchFlash() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(300, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.25);
    osc.frequency.exponentialRampToValueAtTime(150, t + 0.6);

    filter.type = "bandpass";
    filter.frequency.setValueAtTime(600, t);
    filter.Q.setValueAtTime(3, t);

    gain.gain.setValueAtTime(0.32, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.65);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(t);
    osc.stop(t + 0.66);
  },

  // Golden Shield of Ra pickup chime
  shieldPickup() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const notes = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + idx * 0.04;

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(t);
      osc.stop(t + 0.75);
    });
  },

  // Shield breaking / absorbing lethal blow
  shieldBreak() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [520, 780, 1040, 1560].forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(80, now + 0.35);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(now);
      osc.stop(now + 0.42);
    });
  },

  // Anubis proximity warning heartbeat
  startHeartbeat() {
    scheduleHeartbeatPulse();
  },

  setHeartbeatIntensity(intensity: number) {
    heartbeatIntensity = Math.max(0.12, Math.min(1, intensity));
    scheduleHeartbeatPulse();
  },

  stopHeartbeat() {
    if (heartbeatTimeout !== null && typeof window !== "undefined") {
      window.clearTimeout(heartbeatTimeout);
    }
    heartbeatTimeout = null;
  },

  // Low, spatialized Anubis whisper on the side the shadow is approaching from.
  ghostWhisper(pan = 0) {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(170, now + 0.9);
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.16, now + 0.08);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
    filter.connect(master);
    master.connect(panner);
    panner.connect(getAudioBus(ctx, "effects"));

    [74, 111].forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const voiceGain = ctx.createGain();
      osc.type = index === 0 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(frequency, now);
      osc.frequency.exponentialRampToValueAtTime(frequency * 0.48, now + 0.95);
      voiceGain.gain.value = index === 0 ? 0.65 : 0.35;
      osc.connect(voiceGain);
      voiceGain.connect(filter);
      osc.start(now);
      osc.stop(now + 1.08);
    });
  },

  // Ghost spectral strike sound
  ghostStrike() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [220, 185, 92].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, now + 0.42);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));
      osc.start(now);
      osc.stop(now + 0.46);
    });
  },

  // Ankh pickup chime (mystic golden harmonic arpeggio)
  ankh() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const notes = [587.33, 739.99, 880.0, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + idx * 0.06;

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(t);
      osc.stop(t + 0.45);
    });
  },

  // Scarab key pickup - crystal ancient bell
  key() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const freqs = [659.25, 830.61, 987.77, 1318.51, 1661.22];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + idx * 0.05;

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(t);
      osc.stop(t + 0.65);
    });
  },

  // Heavy stone gate rumbling open
  gateOpen() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(55, now);
    osc.frequency.linearRampToValueAtTime(38, now + 1.2);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(140, now);
    filter.frequency.linearRampToValueAtTime(80, now + 1.2);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(now);
    osc.stop(now + 1.32);
  },

  // Oil jar pickup - torch flame hiss and flare
  oilPickup() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(580, now + 0.25);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(now);
    osc.stop(now + 0.32);
  },

  // Stepping on a spike / dart trap
  trapHit() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.25);

    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(gain);
    gain.connect(getAudioBus(ctx, "effects"));

    osc.start(now);
    osc.stop(now + 0.3);
  },

  // Taking damage / heart lost
  heartLost() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [130.81, 138.59, 196.0].forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.7, now + 0.45);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(now);
      osc.stop(now + 0.5);
    });
  },

  // Chamber victory fanfare
  chamberCleared() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const notes = [440, 554.37, 659.25, 880, 1108.73];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.1;

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);

      osc.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(t);
      osc.stop(t + 0.75);
    });
  },

  // Game over ominous deep gong
  gameOver() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [65.41, 77.78, 98.0];
    freqs.forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.85, now + 2.0);

      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 2.2);

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(220, now);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(getAudioBus(ctx, "effects"));

      osc.start(now);
      osc.stop(now + 2.25);
    });
  },
};
