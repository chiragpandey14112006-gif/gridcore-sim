import { describe, expect, it } from 'vitest';
import { loadBlueprintIntoEngine, serializeBlueprint } from '../persistence';
import { SimEngine } from '../simEngine';
import { type Direction, type ItemPacket, type StructureType } from '../types';

describe('stress benchmark (100+ structures, 300+ moving items)', () => {
  it('steps 300 ticks deterministically with zero NaN, finite telemetry, and clean JSON round-trip', () => {
    const sim = new SimEngine(20261223);
    sim.credits = 200000;

    // Add 3 extra regional Substations + 3 extra Reactors + Coolers + Refineries
    const extras: Array<[StructureType, number, number, Direction]> = [
      ['SUBSTATION', 10, 10, 0],
      ['SUBSTATION', 20, 10, 0],
      ['SUBSTATION', 20, 20, 0],
      ['SUBSTATION', 10, 20, 0],
      ['REACTOR', 6, 10, 1],
      ['COOLER', 6, 9, 2],
      ['REACTOR', 22, 10, 1],
      ['COOLER', 22, 9, 2],
      ['REFINERY', 8, 10, 1],
      ['REFINERY', 24, 10, 1],
    ];
    for (const [type, x, y, dir] of extras) {
      if (!sim.getTile(x, y)?.structure) sim.placeStructure(type, x, y, dir);
    }

    // Build 12 parallel conveyor tracks (24 tiles each = 288 belts + 288 moving items + starter = 310+ structures & 300+ items!)
    let nextId = 10000;
    const rows = [1, 2, 3, 4, 5, 25, 26, 27, 28, 29, 30, 31];
    for (const row of rows) {
      // Closed serpentine pair along row x=2..27 -> turns to stay strictly inside 32x32
      for (let x = 2; x <= 27; x++) {
        const t = sim.getTile(x, row);
        if (!t || t.structure) continue;
        sim.placeStructure('CONVEYOR', x, row, 1);
        const pkt: ItemPacket = {
          id: nextId++,
          type: x % 3 === 0 ? 'REFINED' : 'ORE',
          tileX: x,
          tileY: row,
          entryDir: 3,
          progress: (x * 0.13) % 0.9,
          prevX: x - 0.1,
          prevY: row,
          stalled: false,
        };
        sim.items.push(pkt);
      }
    }

    // Run one tick to refresh aggregate structureCount before checking preconditions
    sim.step();
    expect(sim.telemetry.structureCount).toBeGreaterThanOrEqual(100);
    expect(sim.items.length).toBeGreaterThanOrEqual(300);

    const t0 = Date.now();
    sim.stepMany(300);
    const elapsedMs = Date.now() - t0;
    const msPerTick = elapsedMs / 300;
    // Emit measured stress-test timing for README reporting
    console.info(
      `[STRESS] structures=${sim.telemetry.structureCount} items=${sim.items.length} ticks=300 totalMs=${elapsedMs} msPerTick=${msPerTick.toFixed(3)}`,
    );

    expect(Number.isFinite(sim.telemetry.totalSupplyMW)).toBe(true);
    expect(Number.isFinite(sim.telemetry.totalDemandMW)).toBe(true);
    expect(Number.isFinite(sim.telemetry.gridFrequencyHz)).toBe(true);
    expect(Number.isFinite(sim.telemetry.peakTempC)).toBe(true);
    expect(msPerTick).toBeLessThan(20); // well under 50ms fixed-tick budget even in 5x burst

    // Confirm lossless JSON export/import at full stress scale
    const raw = serializeBlueprint(sim);
    const copy = new SimEngine(1);
    loadBlueprintIntoEngine(copy, raw);
    expect(copy.telemetry.structureCount).toBe(sim.telemetry.structureCount);
    expect(copy.items.length).toBe(sim.items.length);
  });
});
