import type { Direction, StructureType } from '../sim/types';

export type DataLensMode = 'STD' | 'PWR' | 'TEMP' | 'FLOW';

export type OperationalState =
  | 'NOMINAL'
  | 'BROWNOUT'
  | 'OVERHEAT'
  | 'STALLED'
  | 'DISABLED';

export interface HoverPlacementStatus {
  readonly x: number;
  readonly y: number;
  readonly valid: boolean;
  readonly reason: string;
  readonly cost: number;
}

export interface SelectedStructureSnapshot {
  readonly id: number;
  readonly type: StructureType;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly direction: Direction;
  readonly enabled: boolean;
  readonly state: OperationalState;
  readonly powerMW: number;
  readonly isGenerator: boolean;
  readonly powerRatio: number;
  readonly efficiencyPct: number;
  readonly temperatureC: number;
  readonly overheated: boolean;
  readonly inputCount: number;
  readonly inputCap: number;
  readonly outputCount: number;
  readonly outputCap: number;
  readonly fuelPct: number | null;
  readonly stalled: boolean;
  readonly connected: boolean;
  readonly totalProduced: number;
  readonly totalConsumed: number;
}

export const DIR_LABELS: readonly [string, string, string, string] = ['N', 'E', 'S', 'W'];
