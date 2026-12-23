import { describe, expect, it } from 'vitest';
import { stepThermalSystem } from '../thermalSystem';
import {
  AMBIENT_TEMP_C,
  GRID_HEIGHT,
  GRID_TILE_COUNT,
  GRID_WIDTH,
  OVERHEAT_SHUTDOWN_C,
  OVERHEAT_WARN_C,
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
function placeUnit(tiles: Tile[], x: number, y: number, type: StructureType, workload = 1): Structure {
  const s: Structure = {
    id: seq++,
    type,
    x,
    y,
    direction: 1,
    enabled: true,
    powerRatio: 1,
    workload,
    connectedNetworkId: 0,
    progressTicks: 0,
    fuelTicksRemaining: type === 'REACTOR' ? 9999 : 0,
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

describe('thermalSystem', () => {
  it('drives an uncooled active reactor above 85 C warning and into 105 C shutdown', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    const reactor = placeUnit(tiles, 15, 15, 'REACTOR', 1.0);
    const scratch = new Float64Array(GRID_TILE_COUNT);

    let warned = false;
    let shutDown = false;
    let peakTemp = AMBIENT_TEMP_C;

    for (let t = 0; t < 200; t++) {
      stepThermalSystem(tiles, scratch);
      const temp = tiles[tileIndex(15, 15)].temperatureC;
      if (temp > peakTemp) peakTemp = temp;
      if (reactor.overheatedWarning) warned = true;
      if (reactor.thermalShutdown) shutDown = true;
    }

    expect(peakTemp).toBeGreaterThan(OVERHEAT_SHUTDOWN_C);
    expect(warned).toBe(true);
    expect(shutDown).toBe(true);
    // Heat must conduct into orthogonal neighbor tiles above ambient
    expect(tiles[tileIndex(16, 15)].temperatureC).toBeGreaterThan(AMBIENT_TEMP_C + 5);
  });

  it('stabilizes an active reactor safely below 85 C when adjacent to a powered Cooler', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    const reactor = placeUnit(tiles, 15, 15, 'REACTOR', 1.0);
    placeUnit(tiles, 15, 14, 'COOLER', 1.0);
    const scratch = new Float64Array(GRID_TILE_COUNT);

    for (let t = 0; t < 400; t++) {
      stepThermalSystem(tiles, scratch);
    }

    const rTemp = tiles[tileIndex(15, 15)].temperatureC;
    expect(rTemp).toBeGreaterThan(AMBIENT_TEMP_C);
    expect(rTemp).toBeLessThan(OVERHEAT_WARN_C);
    expect(reactor.overheatedWarning).toBe(false);
    expect(reactor.thermalShutdown).toBe(false);
    expect(Number.isFinite(rTemp)).toBe(true);
  });

  it('does not cool when the Cooler is unpowered', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    const reactor = placeUnit(tiles, 15, 15, 'REACTOR', 1.0);
    const cooler = placeUnit(tiles, 15, 14, 'COOLER', 0);
    cooler.powerRatio = 0;
    const scratch = new Float64Array(GRID_TILE_COUNT);

    for (let t = 0; t < 160; t++) {
      stepThermalSystem(tiles, scratch);
    }

    expect(tiles[tileIndex(15, 15)].temperatureC).toBeGreaterThan(OVERHEAT_WARN_C);
    expect(reactor.overheatedWarning).toBe(true);
  });
});
