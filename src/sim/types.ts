export const GRID_WIDTH = 32;
export const GRID_HEIGHT = 32;
export const GRID_TILE_COUNT = GRID_WIDTH * GRID_HEIGHT;

export const TICK_HZ = 20;
export const FIXED_DT = 1 / TICK_HZ; // 0.05s

export const AMBIENT_TEMP_C = 22.0;
export const OVERHEAT_WARN_C = 85.0;
export const OVERHEAT_SHUTDOWN_C = 105.0;
export const OVERHEAT_RECOVERY_C = 82.0;

export const NOMINAL_FREQ_HZ = 50.0;
export const MIN_FREQ_HZ = 47.5;
export const BROWNOUT_FREQ_HZ = 49.0;
export const BLACKOUT_FREQ_HZ = 48.0;
export const BLACKOUT_SUSTAIN_TICKS = 40; // 2.0 sim seconds sustained below 48.00 Hz
export const SUBSTATION_RADIUS = 5; // Chebyshev radius

/** 0: North (-Y), 1: East (+X), 2: South (+Y), 3: West (-X) */
export type Direction = 0 | 1 | 2 | 3;

export const DIR_DX: readonly [number, number, number, number] = [0, 1, 0, -1];
export const DIR_DY: readonly [number, number, number, number] = [-1, 0, 1, 0];

export function oppositeDir(dir: Direction): Direction {
  return ((dir + 2) % 4) as Direction;
}

export type TerrainType = 'FLOOR' | 'ORE_VEIN' | 'COOLANT_VENT';
export type ItemType = 'ORE' | 'REFINED' | 'COOLANT';

export type StructureType =
  | 'EXTRACTOR'
  | 'CONVEYOR'
  | 'REFINERY'
  | 'REACTOR'
  | 'COOLER'
  | 'SUBSTATION';

export type BuildTool = StructureType | 'SELECT' | 'REMOVE';

export type SpeedMultiplier = 0 | 1 | 2 | 5;

export interface StructureSpec {
  readonly type: StructureType;
  readonly label: string;
  readonly buildCost: number;
  readonly powerDrawMW: number;
  readonly powerSupplyMW: number;
  readonly heatPerTickActive: number;
  readonly heatIdleFactor: number;
  readonly coolPowerCPerTick: number;
  readonly beltSpeedPerTick: number; // progress delta per tick (0.05 = 20 ticks/tile)
  readonly mineIntervalTicks: number;
  readonly processTicks: number;
  readonly fuelBurnTicks: number;
  readonly inputBufferCap: number;
  readonly outputBufferCap: number;
  readonly requiresOreVein: boolean;
}

export const STRUCTURE_SPECS: Readonly<Record<StructureType, StructureSpec>> = {
  EXTRACTOR: {
    type: 'EXTRACTOR',
    label: 'Ore Extractor',
    buildCost: 120,
    powerDrawMW: 4.0,
    powerSupplyMW: 0,
    heatPerTickActive: 0.65,
    heatIdleFactor: 0.1,
    coolPowerCPerTick: 0,
    beltSpeedPerTick: 0,
    mineIntervalTicks: 24,
    processTicks: 0,
    fuelBurnTicks: 0,
    inputBufferCap: 0,
    outputBufferCap: 4,
    requiresOreVein: true,
  },
  CONVEYOR: {
    type: 'CONVEYOR',
    label: 'Conveyor Belt',
    buildCost: 15,
    powerDrawMW: 0.2,
    powerSupplyMW: 0,
    heatPerTickActive: 0.04,
    heatIdleFactor: 0.1,
    coolPowerCPerTick: 0,
    beltSpeedPerTick: 0.05, // exactly 20 ticks per tile at powerRatio = 1.0
    mineIntervalTicks: 0,
    processTicks: 0,
    fuelBurnTicks: 0,
    inputBufferCap: 0,
    outputBufferCap: 0,
    requiresOreVein: false,
  },
  REFINERY: {
    type: 'REFINERY',
    label: 'Fuel Refinery',
    buildCost: 340,
    powerDrawMW: 12.0,
    powerSupplyMW: 0,
    heatPerTickActive: 1.65,
    heatIdleFactor: 0.08,
    coolPowerCPerTick: 0,
    beltSpeedPerTick: 0,
    mineIntervalTicks: 0,
    processTicks: 30,
    fuelBurnTicks: 0,
    inputBufferCap: 6,
    outputBufferCap: 4,
    requiresOreVein: false,
  },
  REACTOR: {
    type: 'REACTOR',
    label: 'Fission Reactor',
    buildCost: 650,
    powerDrawMW: 0,
    powerSupplyMW: 45.0,
    heatPerTickActive: 4.0,
    heatIdleFactor: 0.12,
    coolPowerCPerTick: 0,
    beltSpeedPerTick: 0,
    mineIntervalTicks: 0,
    processTicks: 0,
    fuelBurnTicks: 90,
    inputBufferCap: 8,
    outputBufferCap: 0,
    requiresOreVein: false,
  },
  COOLER: {
    type: 'COOLER',
    label: 'Active Cooler',
    buildCost: 220,
    powerDrawMW: 6.0,
    powerSupplyMW: 0,
    heatPerTickActive: 0,
    heatIdleFactor: 0,
    coolPowerCPerTick: 2.6,
    beltSpeedPerTick: 0,
    mineIntervalTicks: 0,
    processTicks: 0,
    fuelBurnTicks: 0,
    inputBufferCap: 0,
    outputBufferCap: 0,
    requiresOreVein: false,
  },
  SUBSTATION: {
    type: 'SUBSTATION',
    label: 'Grid Substation',
    buildCost: 160,
    powerDrawMW: 0.5,
    powerSupplyMW: 0,
    heatPerTickActive: 0.12,
    heatIdleFactor: 0.15,
    coolPowerCPerTick: 0,
    beltSpeedPerTick: 0,
    mineIntervalTicks: 0,
    processTicks: 0,
    fuelBurnTicks: 0,
    inputBufferCap: 0,
    outputBufferCap: 0,
    requiresOreVein: false,
  },
};

export interface Structure {
  readonly id: number;
  readonly type: StructureType;
  readonly x: number;
  readonly y: number;
  direction: Direction;
  enabled: boolean;
  /** 0..1 fraction of rated power delivered this tick */
  powerRatio: number;
  /** 0..1 live mechanical workload fraction driving heat & visuals */
  workload: number;
  connectedNetworkId: number; // -1 if unlinked
  progressTicks: number;
  fuelTicksRemaining: number;
  inputBuffer: ItemType[];
  outputBuffer: ItemType[];
  /** True when output is blocked / downstream jammed */
  stalled: boolean;
  /** True when temp > 85 C */
  overheatedWarning: boolean;
  /** True when temp > 105 C (recovers below 82 C) */
  thermalShutdown: boolean;
  totalProduced: number;
  totalConsumed: number;
}

export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly index: number;
  terrain: TerrainType;
  temperatureC: number;
  prevTemperatureC: number;
  overheated: boolean;
  structure: Structure | null;
}

export interface ItemPacket {
  readonly id: number;
  readonly type: ItemType;
  tileX: number;
  tileY: number;
  /** Direction edge from which item entered current tile (for smooth corner rendering) */
  entryDir: Direction;
  /** Normalized progress along current conveyor tile [0..1] */
  progress: number;
  /** Continuous tile-space coordinates captured before the tick for render lerp */
  prevX: number;
  prevY: number;
  /** True when blocked by downstream congestion or full consumer */
  stalled: boolean;
}

export type AlertSeverity = 'WARN' | 'FAULT';
export type AlertKind = 'BLACKOUT' | 'BROWNOUT' | 'OVERHEAT' | 'STALLED_SUPPLY';

export interface SimAlert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly severity: AlertSeverity;
  readonly tileX: number;
  readonly tileY: number;
  readonly message: string;
}

export interface NetworkComponentSummary {
  readonly networkId: number;
  readonly supplyMW: number;
  readonly demandMW: number;
  readonly loadRatio: number;
  readonly powerRatio: number;
  readonly frequencyHz: number;
  readonly brownout: boolean;
  readonly blackout: boolean;
  readonly below48Ticks: number;
  readonly nodeIds: number[];
}

export interface PowerNetworkState {
  readonly totalSupplyMW: number;
  readonly totalDemandMW: number;
  readonly gridFrequencyHz: number;
  readonly globalPowerRatio: number;
  readonly brownout: boolean;
  readonly blackout: boolean;
  readonly below48Ticks: number;
  readonly components: NetworkComponentSummary[];
  readonly links: Array<{ fromX: number; fromY: number; toX: number; toY: number }>;
}

export interface ContractState {
  readonly tier: number;
  readonly label: string;
  readonly targetMW: number;
  readonly stableTicks: number;
  readonly requiredStableTicks: number;
  readonly delivering: boolean;
  readonly rewardCreditsPerSec: number;
  readonly totalBonusEarned: number;
}

export interface SimTelemetry {
  readonly tick: number;
  readonly simTimeSec: number;
  readonly speed: SpeedMultiplier;
  readonly credits: number;
  readonly totalSupplyMW: number;
  readonly totalDemandMW: number;
  readonly localDemandMW: number;
  readonly regionalDemandMW: number;
  readonly netMW: number;
  readonly gridFrequencyHz: number;
  readonly globalPowerRatio: number;
  readonly brownout: boolean;
  readonly blackout: boolean;
  readonly oreProduced: number;
  readonly refinedProduced: number;
  readonly refinedConsumed: number;
  readonly refinedThroughputPerMin: number;
  readonly activeItems: number;
  readonly stalledItems: number;
  readonly avgTempC: number;
  readonly peakTempC: number;
  readonly overheatedCount: number;
  readonly structureCount: number;
  readonly contract: ContractState;
  readonly alerts: readonly SimAlert[];
}

export interface PlacementResult {
  readonly valid: boolean;
  readonly reason: string;
  readonly cost: number;
}

export interface SerializedSimState {
  readonly version: 1;
  readonly seed: number;
  readonly tick: number;
  readonly speed: SpeedMultiplier;
  readonly credits: number;
  readonly nextStructureId: number;
  readonly nextItemId: number;
  readonly below48Ticks: number;
  readonly blackoutLatched: boolean;
  readonly oreProduced: number;
  readonly refinedProduced: number;
  readonly refinedConsumed: number;
  readonly refinedHistory: number[];
  readonly contract?: ContractState;
  readonly tiles: Array<{
    x: number;
    y: number;
    terrain: TerrainType;
    temperatureC: number;
    structure: Structure | null;
  }>;
  readonly items: ItemPacket[];
}

export function tileIndex(x: number, y: number): number {
  return y * GRID_WIDTH + x;
}

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && x < GRID_WIDTH && y >= 0 && y < GRID_HEIGHT;
}

export function chebyshevDistance(x0: number, y0: number, x1: number, y1: number): number {
  return Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1));
}

export function itemWorldPos(item: Pick<ItemPacket, 'tileX' | 'tileY' | 'progress' | 'entryDir'>, exitDir: Direction): { x: number; y: number } {
  const inX = item.tileX + DIR_DX[item.entryDir] * 0.5;
  const inY = item.tileY + DIR_DY[item.entryDir] * 0.5;
  const outX = item.tileX + DIR_DX[exitDir] * 0.5;
  const outY = item.tileY + DIR_DY[exitDir] * 0.5;
  const t = item.progress;
  // Quadratic Bezier through tile center (tileX, tileY) for smooth corner paths
  const inv = 1 - t;
  return {
    x: inv * inv * inX + 2 * inv * t * item.tileX + t * t * outX,
    y: inv * inv * inY + 2 * inv * t * item.tileY + t * t * outY,
  };
}
