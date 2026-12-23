# AGENTS.md — Persistent Workspace Rules for `gridcore-sim`

Every contributor and agent working inside `gridcore-sim` MUST obey these rules on every step without exception.

---

## 1. Locked Technology Stack

* **Build / Dev:** Vite (`vite`)
* **UI Shell:** React 19 (`react`, `react-dom`)
* **Language:** TypeScript with `strict: true`, `noUnusedLocals: true`, and `noUnusedParameters: true`
* **3D Engine:** Raw Three.js (`three`) using `WebGLRenderer`, instanced meshes (`InstancedMesh`), and shadow mapping. **Banned:** `@react-three/fiber`, `@react-three/drei`, or any React-Three wrapper.
* **Testing:** Vitest (`vitest`) running in `node` environment.
* **Styling:** Tailwind CSS v4 (`tailwindcss`, `@tailwindcss/vite`) **strictly for layout utility classes**.
* **Zero UI Kits:** **Banned:** MUI, Chakra UI, Shadcn/Radix UI, Framer Motion, Lucide, or any other icon/component pack. Use minimal inline SVG icons only (`<= 16px`, crisp single-stroke geometry).

---

## 2. Hard Module Boundaries

Enforce one-way dependency flow (`hud` / `render` may import types/snapshots from `sim`; `sim` imports nothing outside `src/sim/`).

* **`src/sim/` (Pure Deterministic Simulation Core):**
  * Pure TypeScript only.
  * **ZERO imports** from `three`, `react`, `react-dom`, or any browser/DOM API (`window`, `document`, `requestAnimationFrame`, `performance`, `localStorage`, `HTMLElement`, etc.).
  * Must execute and pass unit tests under Vitest's `node` environment.
  * Seeded deterministic PRNG only — **never** call `Math.random()`.
* **`src/render/` (Three.js Renderer & World Interaction):**
  * Owns the `WebGLRenderer`, `Scene`, isometric/orthographic camera rig, directional/hemisphere lighting, shadows, `InstancedMesh` pools, raycasting, ghost placement preview, and Data-Lens shaders/materials.
  * Never mutates simulation formulas directly; dispatches explicit user commands into `src/sim/` and reads immutable/read-only state for interpolation.
* **`src/hud/` (Thin Perimeter HUD):**
  * Owns only thin perimeter overlay components pinned to screen edges.
  * Reads throttled immutable telemetry snapshots from `src/sim/`.
  * Contains zero simulation math, zero `requestAnimationFrame` loops, and zero Three.js imports.
* **Coordination Layer (`src/App.tsx` / `src/app/`):**
  * Wires `src/sim/`, `src/render/`, and `src/hud/` together cleanly. Does not duplicate simulation rules or rendering logic.

---

## 3. Zero Fake Simulation

* Every power figure (**MW**), grid frequency (**Hz**), voltage/load ratio, item transport position, queue length, and tile temperature (**°C**) MUST compute deterministically inside a **fixed-timestep `20 Hz` simulation tick loop** (`FIXED_DT = 0.05s`).
* Never fabricate telemetry using `Math.random()`, `Math.sin(clock)` placeholders, or cosmetic frontend animation loops.
* Visual positions and gauges may interpolate smoothly between the previous and current fixed-tick states (`prev -> curr` using `alpha = accumulator / FIXED_DT`), but underlying values remain strictly owned by `src/sim/`.
* High simulation speeds (`2x`, `5x`) step the fixed `20 Hz` tick accumulator multiple times per frame (with a frame `dt` clamp to avoid spiral-of-death) so physics and logistics remain bit-for-bit identical regardless of monitor refresh rate.

---

## 4. Strict Anti-Vibe-Code Visual Contract

* **Viewport:** The live 3D simulation world occupies `100vw × 100vh` (`overflow: hidden`). HUD elements stay strictly pinned to viewport edges and cover **less than 15%** of total screen area at rest. The center playfield stays unobstructed.
* **Locked Color Palette:**
  * Ground (matte charcoal): `#161A20`
  * Grid lines: `#222831`
  * HUD background (translucent matte, `88%` opacity): `#0D1015` (`rgba(13, 16, 21, 0.88)`)
  * Hairline borders (`1px solid`): `#2A313C`
  * Primary text: `#E6EDF3`
  * Muted label text: `#8B949E`
  * Functional Amber (active / energy): `#F59E0B`
  * Nominal Cyan (coolant / flow): `#38BDF8`
  * Fault Red (overload / thermal): `#EF4444`
  * Valid Green (valid placement / nominal OK): `#10B981`
* **Banned Patterns:**
  * Zero CSS gradients (`linear-gradient`, `radial-gradient`, `conic-gradient`)
  * Zero neon purple or pink glow
  * Zero `box-shadow` glow effects
  * Zero `backdrop-filter: blur()` glassmorphism cards
  * Zero `rounded-xl` or pill containers (**maximum `border-radius: 2px`**)
  * Zero emojis anywhere in UI, code comments, or logs
  * Zero landing pages, zero tutorial popups, zero marketing taglines
* **Typography:**
  * Labels: `Inter` (with system sans fallback) at `11px–12px`, `uppercase`, crisp letter spacing.
  * Live numbers & telemetry: `JetBrains Mono` (with system monospace fallback) with `font-variant-numeric: tabular-nums` on every numeric counter so values never jitter horizontally.

---

## 5. Launch Behavior

* The application MUST boot directly into a live, running, pre-built starter power-grid and industrial logistics layout **within 1 second**.
* No "Start Game" splash screen, modal gate, or intro overlay blocking the canvas.

---

## 6. Verification Gate Protocol

Before concluding any implementation step:
1. Run `npm run typecheck` — must exit `0` with zero errors or warnings.
2. Run `npm test` — all `src/sim/**/*.test.ts` determinism & invariant tests must pass once tests exist.
3. Run `npm run build` — must emit a clean production bundle once `src/main.tsx` exists.
4. Keep diffs strictly scoped to the current milestone; do not violate module boundaries or visual rules for convenience.
