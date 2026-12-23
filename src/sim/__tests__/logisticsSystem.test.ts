import { describe, expect, it } from 'vitest';
import { stepLogisticsSystem } from '../logisticsSystem';
import {
  AMBIENT_TEMP_C,
  GRID_HEIGHT,
  GRID_WIDTH,
  tileIndex,
  type Direction,
  type ItemPacket,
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
function addBelt(tiles: Tile[], x: number, y: number, direction: Direction): Structure {
  const s: Structure = {
    id: seq++,
    type: 'CONVEYOR',
    x,
    y,
    direction,
    enabled: true,
    powerRatio: 1,
    workload: 0,
    connectedNetworkId: 0,
    progressTicks: 0,
    fuelTicksRemaining: 0,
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

function addBuilding(tiles: Tile[], x: number, y: number, type: StructureType, direction: Direction): Structure {
  const s: Structure = {
    id: seq++,
    type,
    x,
    y,
    direction,
    enabled: true,
    powerRatio: 1,
    workload: 0,
    connectedNetworkId: 0,
    progressTicks: 0,
    fuelTicksRemaining: 0,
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

describe('logisticsSystem', () => {
  it('moves an item across conveyor tiles in exact deterministic 20-tick intervals', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    addBelt(tiles, 5, 5, 1); // E
    addBelt(tiles, 6, 5, 1); // E
    addBelt(tiles, 7, 5, 2); // S (corner)
    addBelt(tiles, 7, 6, 2); // S

    const items: ItemPacket[] = [
      { id: 1, type: 'ORE', tileX: 5, tileY: 5, entryDir: 3, progress: 0, prevX: 4.5, prevY: 5, stalled: false },
    ];
    let nextId = 2;

    // After 19 ticks: still on (5,5) at progress 0.95
    for (let t = 0; t < 19; t++) {
      nextId = stepLogisticsSystem(tiles, items, nextId).nextItemId;
    }
    expect(items[0].tileX).toBe(5);
    expect(items[0].tileY).toBe(5);
    expect(items[0].progress).toBeCloseTo(0.95, 6);

    // Tick 20: exact handoff to (6,5) at progress 0
    nextId = stepLogisticsSystem(tiles, items, nextId).nextItemId;
    expect(items[0].tileX).toBe(6);
    expect(items[0].tileY).toBe(5);
    expect(items[0].progress).toBe(0);

    // Tick 40: exact handoff to corner (7,5) entering from West (3)
    for (let t = 0; t < 20; t++) {
      nextId = stepLogisticsSystem(tiles, items, nextId).nextItemId;
    }
    expect(items[0].tileX).toBe(7);
    expect(items[0].tileY).toBe(5);
    expect(items[0].entryDir).toBe(3);

    // Tick 60: turns South onto (7,6) entering from North (0)
    for (let t = 0; t < 20; t++) {
      nextId = stepLogisticsSystem(tiles, items, nextId).nextItemId;
    }
    expect(items[0].tileX).toBe(7);
    expect(items[0].tileY).toBe(6);
    expect(items[0].entryDir).toBe(0);
    expect(items.length).toBe(1);
  });

  it('exhibits physical queue backpressure without losing items when output is blocked', () => {
    seq = 1;
    const tiles = makeEmptyTiles();
    tiles[tileIndex(2, 5)].terrain = 'ORE_VEIN';
    const extractor = addBuilding(tiles, 2, 5, 'EXTRACTOR', 1);
    addBelt(tiles, 3, 5, 1);
    addBelt(tiles, 4, 5, 1);
    addBelt(tiles, 5, 5, 1);
    // Dead-end after (5,5) — no consumer or downstream belt!

    const items: ItemPacket[] = [];
    let nextId = 1;
    let totalMined = 0;

    for (let t = 0; t < 260; t++) {
      const res = stepLogisticsSystem(tiles, items, nextId);
      nextId = res.nextItemId;
      totalMined += res.oreProducedDelta;
    }

    // 3 belt tiles hold 3 stalled items + extractor outputBuffer fills to 4 = 7 exact items conserved!
    expect(items.length).toBe(3);
    expect(extractor.outputBuffer.length).toBe(4);
    expect(totalMined).toBe(items.length + extractor.outputBuffer.length);
    expect(extractor.stalled).toBe(true);

    // Verify all 3 belt items occupy distinct tiles and are stalled at edge progress = 1.0
    const seenCoords = new Set(items.map((it) => `${it.tileX},${it.tileY}`));
    expect(seenCoords.size).toBe(3);
    for (const it of items) {
      expect(it.stalled).toBe(true);
      expect(it.progress).toBe(1.0);
    }
  });
});
