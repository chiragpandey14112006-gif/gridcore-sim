# gridcore-sim

A deterministic 3D isometric power-grid and industrial logistics simulation built with Vite, React 19, strict TypeScript, raw Three.js, Tailwind CSS v4 (layout utilities only), and Vitest.

The live WebGL viewport occupies `100vw × 100vh`. Perimeter HUD overlays stay anchored along screen edges (`#0D1015` at 88% opacity, `1px solid #2A313C`, `2px` max radius, zero CSS gradients, zero backdrop blur, zero UI/icon kits) and leave more than 85% of the viewport open at rest.

---

## Architecture

Three layers communicate through a strictly acyclic boundary enforced by `AGENTS.md`:

```text
User Input (Click / Drag / Keys / Inspector)
                   |
                   v
+-------------------------------------------------------------+
| src/App.tsx  (rAF host loop, fixed-dt accumulator, audio)   |
|  - accumulator += min(frameDt, 0.1) * speedMultiplier       |
|  - steps SimEngine at fixed 20 Hz (FIXED_DT = 0.05s)        |
|  - pushes immutable HUD snapshots at <= 10 Hz (100 ms)      |
+-------------------------------------------------------------+
       |                            |                    |
       v                            v                    v
+-------------------+   +-----------------------+   +--------------------+
| src/sim/          |   | src/render/           |   | src/hud/           |
| Pure TypeScript   |   | Raw Three.js          |   | Thin React 19      |
| ZERO Three/React  |   | WebGLRenderer         |   | Perimeter Overlays |
| ZERO DOM / random |   | PCFSoftShadowMap      |   | tabular-nums only  |
| - types.ts        |   | InstancedMesh pools   |   | - TopTelemetryBar  |
| - powerNetwork.ts |   | CameraRig (32 deg FOV)|   | - SimClockBar      |
| - thermalSystem.ts|   | StructureFactory      |   | - ContextualInsp.|
| - logisticsSys.ts |   | DataLensController    |   | - BuildDock      |
| - contractSys.ts  |   | proceduralTextures.ts |   | - LensAndCamDock |
| - persistence.ts  |   | WorldRenderer         |   | - LensLegend     |
| - starterSector.ts|   | alpha = acc / 0.05s   |   +------------------+
| - simEngine.ts    |
+-------------------+
```

* **`src/sim/`** contains pure deterministic TypeScript runnable directly in Node under Vitest. Randomness uses a seeded `mulberry32` PRNG (`Math.random()` is forbidden).
* **`src/render/`** performs no simulation math. Moving cargo packets render through dual `THREE.InstancedMesh` pools (faceted `ORE` chunks and glowing `REFINED` fuel capsules, `capacity = 1024` each) interpolated between `prev` and `curr` coordinates by `alpha = accumulator / FIXED_DT`. Static structures use procedural Canvas PBR maps and baked `PMREMGenerator` reflections; Data-Lens switching recolors in place with zero mesh rebuilds.
* **`src/audio/SoundEngine.ts`** synthesizes optional low-volume Web Audio feedback (muted by default; toggled via top-right speaker icon) with zero external audio assets.

---

## Simulation Math

### 1. Power Network & Frequency Droop (`src/sim/powerNetwork.ts`)

Bus connectivity is solved each tick via Union-Find across active `SUBSTATION` nodes (Chebyshev radius `<= 5`: `max(|dx|, |dy|) <= 5`) and direct orthogonal adjacency to `REACTOR` nodes.

For each energized bus component with generation `S` (MW) and demand `D` (MW, including active Tier 1–5 regional export load on the primary bus):

* If `D <= S`: `frequencyHz = 50.00 Hz`, `powerRatio = 1.0`.
* If `D > S`: overload fraction `o = (D - S) / S`, and grid frequency droops linearly:

```text
f = clamp(50.00 - o * 5.0, 47.50, 50.00)   [Hz]
```

* Below `49.00 Hz`, brownout throttling applies:

```text
brownoutScale = clamp((f - 47.50) / (49.00 - 47.50), 0.15, 0.99)
powerRatio    = min(S / D, brownoutScale)
```

* Sustaining `f < 48.00 Hz` for `40` consecutive ticks (`2.0 s`) latches a cascade blackout trip (`powerRatio = 0`, `f = 47.50 Hz`). Once load is shed below generation, `RESET BREAKER` clears the latch.

### 2. 2D Finite-Difference Thermal Diffusion (`src/sim/thermalSystem.ts`)

Each tile `(x, y)` on the `32 × 32` grid updates temperature `T` (°C) every `0.05 s` tick using an explicit 2D Euler stencil (`ALPHA_COND = 0.015`, `AMBIENT_DISSIP = 0.006`, `T_amb = 22.0 C`; stability sum `4 * 0.015 + 0.006 = 0.066 << 1.0`):

```text
laplacian  = sum_{4 orthogonal neighbors}(T_neighbor - T)
T_next     = clamp(T + 0.015 * laplacian - 0.006 * (T - 22.0) + heatInject - coolRemoval, 22.0, 260.0)
```

* Powered `COOLER` units remove `2.6 C/tick` (`1.25x` on `COOLANT_VENT` tiles) scaled by `powerRatio` from themselves and their 4 orthogonal neighbors.
* Thermal hysteresis sets `overheatedWarning` above `85.0 C`, triggers `thermalShutdown` above `105.0 C`, and clears shutdown only once cooled below `82.0 C`.

### 3. Backpressure Logistics Handoff (`src/sim/logisticsSystem.ts`)

* Each `CONVEYOR` tile holds at most one `ItemPacket` (`ORE | REFINED | COOLANT`) and advances `progress` by `0.05 * powerRatio` per tick (`20 ticks = 1.00 s` per tile at nominal `50.00 Hz`).
* Items are updated in descending `progress` order so downstream units clear space before upstream units attempt handoff.
* When `progress >= 1.0`, if the facing target tile is occupied, full, unpowered, or unconnected, the packet remains stalled at `progress = 1.0` (`stalled = true`) and upstream extractors/refineries pause once their output buffers (`cap = 4`) fill. No items are deleted or teleported.

### 4. Regional Contracts & Persistence

* **`src/sim/contractSystem.ts`**: Five escalating regional export tiers (`12 MW -> 25 MW -> 55 MW -> 95 MW -> 150 MW`). Holding `>= 49.50 Hz` awards continuous credits/sec plus tier promotion bonuses.
* **`src/sim/persistence.ts`**: Pure JSON schema validation and serialization (`version: 1`, `1024` tiles, items, tick, credits, contract state). Browser `localStorage` and file import/export live strictly in `src/App.tsx`.

---

## Controls

| Input | Action |
| --- | --- |
| `WASD` / Arrows / Middle-drag | Pan camera |
| Right-drag | Orbit camera |
| Scroll wheel | Zoom to cursor |
| `Q` / `E` | Snap yaw 90 deg (preserves 45 deg isometric angle) |
| `F` | Reset camera |
| `Space` | Pause / Resume simulation |
| `Shift + 1 / 2 / 3` | Speed `1X / 2X / 5X` |
| `1` – `6` | Build tool (`EXTRACT`, `BELT`, `REFINE`, `REACTOR`, `COOLER`, `PYLON`) |
| `R` | Rotate placement preview or selected structure |
| `X` | Toggle Demolish (`+50%` refund) |
| `V` / `F1` – `F4` | Cycle / set Data-Lens (`STD`, `PWR`, `TEMP`, `FLOW`) |
| `L` | Toggle Golden-Hour Dusk / Daylight lighting mood |
| `Esc` / Right-click | Cancel tool / Close Inspector or cheat-sheet |
| `?` | Toggle hotkey cheat-sheet popover |

---

## Commands

```bash
npm install
npm run dev        # Start local Vite server on http://127.0.0.1:5175/
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm test           # Run headless Vitest suite in Node
npm run build      # Typecheck + production Vite bundle
npm run preview    # Serve production dist/ locally
```

---

## Measured Verification Stats

| Metric | Measured Value |
| --- | --- |
| Unit tests (`vitest run`) | **6 test files, 17 tests passed** (5.78s wall clock) |
| Simulation stress benchmark (`stress.test.ts`) | **336 structures, 318 moving items, 300 ticks in 624 ms (`2.080 ms/tick`)** |
| Fixed-tick budget headroom (`20 Hz = 50 ms`) | **24.0× faster than real-time** (`~10.4 ms` sim cost for a full `5x` frame burst) |
| Production JS bundle (`vite build`) | `870.35 kB` (`237.33 kB` gzip) |
| Production CSS bundle | `16.29 kB` (`4.12 kB` gzip) |
| Production `index.html` | `1.39 kB` (`0.68 kB` gzip) |
| `src/sim/` external imports | **0** (zero `three`, `react`, DOM, `localStorage`, or `Math.random`) |

*Note: Three.js contributes the majority of the single JS chunk; manual chunk splitting (`rollupOptions.output.manualChunks`) is intentionally left unconfigured for simplicity.*
