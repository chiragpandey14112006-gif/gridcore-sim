import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { SoundEngine } from './audio/SoundEngine';
import { BuildDock } from './hud/BuildDock';
import { ContextualInspector } from './hud/ContextualInspector';
import { LensAndCameraDock } from './hud/LensAndCameraDock';
import { LensLegend } from './hud/LensLegend';
import { SimClockBar } from './hud/SimClockBar';
import { TopTelemetryBar } from './hud/TopTelemetryBar';
import type {
  DataLensMode,
  HoverPlacementStatus,
  OperationalState,
  SelectedStructureSnapshot,
} from './hud/types';
import { WorldRenderer, type LightingMood } from './render/WorldRenderer';
import {
  SAVE_STORAGE_KEY,
  loadBlueprintIntoEngine,
  serializeBlueprint,
} from './sim/persistence';
import { FIXED_DT, SimEngine } from './sim/simEngine';
import {
  STRUCTURE_SPECS,
  type BuildTool,
  type SimTelemetry,
  type SpeedMultiplier,
} from './sim/types';

const MAX_FRAME_DT = 0.1;
const MAX_STEPS_PER_FRAME = 10;
const HUD_SYNC_INTERVAL_MS = 100; // strict 10 Hz HUD snapshot throttle

function buildSelectedSnapshot(
  sim: SimEngine,
  coord: { x: number; y: number } | null,
): SelectedStructureSnapshot | null {
  if (!coord) return null;
  const tile = sim.getTile(coord.x, coord.y);
  const s = tile?.structure;
  if (!tile || !s) return null;
  const spec = STRUCTURE_SPECS[s.type];
  const isGenerator = s.type === 'REACTOR';

  let state: OperationalState = 'NOMINAL';
  if (!s.enabled) state = 'DISABLED';
  else if (s.thermalShutdown || s.overheatedWarning) state = 'OVERHEAT';
  else if (s.powerRatio > 0 && s.powerRatio < 0.99 && !isGenerator) state = 'BROWNOUT';
  else if (s.stalled || (s.powerRatio <= 0.01 && !isGenerator)) state = 'STALLED';

  const powerMW = isGenerator
    ? (s.powerRatio > 0 ? spec.powerSupplyMW : 0)
    : (s.enabled && !s.thermalShutdown ? spec.powerDrawMW * s.powerRatio : 0);

  return {
    id: s.id,
    type: s.type,
    label: spec.label,
    x: s.x,
    y: s.y,
    direction: s.direction,
    enabled: s.enabled,
    state,
    powerMW,
    isGenerator,
    powerRatio: s.powerRatio,
    efficiencyPct: Math.round((isGenerator ? (s.fuelTicksRemaining > 0 && !s.thermalShutdown && s.enabled ? 1 : 0) : s.powerRatio) * 100),
    temperatureC: tile.temperatureC,
    overheated: tile.overheated,
    inputCount: s.inputBuffer.length,
    inputCap: spec.inputBufferCap,
    outputCount: s.outputBuffer.length,
    outputCap: spec.outputBufferCap,
    fuelPct: isGenerator ? Math.round((s.fuelTicksRemaining / Math.max(1, spec.fuelBurnTicks)) * 100) : null,
    stalled: s.stalled,
    connected: s.connectedNetworkId >= 0,
    totalProduced: s.totalProduced,
    totalConsumed: s.totalConsumed,
  };
}

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const simRef = useRef<SimEngine | null>(null);
  const rendererRef = useRef<WorldRenderer | null>(null);
  const selectedCoordRef = useRef<{ x: number; y: number } | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const prevAlertCountRef = useRef(0);
  const alertCycleRef = useRef(0);
  const statusTimerRef = useRef<number | null>(null);

  if (!simRef.current) {
    simRef.current = new SimEngine(20261223);
  }
  if (!soundRef.current) {
    soundRef.current = new SoundEngine();
  }

  const [telemetry, setTelemetry] = useState<SimTelemetry>(() => simRef.current!.telemetry);
  const [activeTool, setActiveTool] = useState<BuildTool>('SELECT');
  const [hoverStatus, setHoverStatus] = useState<HoverPlacementStatus | null>(null);
  const [activeLens, setActiveLens] = useState<DataLensMode>('STD');
  const [lightingMood, setLightingMood] = useState<LightingMood>('DUSK');
  const [selectedSnap, setSelectedSnap] = useState<SelectedStructureSnapshot | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const flashStatus = useCallback((msg: string) => {
    setSaveStatus(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setSaveStatus(null);
      statusTimerRef.current = null;
    }, 2600);
  }, []);

  const pushHudSnapshot = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    if (sim.alerts.length > prevAlertCountRef.current) {
      soundRef.current?.playAlertRelay();
    }
    prevAlertCountRef.current = sim.alerts.length;
    setTelemetry({ ...sim.telemetry });
    setSelectedSnap(buildSelectedSnapshot(sim, selectedCoordRef.current));
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const sim = simRef.current;
    if (!container || !sim) return;

    sim.setSpeed(1);
    const renderer = new WorldRenderer(container, sim, {
      onSelectTile: (coord) => {
        selectedCoordRef.current = coord;
        setSelectedSnap(buildSelectedSnapshot(sim, coord));
      },
      onToolChange: (tool) => {
        setActiveTool(tool);
        if (tool === 'SELECT') setHoverStatus(null);
      },
      onLensChange: (lens) => {
        setActiveLens(lens);
        soundRef.current?.playLensSwitch(lens);
      },
      onMoodChange: (mood) => {
        setLightingMood(mood);
      },
      onPlace: () => {
        soundRef.current?.playPlace();
      },
      onRemove: () => {
        soundRef.current?.playRemove();
      },
      onHoverStatus: (status) => {
        setHoverStatus((prev) => {
          if (!prev && !status) return prev;
          if (
            prev &&
            status &&
            prev.x === status.x &&
            prev.y === status.y &&
            prev.valid === status.valid &&
            prev.reason === status.reason &&
            prev.cost === status.cost
          ) {
            return prev;
          }
          return status;
        });
      },
      onStateChange: pushHudSnapshot,
    });
    rendererRef.current = renderer;

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let hudAccumMs = 0;
    let disposed = false;

    const loop = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(loop);

      const deltaMs = Math.max(0, now - lastTime);
      const frameDt = Math.min(MAX_FRAME_DT, deltaMs / 1000);
      lastTime = now;

      if (sim.speed > 0) {
        accumulator += frameDt * sim.speed;
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
          sim.step();
          accumulator -= FIXED_DT;
          steps++;
        }
        if (steps >= MAX_STEPS_PER_FRAME) {
          accumulator = 0;
        }
      }

      const alpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));
      renderer.render(alpha, frameDt);

      // Throttled 10 Hz HUD snapshot sync (never re-render React at 60 FPS)
      hudAccumMs += deltaMs;
      if (hudAccumMs >= HUD_SYNC_INTERVAL_MS) {
        hudAccumMs = 0;
        pushHudSnapshot();
      }
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      soundRef.current?.dispose();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [pushHudSnapshot]);

  // Global '?' toggle and Esc dismissal for hotkey cheat-sheet
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === '?') {
        setShowHelp((prev) => !prev);
      } else if (e.key === 'Escape') {
        setShowHelp(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSetSpeed = useCallback((next: SpeedMultiplier) => {
    simRef.current?.setSpeed(next);
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleSelectTool = useCallback((tool: BuildTool) => {
    setActiveTool(tool);
    rendererRef.current?.setTool(tool);
    if (tool === 'SELECT') setHoverStatus(null);
  }, []);

  const handleSelectLens = useCallback((lens: DataLensMode) => {
    setActiveLens(lens);
    rendererRef.current?.setLensMode(lens);
    soundRef.current?.playLensSwitch(lens);
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      soundRef.current?.setEnabled(next);
      if (next) soundRef.current?.playPlace();
      return next;
    });
  }, []);

  const handleToggleHelp = useCallback(() => {
    setShowHelp((prev) => !prev);
  }, []);

  const handleCycleAlert = useCallback(() => {
    const sim = simRef.current;
    if (!sim || sim.alerts.length === 0) return;
    const idx = alertCycleRef.current % sim.alerts.length;
    alertCycleRef.current = idx + 1;
    const alert = sim.alerts[idx];
    rendererRef.current?.selectAndFocusTile(alert.tileX, alert.tileY);
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleResetBreaker = useCallback(() => {
    simRef.current?.requestBreakerReset();
    simRef.current?.step();
    rendererRef.current?.refreshWorld();
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleSaveLocal = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    try {
      window.localStorage.setItem(SAVE_STORAGE_KEY, serializeBlueprint(sim));
      flashStatus(`SAVED TICK ${String(sim.tick).padStart(6, '0')}`);
    } catch {
      flashStatus('SAVE FAILED');
    }
  }, [flashStatus]);

  const handleExportJson = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    const json = serializeBlueprint(sim);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gridcore-sector-tick${String(sim.tick).padStart(6, '0')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus('EXPORTED JSON');
  }, [flashStatus]);

  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !simRef.current) return;
    try {
      const text = await file.text();
      loadBlueprintIntoEngine(simRef.current, text);
      rendererRef.current?.clearSelection();
      rendererRef.current?.refreshWorld();
      pushHudSnapshot();
      flashStatus('IMPORTED JSON');
    } catch {
      flashStatus('INVALID BLUEPRINT');
    }
  }, [flashStatus, pushHudSnapshot]);

  const handleResetSector = useCallback(() => {
    simRef.current?.reset(20261223);
    rendererRef.current?.clearSelection();
    rendererRef.current?.resetCamera();
    rendererRef.current?.refreshWorld();
    pushHudSnapshot();
    flashStatus('SECTOR RESET');
  }, [flashStatus, pushHudSnapshot]);

  const handleTogglePower = useCallback((x: number, y: number, enabled: boolean) => {
    simRef.current?.setStructureEnabled(x, y, enabled);
    rendererRef.current?.refreshWorld();
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleRotateSelected = useCallback((x: number, y: number) => {
    simRef.current?.rotateStructure(x, y);
    rendererRef.current?.refreshWorld();
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleDemolishSelected = useCallback((x: number, y: number) => {
    simRef.current?.removeStructure(x, y);
    rendererRef.current?.clearSelection();
    rendererRef.current?.refreshWorld();
    pushHudSnapshot();
  }, [pushHudSnapshot]);

  const handleCloseInspector = useCallback(() => {
    rendererRef.current?.clearSelection();
  }, []);

  const handleToggleMood = useCallback(() => {
    rendererRef.current?.toggleMood();
  }, []);

  const handleResetCamera = useCallback(() => {
    rendererRef.current?.resetCamera();
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#161A20]">
      <div
        ref={containerRef}
        className="fixed inset-0 h-screen w-screen overflow-hidden"
        aria-label="gridcore-sim 3D simulation viewport"
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileChange}
      />

      <TopTelemetryBar telemetry={telemetry} onResetBreaker={handleResetBreaker} />

      <SimClockBar
        tick={telemetry.tick}
        speed={telemetry.speed}
        alerts={telemetry.alerts}
        saveStatus={saveStatus}
        soundEnabled={soundEnabled}
        showHelp={showHelp}
        onSetSpeed={handleSetSpeed}
        onCycleAlert={handleCycleAlert}
        onSaveLocal={handleSaveLocal}
        onExportJson={handleExportJson}
        onImportJson={handleImportClick}
        onResetSector={handleResetSector}
        onToggleSound={handleToggleSound}
        onToggleHelp={handleToggleHelp}
      />

      <ContextualInspector
        snapshot={selectedSnap}
        onTogglePower={handleTogglePower}
        onRotate={handleRotateSelected}
        onDemolish={handleDemolishSelected}
        onClose={handleCloseInspector}
      />

      <LensLegend activeLens={activeLens} />

      <BuildDock
        activeTool={activeTool}
        hoverStatus={hoverStatus}
        onSelectTool={handleSelectTool}
      />

      <LensAndCameraDock
        activeLens={activeLens}
        lightingMood={lightingMood}
        onSelectLens={handleSelectLens}
        onToggleMood={handleToggleMood}
        onResetCamera={handleResetCamera}
      />
    </main>
  );
}
