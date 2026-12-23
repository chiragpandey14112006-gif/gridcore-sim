# ARCHITECTURE.md — `gridcore-sim` System Contract

`gridcore-sim` is a 3D isometric power-grid and industrial logistics simulation structured around strict separation between pure simulation math, raw Three.js rendering, and thin perimeter HUD overlays.

---

## 1. Directory Structure

```text
gridcore-sim/
├── AGENTS.md                  # Persistent non-negotiable workspace rules
├── ARCHITECTURE.md            # This file — directory, boundary, and dataflow contract
├── index.html                 # Full-viewport #161A20 shell (no splash/landing screen)
├── package.json               # React 19, Three.js, Tailwind v4, TypeScript, Vitest
├── tsconfig.json              # strict: true, noUnusedLocals: true, noUnusedParameters: true
├── vite.config.ts             # Vite + React + @tailwindcss/vite
├── vitest.config.ts           # Node environment test runner targeting src/sim/**/*.test.ts
└── src/                       # (Created when gameplay implementation begins)
    ├── main.tsx               # Mounts <App /> directly into #root
    ├── index.css              # Tailwind v4 import + base token reset (no gradients/blur)
    ├── App.tsx                # Thin host wiring sim loop, WorldRenderer, and perimeter HUD
    ├── sim/                   # PURE DETERMINISTIC TS — zero three/react/DOM imports
    │   ├── types.ts           # Core entities, tile grid, commands, snapshot contracts
    │   ├── constants.ts       # FIXED_DT (1/20s), nominal Hz, thermal limits, building specs
    │   ├── prng.ts            # Seeded deterministic PRNG (no Math.random)
    │   ├── grid.ts            # Spatial grid indexing, topology adjacency, placement checks
    │   ├── power.ts           # Deterministic MW balance, Hz droop, overload/brownout solver
    │   ├── thermal.ts         # Tile heat generation, conduction, coolant dissipation (°C)
    │   ├── logistics.ts       # Conveyor/pipe transport, item queueing, throughput math
    │   ├── starterGrid.ts     # Pre-built running starter grid loaded at boot (<1s)
    │   ├── engine.ts          # SimEngine: fixed-tick step(), command dispatch, snapshots
    │   └── *.test.ts          # Vitest determinism, conservation, and invariant tests
    ├── render/                # RAW THREE.JS ONLY — zero React imports
    │   ├── palette.ts         # Locked hex constants (#161A20, #222831, #F59E0B, etc.)
    │   ├── cameraRig.ts       # Isometric/orthographic damped pan, orbit, zoom-to-cursor
    │   ├── geometry.ts        # Chamfered procedural industrial silhouettes & joints
    │   ├── instances.ts       # InstancedMesh pools for tiles, items, pylons, structures
    │   ├── lensMaterials.ts   # Data-Lens shader/material switches (Power, Heat, Flow)
    │   ├── picking.ts         # Ground-plane raycasting, snap grid, ghost preview mesh
    │   └── worldRenderer.ts   # WebGLRenderer, shadows, rAF loop, alpha interpolation
    └── hud/                   # THIN PERIMETER OVERLAYS — zero sim math / zero Three.js
        ├── TelemetryBar.tsx   # Top-left (max height 36px): MW, Hz, net flow, stability
        ├── ClockBar.tsx       # Top-right (max width 240px): Pause, 1x/2x/5x, tick, alerts
        ├── InspectorPanel.tsx # Center-right (width 280px, hidden until entity selected)
        ├── BuildDock.tsx      # Bottom-center (max height 56px): grouped tools + hotkeys
        ├── LensBar.tsx        # Bottom-right (width 180px): lens toggles + camera reset
        └── LensLegend.tsx     # Left edge (shown only when a Data Lens is active)
```

---

## 2. Dependency Boundaries

Allowed import graph (strictly acyclic):

```text
src/sim/  ◄───────────────────────────────┐
   ▲                                      │
   │ (commands, read-only state)          │ (read-only TelemetrySnapshot & InspectorSnapshot)
   │                                      │
src/render/                          src/hud/
   ▲                                      ▲
   └────────────── src/App.tsx ───────────┘
```

| Layer | MAY Import | MUST NOT Import |
| --- | --- | --- |
| `src/sim/` | Internal `src/sim/*` modules only | `three`, `react`, `react-dom`, DOM/Browser APIs, `src/render/`, `src/hud/` |
| `src/render/` | `three`, `src/sim/` types & read-only state, internal `src/render/*` | `react`, `react-dom`, `src/hud/` |
| `src/hud/` | `react`, `src/sim/` snapshot/command types, internal `src/hud/*` | `three`, `src/render/`, direct mutable simulation internals |
| `src/App.tsx` | `react`, `src/sim/engine`, `src/render/worldRenderer`, `src/hud/*` | Inline physics math, inline Three.js geometry builders |

---

## 3. Fixed-Timestep Tick & Render Dataflow

The simulation runs at a fixed **`20 Hz`** cadence (`FIXED_DT = 0.05s`) decoupled from display refresh (`60–144 FPS`). On boot, `SimEngine` initializes the pre-built starter grid and immediately begins stepping without any blocking splash screen.

```mermaid
flowchart LR
  Input["User Input (Click, Drag, Hotkeys, Sliders)"] --> Cmd["Typed SimCommand Queue"]
  Cmd --> Loop["rAF Host Loop (frameDt clamped <= 0.1s)"]
  Loop --> Acc["accumulator += frameDt * speedMultiplier"]
  Acc -->|"while accumulator >= 0.05s"| Step["SimEngine.step() — 20 Hz Fixed Tick"]
  Step --> P1["1. Apply queued SimCommands"]
  P1 --> P2["2. Solve Power Grid (MW, Hz, brownouts)"]
  P2 --> P3["3. Step Logistics (items, queues, flow)"]
  P3 --> P4["4. Step Thermal Solver (°C, coolant)"]
  P4 --> P5["5. Record prev -> curr lerp states & alerts"]
  P5 --> Snap["Throttled Immutable TelemetrySnapshot (<= 10 Hz)"]
  Snap --> HUD["src/hud/ Perimeter Overlays (React)"]
  Loop -->|"alpha = accumulator / 0.05s"| Render["WorldRenderer.render(alpha) — 60-144 FPS"]
  P5 -->|"read-only prev/curr buffers"| Render
```

### Tick Execution Order (`SimEngine.step()`)

1. **Command Drain:** Validate and apply pending player actions (`place`, `bulldoze`, `rotate`, `setDispatch`, `setValve`, `reset`) deterministically in FIFO order.
2. **Power Solve (`power.ts`):** Build connected bus components from generators through lines/substations; compute supply vs. demand (`MW`), load ratio, droop-adjusted grid frequency (`Hz` centered on `50.00 Hz` or `60.00 Hz`), breaker trips, and unpowered node flags.
3. **Logistics Step (`logistics.ts`):** Advance items on conveyors/pipes deterministically by edge speed, enforcing spacing/backpressure so queues visibly back up when downstream consumers stall or lose power.
4. **Thermal Step (`thermal.ts`):** Accumulate resistive/operational heat (`°C`), diffuse across adjacent tiles, apply coolant/radiator dissipation, and flag thermal fault states (`#EF4444`) above thresholds.
5. **Metrics & Alerts:** Aggregate macro telemetry (`netMW`, `frequencyHz`, `throughputPerSec`, `peakTempC`, `alertList`) and advance `tickCount`.

### Render Frame Interpolation (`WorldRenderer`)

* Reads `prev` and `curr` coordinates/angles/loads written by `src/sim/` and blends by `alpha = clamp(accumulator / FIXED_DT, 0, 1)`.
* Updates `InstancedMesh` matrices and per-instance color attributes without allocating per-frame objects or rebuilding static tile geometry unless `gridVersion` increments.
* Data-Lens switches (`Off`, `Power`, `Thermal`, `Flow`) swap material states/colors directly on the 3D geometry in-place (`#161A20` desaturated ground + `#10B981` / `#F59E0B` / `#38BDF8` / `#EF4444` functional overlays).

### Snapshot Contract to `src/hud/`

* `WorldRenderer` (or host loop) pushes a plain readonly `TelemetrySnapshot` to React at most every `100ms` (`10 Hz`) or immediately following a player command/selection change.
* `src/hud/` never reads mutable `SimEngine` arrays directly, keeping React completely off the hot frame path.

---

## 4. Perimeter HUD Spatial Budget (`< 15%` at Rest)

| Zone | Anchor | Max Size | Contents |
| --- | --- | --- | --- |
| Macro Telemetry | Top-left | `height: 36px` | MW balance, Hz frequency, throughput/s, peak °C (`tabular-nums`) |
| Time & Sim Clock | Top-right | `width: 240px` | Pause (`Space`), `1x/2x/5x` (`1/2/3`), tick counter, fault badge |
| Contextual Inspector | Center-right | `width: 280px` | Hidden at rest; live I/O + controls on entity click; closes on `Esc` |
| Action & Build Dock | Bottom-center | `height: 56px` | Tabbed tools with tiny hotkey badges (`R` rotate, `X` delete) |
| Data Lenses & Camera | Bottom-right | `width: 180px` | One-click lens toggles (`V` cycle) + camera reset |

All HUD surfaces use `#0D1015` at `88%` opacity, `1px solid #2A313C`, `border-radius: 2px` max, zero blur, zero box-shadow glow, and zero gradients.

---

## 5. Verification Strategy

1. **Static Typing:** `npm run typecheck` (`tsc --noEmit`) validates strict typing across `src/`, `vite.config.ts`, and `vitest.config.ts`.
2. **Headless Simulation Tests:** `npm test` (`vitest run`) executes pure Node tests verifying:
   * Identical seed + identical command log yields bit-for-bit identical snapshots after `N` ticks.
   * Power conservation (`supply >= consumed + curtailed`) and frequency droop direction.
   * Logistics item conservation (no silent item loss or overlap on jammed belts).
   * Thermal monotonicity and safe cooling convergence.
   * Zero DOM / `three` / `react` imports inside `src/sim/`.
3. **Production Build:** `npm run build` confirms clean Vite bundling once `src/main.tsx` is scaffolded in the next milestone.
