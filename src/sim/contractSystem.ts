import { FIXED_DT, NOMINAL_FREQ_HZ, type ContractState } from './types';

export interface ContractTierSpec {
  readonly tier: number;
  readonly label: string;
  readonly targetMW: number;
  readonly requiredStableTicks: number;
  readonly rewardCreditsPerSec: number;
  readonly completionBonusCredits: number;
}

/**
 * Escalating Regional Power Contracts (Tier 1 -> Tier 5).
 * Tier 1 demands 12 MW on top of the 28.1 MW starter loop (40.1 / 45.0 MW = 89.1% load),
 * keeping the starter sector stable at 50.00 Hz while motivating early expansion.
 */
export const CONTRACT_TIERS: readonly ContractTierSpec[] = [
  {
    tier: 1,
    label: 'SECTOR FEED I',
    targetMW: 12,
    requiredStableTicks: 900, // 45s at 20 Hz
    rewardCreditsPerSec: 4,
    completionBonusCredits: 350,
  },
  {
    tier: 2,
    label: 'SECTOR FEED II',
    targetMW: 25,
    requiredStableTicks: 1200, // 60s
    rewardCreditsPerSec: 8,
    completionBonusCredits: 700,
  },
  {
    tier: 3,
    label: 'REGIONAL TRUNK I',
    targetMW: 55,
    requiredStableTicks: 1500, // 75s
    rewardCreditsPerSec: 15,
    completionBonusCredits: 1400,
  },
  {
    tier: 4,
    label: 'REGIONAL TRUNK II',
    targetMW: 95,
    requiredStableTicks: 1800, // 90s
    rewardCreditsPerSec: 26,
    completionBonusCredits: 2600,
  },
  {
    tier: 5,
    label: 'GRID CORE APEX',
    targetMW: 150,
    requiredStableTicks: 2400, // 120s repeatable bonus
    rewardCreditsPerSec: 42,
    completionBonusCredits: 4500,
  },
];

export const CONTRACT_MIN_STABLE_HZ = 49.5;

export function getContractSpec(tier: number): ContractTierSpec {
  const clamped = Math.max(1, Math.min(CONTRACT_TIERS.length, Math.floor(tier)));
  return CONTRACT_TIERS[clamped - 1];
}

export function createInitialContractState(): ContractState {
  const spec = getContractSpec(1);
  return {
    tier: spec.tier,
    label: spec.label,
    targetMW: spec.targetMW,
    stableTicks: 0,
    requiredStableTicks: spec.requiredStableTicks,
    delivering: true,
    rewardCreditsPerSec: spec.rewardCreditsPerSec,
    totalBonusEarned: 0,
  };
}

export interface ContractStepResult {
  readonly nextState: ContractState;
  readonly creditsEarned: number;
  readonly promotedToTier: number | null;
}

/**
 * Advances contract stability timer and credit payouts by one fixed 20 Hz tick.
 * Requires sustained >= 49.50 Hz delivery with no blackout.
 */
export function stepContractSystem(
  current: ContractState,
  gridFrequencyHz: number,
  blackout: boolean,
  hasAnySupply: boolean,
): ContractStepResult {
  const spec = getContractSpec(current.tier);
  const delivering = !blackout && hasAnySupply && gridFrequencyHz >= CONTRACT_MIN_STABLE_HZ && gridFrequencyHz <= NOMINAL_FREQ_HZ + 0.01;

  if (!delivering) {
    // Decay stability buffer gently instead of instant full wipe on brief dips
    const nextStable = Math.max(0, current.stableTicks - 2);
    return {
      nextState: {
        ...current,
        label: spec.label,
        targetMW: spec.targetMW,
        requiredStableTicks: spec.requiredStableTicks,
        rewardCreditsPerSec: spec.rewardCreditsPerSec,
        stableTicks: nextStable,
        delivering: false,
      },
      creditsEarned: 0,
      promotedToTier: null,
    };
  }

  let creditsEarned = spec.rewardCreditsPerSec * FIXED_DT;
  const nextStable = current.stableTicks + 1;

  if (nextStable >= spec.requiredStableTicks) {
    creditsEarned += spec.completionBonusCredits;
    const isMax = current.tier >= CONTRACT_TIERS.length;
    const nextTier = isMax ? current.tier : current.tier + 1;
    const nextSpec = getContractSpec(nextTier);
    return {
      nextState: {
        tier: nextSpec.tier,
        label: nextSpec.label,
        targetMW: nextSpec.targetMW,
        stableTicks: 0,
        requiredStableTicks: nextSpec.requiredStableTicks,
        delivering: true,
        rewardCreditsPerSec: nextSpec.rewardCreditsPerSec,
        totalBonusEarned: current.totalBonusEarned + spec.completionBonusCredits,
      },
      creditsEarned,
      promotedToTier: isMax ? null : nextTier,
    };
  }

  return {
    nextState: {
      ...current,
      label: spec.label,
      targetMW: spec.targetMW,
      requiredStableTicks: spec.requiredStableTicks,
      rewardCreditsPerSec: spec.rewardCreditsPerSec,
      stableTicks: nextStable,
      delivering: true,
    },
    creditsEarned,
    promotedToTier: null,
  };
}
