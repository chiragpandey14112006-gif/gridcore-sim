import {
  BLACKOUT_FREQ_HZ,
  BLACKOUT_SUSTAIN_TICKS,
  BROWNOUT_FREQ_HZ,
  DIR_DX,
  DIR_DY,
  MIN_FREQ_HZ,
  NOMINAL_FREQ_HZ,
  STRUCTURE_SPECS,
  SUBSTATION_RADIUS,
  chebyshevDistance,
  inBounds,
  tileIndex,
  type NetworkComponentSummary,
  type PowerNetworkState,
  type Structure,
  type Tile,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

class UnionFind {
  private parent: Int32Array;
  private rank: Uint8Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    this.rank = new Uint8Array(size);
    for (let i = 0; i < size; i++) this.parent[i] = i;
  }

  find(a: number): number {
    let root = a;
    while (this.parent[root] !== root) root = this.parent[root];
    let cur = a;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (this.rank[ra] < this.rank[rb]) this.parent[ra] = rb;
    else if (this.rank[ra] > this.rank[rb]) this.parent[rb] = ra;
    else {
      this.parent[rb] = ra;
      this.rank[ra]++;
    }
  }
}

export interface PowerSolveOptions {
  /** Previous sustained ticks below 48.00 Hz */
  prevBelow48Ticks: number;
  /** Whether a cascade blackout breaker trip is currently latched */
  prevBlackoutLatched: boolean;
  /** Optional regional off-map contract demand (MW) attached to primary energized bus */
  regionalDemandMW?: number;
  /** Manual reset requested this tick */
  resetBreaker?: boolean;
}

export interface PowerSolveResult {
  state: PowerNetworkState;
  nextBelow48Ticks: number;
  nextBlackoutLatched: boolean;
}

/**
 * Pure graph-based power network solver using Union-Find across
 * Substations (5-tile Chebyshev radius) and directly adjacent structures.
 * Updates each Structure's `powerRatio` and `connectedNetworkId`.
 */
export function solvePowerNetwork(
  tiles: readonly Tile[],
  options: PowerSolveOptions,
): PowerSolveResult {
  const structures: Structure[] = [];
  const substations: Structure[] = [];
  const structureSlot = new Map<number, number>();

  for (let i = 0; i < tiles.length; i++) {
    const s = tiles[i].structure;
    if (!s) continue;
    structureSlot.set(s.id, structures.length);
    structures.push(s);
    if (s.type === 'SUBSTATION' && s.enabled && !s.thermalShutdown) {
      substations.push(s);
    }
  }

  const count = structures.length;
  const uf = new UnionFind(count);
  const links: Array<{ fromX: number; fromY: number; toX: number; toY: number }> = [];

  // 1. Connect substations within Chebyshev radius 5 to each other (regional grid backbone)
  for (let i = 0; i < substations.length; i++) {
    const a = substations[i];
    const slotA = structureSlot.get(a.id)!;
    for (let j = i + 1; j < substations.length; j++) {
      const b = substations[j];
      if (chebyshevDistance(a.x, a.y, b.x, b.y) <= SUBSTATION_RADIUS) {
        uf.union(slotA, structureSlot.get(b.id)!);
        links.push({ fromX: a.x, fromY: a.y, toX: b.x, toY: b.y });
      }
    }
  }

  // 2. Connect every structure within Chebyshev radius 5 of any active substation
  for (let i = 0; i < count; i++) {
    const s = structures[i];
    if (s.type === 'SUBSTATION') continue;
    let bestSub: Structure | null = null;
    let bestDist = Infinity;
    for (let j = 0; j < substations.length; j++) {
      const sub = substations[j];
      const d = chebyshevDistance(s.x, s.y, sub.x, sub.y);
      if (d <= SUBSTATION_RADIUS) {
        uf.union(i, structureSlot.get(sub.id)!);
        if (d < bestDist) {
          bestDist = d;
          bestSub = sub;
        }
      }
    }
    if (bestSub && s.type !== 'CONVEYOR') {
      links.push({ fromX: bestSub.x, fromY: bestSub.y, toX: s.x, toY: s.y });
    }
  }

  // 3. Also connect orthogonally adjacent structures directly to a REACTOR so a standalone generator-to-unit pair works
  for (let i = 0; i < count; i++) {
    const s = structures[i];
    if (!s.enabled || s.type !== 'REACTOR') continue;
    for (let d = 0; d < 4; d++) {
      const nx = s.x + DIR_DX[d];
      const ny = s.y + DIR_DY[d];
      if (!inBounds(nx, ny)) continue;
      const nb = tiles[tileIndex(nx, ny)].structure;
      if (!nb || !nb.enabled || nb.type === 'SUBSTATION') continue;
      uf.union(i, structureSlot.get(nb.id)!);
    }
  }

  // 4. Bucket structures into connected bus components
  const groups = new Map<number, Structure[]>();
  for (let i = 0; i < count; i++) {
    const root = uf.find(i);
    let list = groups.get(root);
    if (!list) {
      list = [];
      groups.set(root, list);
    }
    list.push(structures[i]);
  }

  let totalSupplyMW = 0;
  let totalDemandMW = 0;
  let primarySupply = 0;
  let primaryDemand = 0;
  let primaryFreq = NOMINAL_FREQ_HZ;
  let primaryRatio = 1.0;
  let anyBrownout = false;
  let anyBlackout = false;
  let foundPoweredComponent = false;

  const blackoutLatchedIn = options.resetBreaker ? false : options.prevBlackoutLatched;
  let maxComponentBelow48 = 0;
  let nextBlackoutLatched = blackoutLatchedIn;

  const components: NetworkComponentSummary[] = [];
  let networkSeq = 0;

  const regionalDemandMW = Math.max(0, options.regionalDemandMW ?? 0);

  // Identify primary energized bus (highest supply + demand) to carry regional export contract MW
  const groupArray = Array.from(groups.values());
  let primaryGroupIdx = -1;
  let bestSupply = -1;
  for (let g = 0; g < groupArray.length; g++) {
    let sup = 0;
    for (const s of groupArray[g]) {
      if (!s.enabled || s.thermalShutdown || s.type !== 'REACTOR') continue;
      if (s.fuelTicksRemaining > 0 || s.inputBuffer.includes('REFINED')) {
        sup += STRUCTURE_SPECS.REACTOR.powerSupplyMW;
      }
    }
    if (sup > bestSupply) {
      bestSupply = sup;
      primaryGroupIdx = g;
    }
  }

  for (let g = 0; g < groupArray.length; g++) {
    const members = groupArray[g];
    const networkId = networkSeq++;
    let supplyMW = 0;
    let demandMW = 0;

    for (const s of members) {
      s.connectedNetworkId = networkId;
      if (!s.enabled || s.thermalShutdown) continue;
      const spec = STRUCTURE_SPECS[s.type];
      if (s.type === 'REACTOR') {
        if (s.fuelTicksRemaining > 0 || s.inputBuffer.includes('REFINED')) {
          supplyMW += spec.powerSupplyMW;
        }
      } else {
        demandMW += spec.powerDrawMW;
      }
    }

    if (regionalDemandMW > 0 && g === primaryGroupIdx && supplyMW > 0) {
      demandMW += regionalDemandMW;
    }

    let frequencyHz = NOMINAL_FREQ_HZ;
    let powerRatio = 1.0;
    let brownout = false;
    let blackout = false;
    let below48Ticks = 0;
    const loadRatio = supplyMW > 0 ? demandMW / supplyMW : demandMW > 0 ? 2.0 : 0;

    if (demandMW === 0 && supplyMW === 0) {
      frequencyHz = NOMINAL_FREQ_HZ;
      powerRatio = 0;
    } else if (supplyMW <= 0 && demandMW > 0) {
      // Unpowered island (no energized reactor connected)
      frequencyHz = MIN_FREQ_HZ;
      powerRatio = 0;
      brownout = true;
      blackout = true;
    } else if (blackoutLatchedIn && demandMW > supplyMW) {
      // Breaker remains tripped while overload persists
      frequencyHz = MIN_FREQ_HZ;
      powerRatio = 0;
      brownout = true;
      blackout = true;
      below48Ticks = BLACKOUT_SUSTAIN_TICKS;
    } else if (demandMW <= supplyMW) {
      // Balanced or surplus generation -> rock-steady 50.00 Hz
      frequencyHz = NOMINAL_FREQ_HZ;
      powerRatio = 1.0;
      below48Ticks = 0;
    } else {
      // Overload droop curve: 50.00 Hz -> 47.50 Hz (5.0 Hz per 100% overload)
      const overloadFraction = (demandMW - supplyMW) / supplyMW;
      frequencyHz = clamp(NOMINAL_FREQ_HZ - overloadFraction * 5.0, MIN_FREQ_HZ, NOMINAL_FREQ_HZ);
      // Round to 2 decimal precision to avoid floating jitter in displays and equality checks
      frequencyHz = Math.round(frequencyHz * 100) / 100;

      const rawRatio = supplyMW / demandMW;
      if (frequencyHz < BROWNOUT_FREQ_HZ) {
        brownout = true;
        // Brownout efficiency scaling drops smoothly from 1.0 at 49.0 Hz to 0.15 at 47.5 Hz
        const brownoutScale = clamp((frequencyHz - MIN_FREQ_HZ) / (BROWNOUT_FREQ_HZ - MIN_FREQ_HZ), 0.15, 0.99);
        powerRatio = Math.min(rawRatio, brownoutScale);
      } else {
        powerRatio = rawRatio;
      }

      if (frequencyHz < BLACKOUT_FREQ_HZ) {
        below48Ticks = options.prevBelow48Ticks + 1;
        if (below48Ticks >= BLACKOUT_SUSTAIN_TICKS) {
          blackout = true;
          nextBlackoutLatched = true;
          powerRatio = 0;
          frequencyHz = MIN_FREQ_HZ;
        }
      }
    }

    // Auto-clear blackout latch once load drops back within capacity
    if (blackoutLatchedIn && supplyMW >= demandMW && supplyMW > 0) {
      nextBlackoutLatched = false;
    }

    for (const s of members) {
      if (!s.enabled || s.thermalShutdown) {
        s.powerRatio = 0;
      } else if (s.type === 'REACTOR') {
        const fueled = s.fuelTicksRemaining > 0 || s.inputBuffer.includes('REFINED');
        s.powerRatio = fueled && !blackout ? 1.0 : 0;
      } else {
        s.powerRatio = powerRatio;
      }
    }

    totalSupplyMW += supplyMW;
    totalDemandMW += demandMW;
    if (brownout) anyBrownout = true;
    if (blackout) anyBlackout = true;
    if (below48Ticks > maxComponentBelow48) maxComponentBelow48 = below48Ticks;

    // Primary grid telemetry reflects the largest active demand+supply bus
    const weight = supplyMW + demandMW;
    if (weight >= primarySupply + primaryDemand) {
      primarySupply = supplyMW;
      primaryDemand = demandMW;
      primaryFreq = frequencyHz;
      primaryRatio = powerRatio;
      foundPoweredComponent = true;
    }

    components.push({
      networkId,
      supplyMW: Math.round(supplyMW * 100) / 100,
      demandMW: Math.round(demandMW * 100) / 100,
      loadRatio: Math.round(loadRatio * 1000) / 1000,
      powerRatio: Math.round(powerRatio * 1000) / 1000,
      frequencyHz,
      brownout,
      blackout,
      below48Ticks,
      nodeIds: members.map((m) => m.id),
    });
  }

  return {
    state: {
      totalSupplyMW: Math.round(totalSupplyMW * 100) / 100,
      totalDemandMW: Math.round(totalDemandMW * 100) / 100,
      gridFrequencyHz: foundPoweredComponent ? primaryFreq : NOMINAL_FREQ_HZ,
      globalPowerRatio: foundPoweredComponent ? primaryRatio : 1.0,
      brownout: anyBrownout,
      blackout: anyBlackout,
      below48Ticks: maxComponentBelow48,
      components,
      links,
    },
    nextBelow48Ticks: maxComponentBelow48,
    nextBlackoutLatched,
  };
}
