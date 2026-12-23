import { describe, expect, it } from 'vitest';
import {
  CONTRACT_TIERS,
  createInitialContractState,
  stepContractSystem,
} from '../contractSystem';
import { loadBlueprintIntoEngine, parseBlueprint, serializeBlueprint } from '../persistence';
import { SimEngine } from '../simEngine';
import { NOMINAL_FREQ_HZ } from '../types';

describe('persistence & contractSystem', () => {
  it('round-trips JSON blueprint export -> import with zero loss of structures, credits, contract, or tick', () => {
    const original = new SimEngine(20261223);
    // Modify the sector cleanly before exporting
    original.placeStructure('CONVEYOR', 4, 4, 2);
    original.placeStructure('COOLER', 5, 4, 0);
    original.stepMany(140);

    const json = serializeBlueprint(original);
    const parsed = parseBlueprint(json);
    expect(parsed.version).toBe(1);
    expect(parsed.tick).toBe(original.tick);
    expect(parsed.credits).toBe(original.credits);

    const restored = new SimEngine(999);
    loadBlueprintIntoEngine(restored, json);

    expect(restored.tick).toBe(original.tick);
    expect(restored.credits).toBe(original.credits);
    expect(restored.telemetry.structureCount).toBe(original.telemetry.structureCount);
    expect(restored.contract).toEqual(original.contract);
    expect(restored.getTile(4, 4)?.structure?.type).toBe('CONVEYOR');
    expect(restored.getTile(4, 4)?.structure?.direction).toBe(2);
    expect(restored.getTile(5, 4)?.structure?.type).toBe('COOLER');
    expect(restored.items.length).toBe(original.items.length);

    // Stepping both further must stay bit-for-bit identical
    original.stepMany(60);
    restored.stepMany(60);
    expect(serializeBlueprint(restored)).toBe(serializeBlueprint(original));
  });

  it('rejects malformed or wrong-version blueprint JSON safely', () => {
    expect(() => parseBlueprint('{not-json')).toThrow();
    expect(() => parseBlueprint('{"version":2,"tiles":[],"items":[]}')).toThrow();
    expect(() => parseBlueprint('{"version":1,"tiles":[],"items":[],"tick":0,"credits":0,"seed":1}')).toThrow();
  });

  it('progresses contract from Tier 1 to Tier 2 cleanly under sustained 50 Hz stability', () => {
    let state = createInitialContractState();
    expect(state.tier).toBe(1);
    expect(state.targetMW).toBe(CONTRACT_TIERS[0].targetMW);

    let earned = 0;
    let promoted: number | null = null;
    for (let t = 0; t < CONTRACT_TIERS[0].requiredStableTicks; t++) {
      const res = stepContractSystem(state, NOMINAL_FREQ_HZ, false, true);
      state = res.nextState;
      earned += res.creditsEarned;
      if (res.promotedToTier !== null) promoted = res.promotedToTier;
    }

    expect(promoted).toBe(2);
    expect(state.tier).toBe(2);
    expect(state.targetMW).toBe(CONTRACT_TIERS[1].targetMW);
    expect(state.stableTicks).toBe(0);
    expect(state.totalBonusEarned).toBe(CONTRACT_TIERS[0].completionBonusCredits);
    expect(earned).toBeGreaterThan(CONTRACT_TIERS[0].completionBonusCredits);
  });

  it('decays stability timer and halts payouts when frequency drops below 49.5 Hz or blacks out', () => {
    let state = createInitialContractState();
    state = { ...state, stableTicks: 20 };

    const dipped = stepContractSystem(state, 49.2, false, true);
    expect(dipped.nextState.delivering).toBe(false);
    expect(dipped.creditsEarned).toBe(0);
    expect(dipped.nextState.stableTicks).toBe(18);

    const blackedOut = stepContractSystem(dipped.nextState, 50.0, true, false);
    expect(blackedOut.nextState.delivering).toBe(false);
    expect(blackedOut.creditsEarned).toBe(0);
    expect(blackedOut.nextState.stableTicks).toBe(16);
  });
});
