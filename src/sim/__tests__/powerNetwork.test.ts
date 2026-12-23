import { describe, expect, it } from 'vitest';
import { solvePowerNetwork } from '../powerNetwork';
import {
  AMBIENT_TEMP_C,
  BLACKOUT_SUSTAIN_TICKS,
  BROWNOUT_FREQ_HZ,
  GRID_HEIGHT,
  GRID_WIDTH,
  MIN_FREQ_HZ,
  NOMINAL_FREQ_HZ,
  STRUCTURE_SPECS,
  tileIndex,
  type Structure,
  type StructureType,
  type Tile,
} from '../types';

function makeEmptyTiles(): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      tiles.push({
        x,
        y,
        index: tileIndex(x, y),
        terrain: 'FLOOR',
        temperatureC: AMBIENT_TEMP_C,
        prevTemperatureC: AMBIENT_TEMP_C,
        overheated: false,
        structure: null,
      });
    }
  }
  return tiles;
}

let seq = 1;
function addStruct(tiles: Tile[], x: number, y: number, type: StructureType): Structure {
  const s: Structure = {
    id: seq++,
    type,
    x,
    y,
    direction: 1,
    enabled: true,
    powerRatio: 1,
    workload: 0,
    connectedNetworkId: -1,
    progressTicks: 0,
    fuelTicksRemaining: type === 'REACTOR' ? STRUCTURE_SPECS.REACTOR.fuelBurnTicks : 0,
    inputBuffer: [],
    outputBuffer: [],
    stalled: false,
    overheatedWarning: false,
    thermalShutdown: false,
    totalProduced: 0,
    totalConsumed: 0,
  };
  tiles[tileIndex(x, y)].structure = s;
  return s;
}

describe('powerNetwork', () => {
  it('holds nominal 50.00 Hz and full powerRatio under balanced load', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    addStruct(tiles, 10, 10, 'SUBSTATION'); // 0.5 MW
    addStruct(tiles, 12, 10, 'REACTOR'); // +45 MW
    addStruct(tiles, 11, 10, 'REFINERY'); // 12 MW
    addStruct(tiles, 10, 12, 'REFINERY'); // 12 MW
    addStruct(tiles, 13, 12, 'REFINERY'); // 12 MW
    addStruct(tiles, 14, 12, 'COOLER'); // 6 MW
    // Total demand = 42.5 MW <= 45.0 MW

    const res = solvePowerNetwork(tiles, { prevBelow48Ticks: 0, prevBlackoutLatched: false });
    expect(res.state.totalSupplyMW).toBeCloseTo(45, 2);
    expect(res.state.totalDemandMW).toBeCloseTo(42.5, 2);
    expect(res.state.gridFrequencyHz).toBe(NOMINAL_FREQ_HZ);
    expect(res.state.globalPowerRatio).toBe(1.0);
    expect(res.state.brownout).toBe(false);
    expect(res.state.blackout).toBe(false);
  });

  it('droops frequency below 49.00 Hz and scales powerRatio under brownout overload', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    addStruct(tiles, 10, 10, 'SUBSTATION'); // 0.5 MW
    addStruct(tiles, 12, 10, 'REACTOR'); // +45 MW
    // 4 Refineries (48 MW) + 1 Cooler (6 MW) + 1 Substation (0.5 MW) = 54.5 MW (~21% overload)
    addStruct(tiles, 8, 8, 'REFINERY');
    addStruct(tiles, 9, 8, 'REFINERY');
    addStruct(tiles, 11, 8, 'REFINERY');
    addStruct(tiles, 12, 8, 'REFINERY');
    addStruct(tiles, 14, 10, 'COOLER');

    const res = solvePowerNetwork(tiles, { prevBelow48Ticks: 0, prevBlackoutLatched: false });
    expect(res.state.totalSupplyMW).toBe(45);
    expect(res.state.totalDemandMW).toBeCloseTo(54.5, 2);
    expect(res.state.gridFrequencyHz).toBeLessThan(BROWNOUT_FREQ_HZ);
    expect(res.state.gridFrequencyHz).toBeGreaterThanOrEqual(MIN_FREQ_HZ);
    expect(res.state.brownout).toBe(true);
    expect(res.state.blackout).toBe(false);
    expect(res.state.globalPowerRatio).toBeLessThan(0.85);
    expect(res.state.globalPowerRatio).toBeGreaterThan(0);

    // Every connected consumer must receive throttled powerRatio
    const consumer = tiles[tileIndex(8, 8)].structure!;
    expect(consumer.powerRatio).toBeCloseTo(res.state.globalPowerRatio, 4);
  });

  it('trips cascade blackout after sustained overload below 48.00 Hz', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    addStruct(tiles, 10, 10, 'SUBSTATION');
    addStruct(tiles, 11, 10, 'REACTOR'); // +45 MW
    // 6 Refineries = 72 MW + 0.5 MW = 72.5 MW -> severe overload (clamped to 47.50 Hz)
    for (let i = 0; i < 6; i++) {
      addStruct(tiles, 8 + i, 12, 'REFINERY');
    }

    let below48 = 0;
    let latched = false;
    let last = solvePowerNetwork(tiles, { prevBelow48Ticks: below48, prevBlackoutLatched: latched });
    for (let t = 0; t < BLACKOUT_SUSTAIN_TICKS; t++) {
      last = solvePowerNetwork(tiles, { prevBelow48Ticks: below48, prevBlackoutLatched: latched });
      below48 = last.nextBelow48Ticks;
      latched = last.nextBlackoutLatched;
    }

    expect(last.state.blackout).toBe(true);
    expect(last.state.gridFrequencyHz).toBe(MIN_FREQ_HZ);
    expect(last.state.globalPowerRatio).toBe(0);
    expect(latched).toBe(true);
  });

  it('keeps structures outside the 5-tile Chebyshev substation radius isolated', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    addStruct(tiles, 10, 10, 'SUBSTATION');
    addStruct(tiles, 12, 10, 'REACTOR');
    const inside = addStruct(tiles, 15, 15, 'REFINERY'); // Chebyshev dist = 5 -> connected
    const outside = addStruct(tiles, 16, 15, 'REFINERY'); // Chebyshev dist = 6 -> isolated

    solvePowerNetwork(tiles, { prevBelow48Ticks: 0, prevBlackoutLatched: false });
    expect(inside.powerRatio).toBe(1.0);
    expect(outside.powerRatio).toBe(0);
    expect(inside.connectedNetworkId).not.toBe(outside.connectedNetworkId);
  });
});
