import { createInitialContractState, stepContractSystem } from './contractSystem';
import { stepLogisticsSystem } from './logisticsSystem';
import { solvePowerNetwork } from './powerNetwork';
import { buildStarterSector } from './starterSector';
import { stepThermalSystem } from './thermalSystem';
import {
  AMBIENT_TEMP_C,
  FIXED_DT,
  GRID_HEIGHT,
  GRID_TILE_COUNT,
  GRID_WIDTH,
  NOMINAL_FREQ_HZ,
  STRUCTURE_SPECS,
  TICK_HZ,
  inBounds,
  tileIndex,
  type ContractState,
  type Direction,
  type ItemPacket,
  type PlacementResult,
  type PowerNetworkState,
  type SerializedSimState,
  type SimAlert,
  type SimTelemetry,
  type SpeedMultiplier,
  type Structure,
  type StructureType,
  type Tile,
} from './types';

export { FIXED_DT, TICK_HZ };

const THROUGHPUT_WINDOW_TICKS = TICK_HZ * 60; // rolling 60s window for items/min

/**
 * Pure deterministic fixed-timestep (20 Hz) simulation engine.
 * Zero imports from React, Three.js, or DOM APIs.
 */
export class SimEngine {
  readonly width = GRID_WIDTH;
  readonly height = GRID_HEIGHT;
  readonly tiles: Tile[] = [];
  readonly items: ItemPacket[] = [];

  seed: number;
  tick = 0;
  speed: SpeedMultiplier = 1;
  credits = 0;
  gridVersion = 1;

  powerState: PowerNetworkState;
  contract: ContractState = createInitialContractState();
  alerts: SimAlert[] = [];
  telemetry: SimTelemetry;

  private nextStructureId = 1;
  private nextItemId = 1;
  private below48Ticks = 0;
  private blackoutLatched = false;
  private breakerResetRequested = false;

  private oreProduced = 0;
  private refinedProduced = 0;
  private refinedConsumed = 0;
  private refinedHistory: number[] = [];
  private thermalScratch = new Float64Array(GRID_TILE_COUNT);

  constructor(seed = 20261223) {
    this.seed = seed;
    this.powerState = {
      totalSupplyMW: 0,
      totalDemandMW: 0,
      gridFrequencyHz: NOMINAL_FREQ_HZ,
      globalPowerRatio: 1,
      brownout: false,
      blackout: false,
      below48Ticks: 0,
      components: [],
      links: [],
    };
    this.telemetry = this.emptyTelemetry();
    this.reset(seed);
  }

  private emptyTelemetry(): SimTelemetry {
    return {
      tick: 0,
      simTimeSec: 0,
      speed: 1,
      credits: 0,
      totalSupplyMW: 0,
      totalDemandMW: 0,
      localDemandMW: 0,
      regionalDemandMW: 0,
      netMW: 0,
      gridFrequencyHz: NOMINAL_FREQ_HZ,
      globalPowerRatio: 1,
      brownout: false,
      blackout: false,
      oreProduced: 0,
      refinedProduced: 0,
      refinedConsumed: 0,
      refinedThroughputPerMin: 0,
      activeItems: 0,
      stalledItems: 0,
      avgTempC: AMBIENT_TEMP_C,
      peakTempC: AMBIENT_TEMP_C,
      overheatedCount: 0,
      structureCount: 0,
      contract: this.contract,
      alerts: [],
    };
  }

  reset(seed = this.seed): void {
    this.seed = seed;
    const starter = buildStarterSector(seed);
    this.tiles.length = 0;
    this.tiles.push(...starter.tiles);
    this.items.length = 0;
    this.items.push(...starter.items);
    this.nextStructureId = starter.nextStructureId;
    this.nextItemId = starter.nextItemId;
    this.credits = starter.credits;
    this.tick = 0;
    this.speed = 1;
    this.below48Ticks = 0;
    this.blackoutLatched = false;
    this.breakerResetRequested = false;
    this.contract = createInitialContractState();
    this.oreProduced = 0;
    this.refinedProduced = 0;
    this.refinedConsumed = 0;
    this.refinedHistory = [];
    this.gridVersion++;

    // Solve initial power state immediately so tick 0 reports exact live MW & 50.00 Hz
    const powerRes = solvePowerNetwork(this.tiles, {
      prevBelow48Ticks: 0,
      prevBlackoutLatched: false,
      regionalDemandMW: this.contract.targetMW,
    });
    this.powerState = powerRes.state;
    this.below48Ticks = powerRes.nextBelow48Ticks;
    this.blackoutLatched = powerRes.nextBlackoutLatched;
    this.refreshAlertsAndTelemetry(AMBIENT_TEMP_C, 42.0, 0, 0);
  }

  getTile(x: number, y: number): Tile | null {
    if (!inBounds(x, y)) return null;
    return this.tiles[tileIndex(x, y)];
  }

  setSpeed(speed: SpeedMultiplier): void {
    this.speed = speed;
    this.telemetry = { ...this.telemetry, speed };
  }

  requestBreakerReset(): void {
    this.breakerResetRequested = true;
  }

  canPlace(type: StructureType, x: number, y: number): PlacementResult {
    const spec = STRUCTURE_SPECS[type];
    if (!inBounds(x, y)) {
      return { valid: false, reason: 'Out of sector bounds', cost: spec.buildCost };
    }
    const tile = this.tiles[tileIndex(x, y)];
    if (tile.structure) {
      return { valid: false, reason: `Occupied by ${STRUCTURE_SPECS[tile.structure.type].label}`, cost: spec.buildCost };
    }
    if (spec.requiresOreVein && tile.terrain !== 'ORE_VEIN') {
      return { valid: false, reason: 'Requires ore vein tile', cost: spec.buildCost };
    }
    if (this.credits < spec.buildCost) {
      return { valid: false, reason: `Insufficient credits ($${spec.buildCost})`, cost: spec.buildCost };
    }
    return { valid: true, reason: '', cost: spec.buildCost };
  }

  placeStructure(type: StructureType, x: number, y: number, direction: Direction): Structure | null {
    const check = this.canPlace(type, x, y);
    if (!check.valid) return null;

    const tile = this.tiles[tileIndex(x, y)];
    const structure: Structure = {
      id: this.nextStructureId++,
      type,
      x,
      y,
      direction,
      enabled: true,
      powerRatio: 0,
      workload: 0,
      connectedNetworkId: -1,
      progressTicks: 0,
      fuelTicksRemaining: 0,
      inputBuffer: [],
      outputBuffer: [],
      stalled: false,
      overheatedWarning: tile.temperatureC > 85,
      thermalShutdown: tile.temperatureC > 105,
      totalProduced: 0,
      totalConsumed: 0,
    };

    tile.structure = structure;
    this.credits -= check.cost;
    this.gridVersion++;
    this.recomputePowerPreview();
    return structure;
  }

  removeStructure(x: number, y: number): boolean {
    if (!inBounds(x, y)) return false;
    const idx = tileIndex(x, y);
    const tile = this.tiles[idx];
    if (!tile.structure) return false;

    const refund = Math.floor(STRUCTURE_SPECS[tile.structure.type].buildCost * 0.5);
    this.credits += refund;
    tile.structure = null;

    // Remove any belt item sitting on the demolished tile cleanly
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (this.items[i].tileX === x && this.items[i].tileY === y) {
        this.items.splice(i, 1);
      }
    }

    this.gridVersion++;
    this.recomputePowerPreview();
    return true;
  }

  rotateStructure(x: number, y: number, direction?: Direction): boolean {
    const tile = this.getTile(x, y);
    if (!tile || !tile.structure) return false;
    tile.structure.direction = direction !== undefined ? direction : (((tile.structure.direction + 1) % 4) as Direction);
    this.gridVersion++;
    return true;
  }

  setStructureEnabled(x: number, y: number, enabled: boolean): boolean {
    const tile = this.getTile(x, y);
    if (!tile || !tile.structure) return false;
    tile.structure.enabled = enabled;
    this.recomputePowerPreview();
    return true;
  }

  private recomputePowerPreview(): void {
    const res = solvePowerNetwork(this.tiles, {
      prevBelow48Ticks: this.below48Ticks,
      prevBlackoutLatched: this.blackoutLatched,
      regionalDemandMW: this.contract.targetMW,
    });
    this.powerState = res.state;
  }

  /** Executes exactly one fixed 20 Hz simulation tick (0.05s). */
  step(): void {
    this.tick++;

    // 1. Solve graph power connectivity, MW balance, Hz droop, brownout & cascade blackout
    const powerRes = solvePowerNetwork(this.tiles, {
      prevBelow48Ticks: this.below48Ticks,
      prevBlackoutLatched: this.blackoutLatched,
      regionalDemandMW: this.contract.targetMW,
      resetBreaker: this.breakerResetRequested,
    });
    this.breakerResetRequested = false;
    this.powerState = powerRes.state;
    this.below48Ticks = powerRes.nextBelow48Ticks;
    this.blackoutLatched = powerRes.nextBlackoutLatched;

    // 2. Advance regional contract demand stability timer & payouts
    const contractRes = stepContractSystem(
      this.contract,
      this.powerState.gridFrequencyHz,
      this.powerState.blackout,
      this.powerState.totalSupplyMW > 0,
    );
    this.contract = contractRes.nextState;
    this.credits += contractRes.creditsEarned;

    // 2. Advance item logistics, extraction, refining, reactor fueling, and backpressure queues
    const logRes = stepLogisticsSystem(this.tiles, this.items, this.nextItemId);
    this.nextItemId = logRes.nextItemId;
    this.oreProduced += logRes.oreProducedDelta;
    this.refinedProduced += logRes.refinedProducedDelta;
    this.refinedConsumed += logRes.refinedConsumedDelta;

    // Award credits from industrial output (deterministic economic feedback)
    this.credits += logRes.oreProducedDelta * 2 + logRes.refinedProducedDelta * 12;

    // Record rolling refined output window for items/min telemetry
    this.refinedHistory.push(logRes.refinedProducedDelta);
    if (this.refinedHistory.length > THROUGHPUT_WINDOW_TICKS) {
      this.refinedHistory.shift();
    }

    // 3. Step 2D finite-difference heat diffusion & active cooling
    const thermRes = stepThermalSystem(this.tiles, this.thermalScratch);

    // 4. Refresh active alerts & immutable telemetry snapshot
    this.refreshAlertsAndTelemetry(
      thermRes.avgTempC,
      thermRes.peakTempC,
      thermRes.overheatedCount,
      logRes.stalledItemCount,
    );
  }

  /** Advances N deterministic ticks (useful for tests & fast-forward catchup). */
  stepMany(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }

  private refreshAlertsAndTelemetry(
    avgTempC: number,
    peakTempC: number,
    overheatedCount: number,
    stalledItems: number,
  ): void {
    const alerts: SimAlert[] = [];
    let structureCount = 0;

    if (this.powerState.blackout) {
      alerts.push({
        id: 'grid-blackout',
        kind: 'BLACKOUT',
        severity: 'FAULT',
        tileX: 15,
        tileY: 13,
        message: 'Grid blackout: generation tripped or disconnected',
      });
    } else if (this.powerState.brownout) {
      alerts.push({
        id: 'grid-brownout',
        kind: 'BROWNOUT',
        severity: 'WARN',
        tileX: 15,
        tileY: 13,
        message: `Brownout: frequency dropped to ${this.powerState.gridFrequencyHz.toFixed(2)} Hz`,
      });
    }

    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i];
      const s = t.structure;
      if (!s) continue;
      structureCount++;
      if (s.thermalShutdown) {
        alerts.push({
          id: `temp-shut-${s.id}`,
          kind: 'OVERHEAT',
          severity: 'FAULT',
          tileX: t.x,
          tileY: t.y,
          message: `${STRUCTURE_SPECS[s.type].label} thermal shutdown (${t.temperatureC.toFixed(1)} C)`,
        });
      } else if (s.overheatedWarning) {
        alerts.push({
          id: `temp-warn-${s.id}`,
          kind: 'OVERHEAT',
          severity: 'WARN',
          tileX: t.x,
          tileY: t.y,
          message: `${STRUCTURE_SPECS[s.type].label} overheating (${t.temperatureC.toFixed(1)} C)`,
        });
      } else if (s.type === 'REACTOR' && s.fuelTicksRemaining === 0 && s.inputBuffer.length === 0) {
        alerts.push({
          id: `fuel-empty-${s.id}`,
          kind: 'STALLED_SUPPLY',
          severity: 'FAULT',
          tileX: t.x,
          tileY: t.y,
          message: 'Reactor fuel depleted',
        });
      } else if (s.stalled && s.type === 'EXTRACTOR' && s.powerRatio > 0.01) {
        alerts.push({
          id: `stall-${s.id}`,
          kind: 'STALLED_SUPPLY',
          severity: 'WARN',
          tileX: t.x,
          tileY: t.y,
          message: `Extractor output backed up at (${t.x}, ${t.y})`,
        });
      }
    }

    let windowSum = 0;
    for (let i = 0; i < this.refinedHistory.length; i++) windowSum += this.refinedHistory[i];
    const windowTicks = Math.max(1, this.refinedHistory.length);
    const refinedThroughputPerMin = (windowSum / windowTicks) * THROUGHPUT_WINDOW_TICKS;

    const regionalDemandMW = this.powerState.totalSupplyMW > 0 ? this.contract.targetMW : 0;
    const localDemandMW = Math.max(0, Math.round((this.powerState.totalDemandMW - regionalDemandMW) * 100) / 100);

    this.alerts = alerts;
    this.telemetry = {
      tick: this.tick,
      simTimeSec: this.tick * FIXED_DT,
      speed: this.speed,
      credits: this.credits,
      totalSupplyMW: this.powerState.totalSupplyMW,
      totalDemandMW: this.powerState.totalDemandMW,
      localDemandMW,
      regionalDemandMW,
      netMW: Math.round((this.powerState.totalSupplyMW - this.powerState.totalDemandMW) * 100) / 100,
      gridFrequencyHz: this.powerState.gridFrequencyHz,
      globalPowerRatio: this.powerState.globalPowerRatio,
      brownout: this.powerState.brownout,
      blackout: this.powerState.blackout,
      oreProduced: this.oreProduced,
      refinedProduced: this.refinedProduced,
      refinedConsumed: this.refinedConsumed,
      refinedThroughputPerMin: Math.round(refinedThroughputPerMin * 10) / 10,
      activeItems: this.items.length,
      stalledItems,
      avgTempC: Math.round(avgTempC * 100) / 100,
      peakTempC: Math.round(peakTempC * 100) / 100,
      overheatedCount,
      structureCount,
      contract: this.contract,
      alerts,
    };
  }

  /** Serializes complete deterministic state into a plain JSON-safe object. */
  exportState(): SerializedSimState {
    return {
      version: 1,
      seed: this.seed,
      tick: this.tick,
      speed: this.speed,
      credits: this.credits,
      nextStructureId: this.nextStructureId,
      nextItemId: this.nextItemId,
      below48Ticks: this.below48Ticks,
      blackoutLatched: this.blackoutLatched,
      oreProduced: this.oreProduced,
      refinedProduced: this.refinedProduced,
      refinedConsumed: this.refinedConsumed,
      refinedHistory: [...this.refinedHistory],
      contract: { ...this.contract },
      tiles: this.tiles.map((t) => ({
        x: t.x,
        y: t.y,
        terrain: t.terrain,
        temperatureC: t.temperatureC,
        structure: t.structure
          ? {
              ...t.structure,
              inputBuffer: [...t.structure.inputBuffer],
              outputBuffer: [...t.structure.outputBuffer],
            }
          : null,
      })),
      items: this.items.map((it) => ({ ...it })),
    };
  }

  /** Restores state from a previously exported JSON snapshot. */
  importState(data: SerializedSimState): void {
    if (data.version !== 1) {
      throw new Error(`Unsupported save version: ${String((data as { version?: unknown }).version)}`);
    }
    this.seed = data.seed;
    this.tick = data.tick;
    this.speed = data.speed;
    this.credits = data.credits;
    this.nextStructureId = data.nextStructureId;
    this.nextItemId = data.nextItemId;
    this.below48Ticks = data.below48Ticks;
    this.blackoutLatched = data.blackoutLatched;
    this.oreProduced = data.oreProduced;
    this.refinedProduced = data.refinedProduced;
    this.refinedConsumed = data.refinedConsumed;
    this.refinedHistory = [...data.refinedHistory];
    this.contract = data.contract ? { ...data.contract } : createInitialContractState();
    this.breakerResetRequested = false;

    this.tiles.length = 0;
    for (const saved of data.tiles) {
      const temp = saved.temperatureC;
      this.tiles.push({
        x: saved.x,
        y: saved.y,
        index: tileIndex(saved.x, saved.y),
        terrain: saved.terrain,
        temperatureC: temp,
        prevTemperatureC: temp,
        overheated: temp > 85,
        structure: saved.structure
          ? {
              ...saved.structure,
              inputBuffer: [...saved.structure.inputBuffer],
              outputBuffer: [...saved.structure.outputBuffer],
            }
          : null,
      });
    }

    this.items.length = 0;
    for (const it of data.items) {
      this.items.push({ ...it });
    }

    this.gridVersion++;
    const powerRes = solvePowerNetwork(this.tiles, {
      prevBelow48Ticks: this.below48Ticks,
      prevBlackoutLatched: this.blackoutLatched,
      regionalDemandMW: this.contract.targetMW,
    });
    this.powerState = powerRes.state;

    let sumTemp = 0;
    let peakTemp = AMBIENT_TEMP_C;
    let overheatedCount = 0;
    for (const t of this.tiles) {
      sumTemp += t.temperatureC;
      if (t.temperatureC > peakTemp) peakTemp = t.temperatureC;
      if (t.overheated) overheatedCount++;
    }
    const stalledItems = this.items.reduce((acc, it) => acc + (it.stalled ? 1 : 0), 0);
    this.refreshAlertsAndTelemetry(sumTemp / this.tiles.length, peakTemp, overheatedCount, stalledItems);
  }
}
