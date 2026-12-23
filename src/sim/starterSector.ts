import {
  AMBIENT_TEMP_C,
  GRID_HEIGHT,
  GRID_WIDTH,
  STRUCTURE_SPECS,
  tileIndex,
  type Direction,
  type ItemPacket,
  type Structure,
  type StructureType,
  type TerrainType,
  type Tile,
} from './types';

/** Mulberry32 seeded deterministic PRNG (zero Math.random usage) */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StarterSectorData {
  readonly tiles: Tile[];
  readonly items: ItemPacket[];
  readonly nextStructureId: number;
  readonly nextItemId: number;
  readonly credits: number;
}

/**
 * Generates a deterministic 32x32 sector with ore veins, coolant vents, and a
 * balanced starter loop running cleanly on tick 0:
 *   2 Extractors -> Conveyors -> Refinery -> Conveyors -> Reactor
 *   plus 1 adjacent Cooler (on a Coolant Vent) and 1 Substation covering all tiles.
 *
 * Starter Power Balance:
 *   Supply: 1 REACTOR = 45.0 MW
 *   Demand: 2 EXTRACTOR (8.0) + 8 CONVEYOR (1.6) + 1 REFINERY (12.0) + 1 COOLER (6.0) + 1 SUBSTATION (0.5) = 28.1 MW
 *   Headroom: 16.9 MW (62.4% load, steady 50.00 Hz)
 */
export function buildStarterSector(seed = 20261223): StarterSectorData {
  const rng = createSeededRng(seed);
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

  const setTerrain = (x: number, y: number, terrain: TerrainType) => {
    tiles[tileIndex(x, y)].terrain = terrain;
  };

  // Primary starter ore vein cluster (west of starter refinery)
  const starterOreCoords: ReadonlyArray<readonly [number, number]> = [
    [10, 14], [11, 14], [11, 15], [10, 16], [11, 16], [10, 15],
  ];
  for (const [x, y] of starterOreCoords) setTerrain(x, y, 'ORE_VEIN');

  // Expansion ore veins placed deterministically around the sector
  const clusterCenters: ReadonlyArray<readonly [number, number]> = [
    [6, 7],
    [23, 8],
    [8, 24],
    [24, 22],
  ];
  for (const [cx, cy] of clusterCenters) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= 2 && rng() > 0.25) {
          setTerrain(cx + dx, cy + dy, 'ORE_VEIN');
        }
      }
    }
  }

  // Coolant vents providing +25% bonus cooling to placed COOLER units
  const ventCoords: ReadonlyArray<readonly [number, number]> = [
    [17, 14], // beneath starter cooler
    [19, 17],
    [12, 8],
    [24, 15],
    [11, 22],
  ];
  for (const [x, y] of ventCoords) setTerrain(x, y, 'COOLANT_VENT');

  let nextStructureId = 1;
  const place = (x: number, y: number, type: StructureType, direction: Direction): Structure => {
    const struct: Structure = {
      id: nextStructureId++,
      type,
      x,
      y,
      direction,
      enabled: true,
      powerRatio: type === 'REACTOR' ? 1.0 : 1.0,
      workload: 0,
      connectedNetworkId: 0,
      progressTicks: 0,
      fuelTicksRemaining: type === 'REACTOR' ? STRUCTURE_SPECS.REACTOR.fuelBurnTicks : 0,
      inputBuffer:
        type === 'REACTOR'
          ? ['REFINED', 'REFINED', 'REFINED', 'REFINED']
          : type === 'REFINERY'
            ? ['ORE', 'ORE']
            : [],
      outputBuffer: [],
      stalled: false,
      overheatedWarning: false,
      thermalShutdown: false,
      totalProduced: 0,
      totalConsumed: 0,
    };
    tiles[tileIndex(x, y)].structure = struct;
    return struct;
  };

  // --- Balanced Starter Loop ---
  // Substation covering x in [10..20], y in [8..18]
  place(15, 13, 'SUBSTATION', 0);

  // North Ore branch: (11,14) -> (12,14) E -> (13,14) S -> (13,15) E -> Refinery (14,15)
  place(11, 14, 'EXTRACTOR', 1);
  place(12, 14, 'CONVEYOR', 1);
  place(13, 14, 'CONVEYOR', 2);
  place(13, 15, 'CONVEYOR', 1);

  // South Ore branch: (11,16) -> (12,16) E -> (13,16) E -> (14,16) N -> Refinery (14,15)
  place(11, 16, 'EXTRACTOR', 1);
  place(12, 16, 'CONVEYOR', 1);
  place(13, 16, 'CONVEYOR', 1);
  place(14, 16, 'CONVEYOR', 0);

  // Fuel Refinery -> 2 Conveyors -> Fission Reactor + Cooler
  place(14, 15, 'REFINERY', 1);
  place(15, 15, 'CONVEYOR', 1);
  place(16, 15, 'CONVEYOR', 1);
  place(17, 15, 'REACTOR', 1);
  place(17, 14, 'COOLER', 2);

  // Pre-seed moving items so tick 0 immediately renders living logistics motion
  let nextItemId = 1;
  const items: ItemPacket[] = [
    { id: nextItemId++, type: 'ORE', tileX: 12, tileY: 14, entryDir: 3, progress: 0.45, prevX: 11.95, prevY: 14, stalled: false },
    { id: nextItemId++, type: 'ORE', tileX: 13, tileY: 15, entryDir: 0, progress: 0.2, prevX: 13, prevY: 14.7, stalled: false },
    { id: nextItemId++, type: 'ORE', tileX: 12, tileY: 16, entryDir: 3, progress: 0.7, prevX: 12.2, prevY: 16, stalled: false },
    { id: nextItemId++, type: 'ORE', tileX: 14, tileY: 16, entryDir: 3, progress: 0.15, prevX: 13.65, prevY: 16, stalled: false },
    { id: nextItemId++, type: 'REFINED', tileX: 15, tileY: 15, entryDir: 3, progress: 0.5, prevX: 15.0, prevY: 15, stalled: false },
    { id: nextItemId++, type: 'REFINED', tileX: 16, tileY: 15, entryDir: 3, progress: 0.1, prevX: 15.6, prevY: 15, stalled: false },
  ];

  // Warm operating temperatures on active starter structures
  tiles[tileIndex(17, 15)].temperatureC = 42.0;
  tiles[tileIndex(17, 15)].prevTemperatureC = 42.0;
  tiles[tileIndex(14, 15)].temperatureC = 34.0;
  tiles[tileIndex(14, 15)].prevTemperatureC = 34.0;

  return {
    tiles,
    items,
    nextStructureId,
    nextItemId,
    credits: 2400,
  };
}
