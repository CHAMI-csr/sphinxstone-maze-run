# Tomb of Anubis — Complete Game Design Document

**Document purpose:** One English reference for the game’s concept, player journey, characters, collectible objects, traps, chamber structure, visual direction, audio, rewards, and technical implementation.

**Status convention:** “Implemented” describes behavior found in the current project source. “Design direction” describes a visual or production recommendation and must not be mistaken for a feature already present in the game.

---

## 1. Game at a Glance

| Field | Design |
|---|---|
| Title | Tomb of Anubis |
| Genre | First-person 3D Egyptian tomb maze / survival exploration |
| Platform | Browser; desktop keyboard and on-screen touch controls |
| Core loop | Explore a generated maze → collect every Ankh and the Scarab Key → open the Stone Gate → reach the exit → descend to the next Chamber |
| Run structure | Consecutive Chambers in one expedition; the maze is generated from a run seed and chamber index |
| Main threats | Floor spikes, dart traps, falling ceiling stones, and Anubis Shadows |
| Visual style | Warm sandstone, carved stone, gold accents, torchlight, deep shadows, fog, and Egyptian-inspired symbols |
| Current ending | Endless chamber progression; no final boss or definitive ending is implemented |

### Design pillars

1. **Read the tomb:** Players should recognize routes, hazards, objects, and the locked gate through clear silhouettes and lighting.
2. **Make every chamber a new route:** Procedural generation changes the maze layout while preserving a reachable objective route.
3. **Build pressure gradually:** Larger maps, more objectives, more hazards, and additional enemy behaviors create increasing difficulty.
4. **Reward a complete expedition:** Rankings track progress, time, and steps; achievements and relic shards reward selected milestones.

---

## 2. Player Journey and Game Flow

```mermaid
flowchart TD
  A[Start Guide: English / Sinhala / Tamil] --> B[Enter explorer name]
  B --> C[Begin expedition]
  C --> D[Explore generated Chamber]
  D --> E[Collect Scarab Key and every Ankh]
  E --> F[Stone Gate rises; sand and rumble cue]
  F --> G[Reach exit]
  G --> H[Chamber clear: score, shards, achievements]
  H --> I{Continue?}
  I -->|Descend| D
  D --> J{Health or timer exhausted?}
  J -->|Yes| K[Game Over]
  K --> L[Retry, when enabled]
  K --> M[Tournament leaderboard]
  M --> N[New Player returns to name entry]
```

### Core rules

- Each chamber has a **start**, an **exit**, a **Scarab Key**, and a set of **Sacred Ankhs**.
- The gate remains locked until the key and all Ankhs are collected. The exit has a single gated approach so the player cannot bypass the gate through a second entrance.
- On unlock, the stone gate moves upward, sand particles fall, and a rumble sound plays.
- Reaching the exit clears the chamber and submits a result to the tournament leaderboard.
- The game-over screen can expose retry according to the admin setting. The current default is **off**.
- The leaderboard ranks by deepest Chamber first, then lower time, then fewer steps. The player’s own rank can be highlighted even when outside the top three.

---

## 3. Explorer Character

### Player-facing concept

The explorer is an unnamed tomb raider, identified by the name entered before an expedition. The current first-person view makes the torch and the tomb environment the main visible character elements; a fully modeled third-person explorer is not part of the normal gameplay scene.

```text
                 EXPLORER — FIRST-PERSON READ
       ┌─────────────────────────────────────────┐
       │                                         │
       │       torch cone / warm light           │
       │                  \                      │
       │                   \    dark corridor    │
       │                    \________________    │
       │                              [TORCH]    │
       └─────────────────────────────────────────┘
       HUD: hearts · chamber · direction · timer · torch
```

### Controls

| Action | Keyboard / interface |
|---|---|
| Move forward / backward | W / S or Up / Down |
| Turn | A / D or Left / Right |
| Jump / vault | Space |
| Torch flare | F |
| Ask the Spirit Guide | On-screen Guide action; consumes one collected book charge |
| Pause | Escape or Pause control |

### Survival state

- Default start: **3 hearts**, **100% torch charge**, and a chamber timer based on the chamber estimate.
- Damage causes temporary invulnerability. A collected Sun Shield absorbs one otherwise lethal hit.
- The torch drains over time unless admin settings change the rule. Low torch charge reduces visibility.
- A chamber timer expiry costs a heart and resets the chamber timer.

---

## 4. Enemy Cast: Anubis Shadows

The enemies are procedural Three.js characters, rather than imported character-model files. Their silhouettes, colors, scale, opacity, and movement distinguish the variants.

```text
STALKER                 WRAITH                  SENTINEL
  /\                    .-~~-.                 .------.
 /  \                  ( teal  )               |amber |
 |red|                   `-..-'                 |mask  |
 /|  |\                    /\                    |____|
 dark base               translucent            broad / heavy
 pursuer                 faster pursuit          slower, forceful
```

| Enemy | First appears | Visual direction | Behavior in current game |
|---|---:|---|---|
| Stalker | Chamber I | Dark, red-accented shadow | Standard chase and patrol behavior |
| Wraith | Chamber IV | Teal, translucent ghost | Longer chase range and quicker movement than the base enemy |
| Sentinel | Chamber VIII | Larger, orange-accented guardian | Shorter chase range, heavier presence, and a distinct movement speed |

**Spawn progression:** one enemy in Chambers I–III, two in IV–VII, and three from VIII onward. Enemy starting positions are kept away from the explorer’s spawn and separated from each other where possible.

**Sound direction:** Maintain a continuous low heartbeat during play. Increase its intensity as a ghost approaches. Ghost-specific sounds should be spatially suggestive and unsettling without masking movement or warning cues. Pause/settings expose separate volume control for heartbeat/ghost/game effects and tomb ambience.

---

## 5. Collectibles, Tools, and Props

These models are currently assembled from Three.js primitives and procedural canvas textures. The sketches below define the intended read at a glance, not exact mesh topology.

### Scarab Key — required objective

```text
             .-""-.
         ___/ SCARAB\___       bronze / aged gold
        `---.______.---'       short stem + toothed end
                 `====╪==      placed on a reachable distant floor
```

The single key is placed on a distant reachable floor tile. It unlocks the gate only when every Ankh has also been collected.

### Sacred Ankh — required objective

```text
             .---.
            (     )             warm gold, floating / readable glow
             `-+-'
               |
             --+--
               |
```

The number scales with Chamber depth: two in Chamber I, increasing to twelve from Chamber XI onward.

### Spirit Guide Papyrus — rare utility

```text
          __________________
         /  𓂀   ink marks  /|     rolled or folded papyrus
        /_________________/ |     gold / parchment highlight
        |_________________|/      each book grants one Guide use
```

There is a 30% generation chance per chamber. One collected book grants one Spirit Guide use. The Guide points toward the nearest useful objective among the key, remaining Ankhs, and exit; it can also warn about a hazard or nearby enemy along the route.

### Oil Jar — torch resource

```text
              __
             /  \             terracotta vessel, narrow neck
            /    \            bright oil / ember accent
           |      |
            \____/
```

Collecting an oil jar restores torch charge. The generated amount grows as Chambers deepen.

### Sun Shield of Ra — defensive pickup

```text
             .-^-.
           .'  ☼  '.          circular gold sun disk
          /  rays   \         protects from one lethal hit
          '._ ___ .'
```

One shield can spawn on a free tile. It rotates and floats to distinguish it from floor decoration.

### Torch and braziers — light sources

```text
          flame                       brazier
           /\                         (  )
          /  \                         ||
         /____\                       _||_
           ||                        |____|
```

The held torch defines visibility and atmosphere. Braziers are decorative light sources placed with spacing; they support navigation without fully removing the darkness.

---

## 6. Trap Design and Fairness

### Floor spikes

```text
SAFE FLOOR             TELEGRAPH / TRAP
───────────            ────  ▲ ▲  ────
                         corridor tile
```

Spike traps occupy floor tiles, favoring straight corridors and junctions. The generator avoids tight dead ends and corners when possible, spaces traps apart, and keeps them away from the start. Jumping or using the smart forward vault avoids a spike hit.

### Dart trap

```text
WALL SLOT  >>>>>>>>>>>  CORRIDOR
   [|||]       dart lane       →→→
```

Dart traps share the floor-trap placement system and give a ranged Egyptian mechanism silhouette. Use a visible/ audible warning before firing so the player can react. Trap damage is configurable by the admin setting.

### Falling ceiling stone

```text
      CEILING STONE
          [###]
            ↓       warning circle on the floor
        .-------.
        | PLAYER|   jump out of the marked tile
        '-------'
```

The ceiling stone cycles through a warning marker and a falling impact. Leaving the marked tile or jumping during the safe window avoids damage. Falling traps begin in Chamber III and increase periodically, up to five.

### Fairness rules already used by generation

- Objective objects are selected from reachable floor tiles while the gate is locked, when enough candidates exist.
- The gate is placed on a shortest route toward the exit; its alternate approach is sealed.
- Hazards are kept away from the spawn and generally spaced apart.
- Trap placement prefers readable corridors or junctions over cramped corners and dead ends.
- The Guide can identify spike traps along a suggested route and warn when an enemy is close.

---

## 7. Chamber Structure and Difficulty Curve

### Top-down design sketch

This is a schematic only; the actual maze is generated and can differ every run.

```text
┌─────────────────────────────────────────────┐
│ S───┬───────┬───────────────┐              │
│     │  A    │       ·       │              │
│ ┌───┘   ┌───┴───┐   ┌───────┘              │
│ │  K    │  T    └───┤       ·               │
│ └───┬───┘            ├───────┐              │
│     │       A   E    │  B    │              │
│ ┌───┴───────────────┘       │              │
│ │         A       [GATE] ───X              │
└─────────────────────────────────────────────┘

S start · A Ankh · K Scarab Key · T trap · E enemy
B book / bonus object · GATE locked stone gate · X exit
```

### Map generation principles

- A seeded random depth-first maze carve gives each run a reproducible layout from its seed.
- Later chambers may receive a small number of loops so players have more opportunities to evade several enemies.
- Objectives are placed on reachable floors. A fixed start and exit relationship keeps the chamber understandable while the internal routes change.
- Chamber themes cycle after the twelve named themes; later chambers append a depth label.

### Chamber scaling table

Counts below follow the current generation formulas. “Floor traps” means the combined spike/dart placements; their split is randomized. Map dimensions are grid width × height.

| Chamber | Theme | Grid | Ankhs | Floor traps | Falling stones | Enemies |
|---:|---|---:|---:|---:|---:|---|
| I | Hall of Awakening Sands | 9×9 | 2 | 2 | 0 | 1 Stalker |
| II | Corridor of the Scarab | 13×13 | 3 | 4 | 0 | 1 Stalker |
| III | Vault of Whispering Stone | 17×17 | 4 | 6 | 1 | 1 Stalker |
| IV | Crypt of Crimson Dust | 21×21 | 5 | 8 | 1 | 2: Stalker + Wraith |
| V | Sanctum of Eternal Echoes | 25×25 | 6 | 10 | 1 | 2: Stalker + Wraith |
| VI | Labyrinth of Obsidian | 29×29 | 7 | 12 | 2 | 2: Stalker + Wraith |
| VII | Gallery of Fallen Priests | 33×33 | 8 | 14 | 2 | 2: Stalker + Wraith |
| VIII | Catacombs of Set | 35×35 | 9 | 16 | 2 | 3: Stalker + Wraith + Sentinel |
| IX | Chamber of the Solar Eclipse | 37×37 | 10 | 18 | 3 | 3 variants |
| X | Deep Tomb of Shadows | 39×39 | 11 | 20 | 3 | 3 variants |
| XI | Throne Hall of Anubis | 41×41 | 12 | 20 | 3 | 3 variants |
| XII | Abyssal Pyramid Core | 43×43 | 12 | 20 | 4 | 3 variants |
| XIII+ | Cycling theme + depth label | +2 per Chamber | 12 | 20 | up to 5 | 3 variants |

Difficulty label shown in the HUD: **Easy** (I–II), **Normal** (III–IV), **Hard** (V–VII), and **Extreme** (VIII+).

### The twelve named environments

1. Hall of Awakening Sands
2. Corridor of the Scarab
3. Vault of Whispering Stone
4. Crypt of Crimson Dust
5. Sanctum of Eternal Echoes
6. Labyrinth of Obsidian
7. Gallery of Fallen Priests
8. Catacombs of Set
9. Chamber of the Solar Eclipse
10. Deep Tomb of Shadows
11. Throne Hall of Anubis
12. Abyssal Pyramid Core

The progression darkens and shifts the wall/floor palette toward deeper stone colors, while each theme changes its accent light and fog color.

---

## 8. Chamber Gate and Exit — Set Piece Sketch

```text
            CARVED LINTEL / EGYPTIAN GLYPHS
        ┌──────────────────────────────────┐
        │  ║   [heavy stone slab]       ║  │
        │  ║   key + Ankh seal marks    ║  │
        │  ║                            ║  │
        └──╨────────────────────────────╨──┘
               sand falls when unlocked
                    ↑ slab rises
              (deep stone rumble)
```

**Readability requirement:** The door should look like a blocking stone door from the approach, visibly fill its doorway, and clearly reveal the passage after it rises. The key and full Ankh count should be legible in the HUD without covering the central view. The design uses carved stone, gold framing, glyph marks, falling sand, and a rumble cue.

---

## 9. HUD, Menus, Spectator, and Admin

### Player HUD

```text
┌ hearts ─ chamber / name ─ direction ─ ranks ─ live board ┐
│                                                          │
│                 FIRST-PERSON GAME VIEW                   │
│                                                          │
├ Spirit Guide ─────────────── Jump ─ Flare ─ move controls┤
└ timer ─ torch charge ─ key / Ankh objective status ──────┘
```

The full-screen game view hides non-game page elements and retains essential gameplay HUD and controls. Pause provides resume, sound controls, and exit options; main-menu controls are kept lean because pause owns in-game audio and exit actions.

### Live Player Spectator

The admin dashboard can show active players and a live top-down map view. The spectator reconstructs the maze using the player’s seed and chamber index and receives player-state updates through Supabase Realtime. It should show the whole maze, player position/direction, objectives, gates, and enemy positions at once. The current version is a top-down tactical spectator view, not a live third-person camera attached behind the avatar.

### Admin controls

The admin route is `/admin`; the regular game UI does not need a visible admin button. Available settings include starting hearts/chamber, chamber time factor, torch drain/infinite torch, enemy speed/disable, trap damage, god mode, and a live retry toggle. Current defaults include three hearts, normal torch drain, standard traps, and retry disabled.

---

## 10. Tournament, Achievements, and Relic Rewards

### Leaderboard score

- **Primary:** deepest Chamber cleared.
- **Tie-breaker 1:** less elapsed time.
- **Tie-breaker 2:** fewer steps.
- The tournament board shows the top three and can separately show/highlight the active player’s own rank below them.

### Achievements and shards

| Achievement | Unlock condition | Reward |
|---|---|---:|
| First Steps | Clear the first Chamber | 15 shards |
| Untouched | Clear a Chamber without taking damage | 10 shards |
| Swift Explorer | Clear within 60% of the chamber time allowance | 10 shards |
| First clear of each Chamber | Chamber completion reward, once per player/chamber | 5 shards |

Progress is currently stored in browser local storage and keyed by normalized player name. It is not a cross-device account inventory. Achievements are surfaced in the pause and win interfaces.

---

## 11. Visual and Audio Production Notes

### Palette and material language

| Use | Treatment |
|---|---|
| Main sandstone | Warm ochre, tan, and muted gold |
| Deep stone | Brown, charcoal, obsidian, and near-black fog |
| Important objective | Brighter gold with a clear silhouette and subtle motion/light |
| Enemy warning | Color-coded silhouette plus sound; avoid color-only distinction |
| Exit gate | Large carved slab, gold frame details, readable glyph marks |
| Torch | Warm orange point light; brightness tracks torch charge |

### Audio layers

1. Tomb ambience: wind, distant stone, and low environmental tone.
2. Heartbeat: continuous pulse, intensified by nearby ghosts.
3. Ghost effects: distinct approach/attack presence.
4. Gameplay effects: pickups, trap warnings/impacts, damage, flare, gate rumble, and chamber clear.

The current project synthesizes its sound through the Web Audio API. Separate ambience and effects controls are persisted in browser settings.

---

## 12. Technical Design and Asset Pipeline

| Area | Current implementation |
|---|---|
| App | React 19 + TypeScript + TanStack Start/Router |
| 3D renderer | Three.js through React Three Fiber; Drei helpers |
| Maze rules | `src/game/maze.ts` — pure TypeScript generation, reachability, pathfinding, enemy behavior |
| Game scene | `src/game/MazeGame.tsx` — Three.js scene, player loop, HUD integration, object interaction |
| Spectator | `src/game/LiveSpectator.tsx` — reconstructed top-down live map |
| Audio | `src/game/audio.ts` — procedural Web Audio sounds |
| Settings | `src/game/settings.ts` — defaults and admin setting types |
| Realtime / leaderboard | Supabase client and realtime/database integration |
| Generated visuals | Three.js primitive geometry and procedural canvas textures; no imported character/world model pack is required by the current scene |

**Architecture rule:** Keep maze rules in `src/game/maze.ts`; the scene should draw the level and translate player interaction into rule calls. The game route uses client-only rendering because the 3D canvas requires a browser.

---

## 13. Current Scope and Future Design Direction

### Implemented now

- Seeded maze generation with chamber scaling and theme cycling.
- Scarab Key + all-Ankh gate condition, rising stone gate, sand cue, and rumble sound.
- Spike/dart floor traps, falling-stone hazards, three enemy kinds, pickups, and Guide charges.
- First-person controls, torch, heartbeat/ghost effects, pause, and separate audio sliders.
- Live leaderboard, admin settings route, and top-down live-player spectator.
- Chamber achievements and relic shards.

### Not currently implemented / possible future work

- A final Chamber, boss encounter, or story ending.
- Persistent signed-in player accounts and server-synced achievement/relic inventory.
- A third-person player model/camera in the spectator dashboard.
- Spendable relic shop, unlockable character outfits, or permanent crafted equipment.
- Hand-authored chamber layouts, imported high-detail character models, or cinematic cutscenes.

These items are separate design opportunities, not claims about the current game.

---

## 14. Quick Art Brief

**Create:** a tense Egyptian tomb exploration game where every Chamber feels like a deeper, less forgiving layer of one enormous pyramid. Use readable gameplay silhouettes first: the explorer’s torch, the Ankh loop, the Scarab Key, dangerous floor tiles, looming shadows, and a substantial stone gate. Keep the warm gold/sand palette for safety and objectives, and reserve cold/dark contrast for threats. Build a deliberate rhythm: quiet exploration → warning → chase or trap reaction → objective collection → gate rumble → brief relief → descent.

**Avoid:** cluttering the view with oversized HUD panels; placing the locked door away from the exit route; making hazards indistinguishable from decoration; or using visual effects that obscure the map, key, or player direction.

