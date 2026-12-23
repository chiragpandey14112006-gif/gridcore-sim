import {
  AMBIENT_TEMP_C,
  DIR_DX,
  DIR_DY,
  GRID_HEIGHT,
  GRID_WIDTH,
  OVERHEAT_RECOVERY_C,
  OVERHEAT_SHUTDOWN_C,
  OVERHEAT_WARN_C,
  STRUCTURE_SPECS,
  inBounds,
  tileIndex,
  type Tile,
} from './types';

/** Explicit 2D finite-difference conduction coefficient (4 * 0.015 = 0.06 << 0.5 stability bound) */
const ALPHA_COND = 0.015;
/** Passive ambient convection loss rate toward AMBIENT_TEMP_C */
const AMBIENT_DISSIP = 0.006;

export interface ThermalStepSummary {
  readonly avgTempC: number;
  readonly peakTempC: number;
  readonly overheatedCount: number;
  readonly shutdownCount: number;
}

/**
 * Steps the 32x32 2D finite-difference heat diffusion field by one 20 Hz tick.
 * - Structures inject heat proportional to their live `workload` (or small idle factor).
 * - Orthogonal neighbors conduct heat smoothly.
 * - Powered COOLER units aggressively extract heat from themselves and 4 orthogonal neighbors.
 * - Hysteresis: warning > 85 C, thermal shutdown > 105 C, recovers < 82 C.
 */
export function stepThermalSystem(
  tiles: Tile[],
  scratchNext: Float64Array,
): ThermalStepSummary {
  const count = tiles.length;

  // Snapshot previous temperatures for smooth frame interpolation & clear cooling accum
  for (let i = 0; i < count; i++) {
    tiles[i].prevTemperatureC = tiles[i].temperatureC;
  }

  // 1. Precompute active cooling removal per tile from powered COOLER structures
  const coolingRemoval = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    const s = t.structure;
    if (!s || s.type !== 'COOLER' || !s.enabled || s.thermalShutdown || s.powerRatio <= 0.01) {
      continue;
    }
    const spec = STRUCTURE_SPECS.COOLER;
    const ventBonus = t.terrain === 'COOLANT_VENT' ? 1.25 : 1.0;
    const removeC = spec.coolPowerCPerTick * s.powerRatio * ventBonus;
    s.workload = s.powerRatio;

    coolingRemoval[i] += removeC;
    for (let d = 0; d < 4; d++) {
      const nx = t.x + DIR_DX[d];
      const ny = t.y + DIR_DY[d];
      if (!inBounds(nx, ny)) continue;
      coolingRemoval[tileIndex(nx, ny)] += removeC;
    }
  }

  // 2. Explicit 2D finite-difference update into scratch buffer
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = tileIndex(x, y);
      const t = tiles[idx];
      const temp = t.temperatureC;

      let laplacian = 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DIR_DX[d];
        const ny = y + DIR_DY[d];
        const nbTemp = inBounds(nx, ny) ? tiles[tileIndex(nx, ny)].temperatureC : AMBIENT_TEMP_C;
        laplacian += nbTemp - temp;
      }

      let heatInject = 0;
      const s = t.structure;
      if (s && s.type !== 'COOLER' && s.enabled && !s.thermalShutdown) {
        const spec = STRUCTURE_SPECS[s.type];
        const loadFactor = Math.max(spec.heatIdleFactor * (s.powerRatio > 0 ? 1 : 0), s.workload);
        heatInject = spec.heatPerTickActive * loadFactor;
      }

      let nextTemp =
        temp +
        ALPHA_COND * laplacian -
        AMBIENT_DISSIP * (temp - AMBIENT_TEMP_C) +
        heatInject -
        coolingRemoval[idx];

      // Clamp physically to ambient floor and safe numerical upper bound
      if (nextTemp < AMBIENT_TEMP_C) nextTemp = AMBIENT_TEMP_C;
      if (nextTemp > 260) nextTemp = 260;
      scratchNext[idx] = nextTemp;
    }
  }

  // 3. Commit temperatures and evaluate warning / shutdown hysteresis
  let sumTemp = 0;
  let peakTemp = AMBIENT_TEMP_C;
  let overheatedCount = 0;
  let shutdownCount = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    const temp = scratchNext[i];
    t.temperatureC = temp;
    t.overheated = temp > OVERHEAT_WARN_C;
    sumTemp += temp;
    if (temp > peakTemp) peakTemp = temp;
    if (t.overheated) overheatedCount++;

    const s = t.structure;
    if (s) {
      s.overheatedWarning = temp > OVERHEAT_WARN_C;
      if (temp > OVERHEAT_SHUTDOWN_C) {
        s.thermalShutdown = true;
      } else if (s.thermalShutdown && temp < OVERHEAT_RECOVERY_C) {
        s.thermalShutdown = false;
      }
      if (s.thermalShutdown) shutdownCount++;
    }
  }

  return {
    avgTempC: sumTemp / count,
    peakTempC: peakTemp,
    overheatedCount,
    shutdownCount,
  };
}
