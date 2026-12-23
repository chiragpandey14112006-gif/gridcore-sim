import { describe, expect, it } from 'vitest';
import { SimEngine } from '../simEngine';
import { NOMINAL_FREQ_HZ, OVERHEAT_WARN_C } from '../types';

describe('starterSector & SimEngine', () => {
  it('runs 600 ticks (30 sim seconds) with zero NaN, sustained 50 Hz power, and positive refined throughput', () => {
    const sim = new SimEngine(20261223);
    expect(sim.telemetry.gridFrequencyHz).toBe(NOMINAL_FREQ_HZ);
    expect(sim.items.length).toBeGreaterThan(0);

    for (let t = 0; t < 600; t++) {
      sim.step();
      expect(sim.telemetry.gridFrequencyHz).toBe(NOMINAL_FREQ_HZ);
      expect(sim.telemetry.brownout).toBe(false);
      expect(sim.telemetry.blackout).toBe(false);
      expect(Number.isNaN(sim.telemetry.peakTempC)).toBe(false);
      expect(Number.isNaN(sim.telemetry.totalDemandMW)).toBe(false);
      expect(Number.isNaN(sim.telemetry.totalSupplyMW)).toBe(false);
    }

    // Verify zero NaN across every tile and item packet
    for (const tile of sim.tiles) {
      expect(Number.isFinite(tile.temperatureC)).toBe(true);
      expect(Number.isFinite(tile.prevTemperatureC)).toBe(true);
      if (tile.structure) {
        expect(Number.isFinite(tile.structure.powerRatio)).toBe(true);
        expect(Number.isFinite(tile.structure.workload)).toBe(true);
      }
    }
    for (const it of sim.items) {
      expect(Number.isFinite(it.progress)).toBe(true);
      expect(Number.isFinite(it.prevX)).toBe(true);
      expect(Number.isFinite(it.prevY)).toBe(true);
    }

    expect(sim.telemetry.oreProduced).toBeGreaterThan(20);
    expect(sim.telemetry.refinedProduced).toBeGreaterThan(10);
    expect(sim.telemetry.refinedConsumed).toBeGreaterThan(4);
    expect(sim.telemetry.refinedThroughputPerMin).toBeGreaterThan(0);
    expect(sim.telemetry.peakTempC).toBeLessThan(OVERHEAT_WARN_C);
  });

  it('produces bit-for-bit deterministic state for identical seeds and round-trips JSON export/import', () => {
    const a = new SimEngine(42);
    const b = new SimEngine(42);

    a.stepMany(180);
    b.stepMany(180);

    expect(JSON.stringify(a.exportState())).toBe(JSON.stringify(b.exportState()));

    // Serialize mid-run, restore into a fresh engine, step 120 more ticks, verify exact match
    const saved = JSON.parse(JSON.stringify(a.exportState()));
    const restored = new SimEngine(999);
    restored.importState(saved);

    a.stepMany(120);
    restored.stepMany(120);

    expect(restored.telemetry).toEqual(a.telemetry);
    expect(JSON.stringify(restored.exportState())).toBe(JSON.stringify(a.exportState()));
  });

  it('enforces placement rules (ore vein requirement, occupancy, bounds, credits)', () => {
    const sim = new SimEngine(20261223);
    // Floor tile cannot accept an EXTRACTOR
    expect(sim.canPlace('EXTRACTOR', 2, 2).valid).toBe(false);
    // Out of bounds rejected
    expect(sim.canPlace('CONVEYOR', -1, 0).valid).toBe(false);
    // Starter refinery tile occupied
    expect(sim.canPlace('CONVEYOR', 14, 15).valid).toBe(false);
    // Valid conveyor placement on open floor tile
    const beforeCredits = sim.credits;
    expect(sim.placeStructure('CONVEYOR', 2, 2, 1)).not.toBeNull();
    expect(sim.credits).toBe(beforeCredits - 15);
    // Removing refunds 50% rounded down
    expect(sim.removeStructure(2, 2)).toBe(true);
    expect(sim.credits).toBe(beforeCredits - 15 + 7);
  });
});
