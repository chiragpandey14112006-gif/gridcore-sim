import {
  DIR_DX,
  DIR_DY,
  STRUCTURE_SPECS,
  inBounds,
  itemWorldPos,
  oppositeDir,
  tileIndex,
  type ItemPacket,
  type ItemType,
  type Structure,
  type Tile,
} from './types';

export interface LogisticsStepResult {
  readonly nextItemId: number;
  readonly oreProducedDelta: number;
  readonly refinedProducedDelta: number;
  readonly refinedConsumedDelta: number;
  readonly stalledItemCount: number;
}

/**
 * Deterministic logistics step covering:
 * - Reactor fuel consumption (sets active workload)
 * - Extractor mining (only on ORE_VEIN, pauses when outputBuffer is full)
 * - Refinery processing (ORE -> REFINED, pauses when input empty or output full)
 * - Belt-to-belt & belt-to-building handoff with strict backpressure (no lost items)
 */
export function stepLogisticsSystem(
  tiles: Tile[],
  items: ItemPacket[],
  nextItemIdStart: number,
): LogisticsStepResult {
  let nextItemId = nextItemIdStart;
  let oreProducedDelta = 0;
  let refinedProducedDelta = 0;
  let refinedConsumedDelta = 0;

  // Build quick occupancy map: at most 1 item packet per conveyor tile for crisp deterministic queues
  const tileOccupant = new Map<number, ItemPacket>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const s = tiles[tileIndex(it.tileX, it.tileY)].structure;
    const exitDir = s ? s.direction : oppositeDir(it.entryDir);
    const pos = itemWorldPos(it, exitDir);
    it.prevX = pos.x;
    it.prevY = pos.y;
    tileOccupant.set(tileIndex(it.tileX, it.tileY), it);
  }

  // Helper: attempt to push one item from a structure's outputBuffer to its facing tile
  const tryEject = (s: Structure): boolean => {
    if (s.outputBuffer.length === 0) return false;
    const tx = s.x + DIR_DX[s.direction];
    const ty = s.y + DIR_DY[s.direction];
    if (!inBounds(tx, ty)) return false;
    const targetTile = tiles[tileIndex(tx, ty)];
    const target = targetTile.structure;
    if (!target) return false;

    const itemType = s.outputBuffer[0];

    if (target.type === 'CONVEYOR') {
      if (tileOccupant.has(targetTile.index)) return false;
      s.outputBuffer.shift();
      const entryDir = oppositeDir(s.direction);
      const packet: ItemPacket = {
        id: nextItemId++,
        type: itemType,
        tileX: tx,
        tileY: ty,
        entryDir,
        progress: 0,
        prevX: s.x,
        prevY: s.y,
        stalled: false,
      };
      items.push(packet);
      tileOccupant.set(targetTile.index, packet);
      return true;
    }

    if (target.type === 'REFINERY' && itemType === 'ORE') {
      if (target.inputBuffer.length >= STRUCTURE_SPECS.REFINERY.inputBufferCap) return false;
      s.outputBuffer.shift();
      target.inputBuffer.push(itemType);
      return true;
    }

    if (target.type === 'REACTOR' && itemType === 'REFINED') {
      if (target.inputBuffer.length >= STRUCTURE_SPECS.REACTOR.inputBufferCap) return false;
      s.outputBuffer.shift();
      target.inputBuffer.push(itemType);
      return true;
    }

    return false;
  };

  // 1. Step production & fuel consumption across all non-conveyor structures
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const s = t.structure;
    if (!s || s.type === 'CONVEYOR' || s.type === 'COOLER' || s.type === 'SUBSTATION') continue;

    if (!s.enabled || s.thermalShutdown) {
      s.workload = 0;
      s.stalled = s.thermalShutdown;
      continue;
    }

    const spec = STRUCTURE_SPECS[s.type];

    if (s.type === 'REACTOR') {
      // Load next REFINED fuel rod if reactor burner is empty
      if (s.fuelTicksRemaining <= 0 && s.inputBuffer.length > 0) {
        const rodIdx = s.inputBuffer.indexOf('REFINED');
        if (rodIdx !== -1) {
          s.inputBuffer.splice(rodIdx, 1);
          s.fuelTicksRemaining = spec.fuelBurnTicks;
          s.totalConsumed++;
          refinedConsumedDelta++;
        }
      }

      if (s.fuelTicksRemaining > 0) {
        s.fuelTicksRemaining--;
        s.workload = 1.0;
        s.stalled = false;
      } else {
        s.workload = 0;
        s.stalled = true;
      }
      continue;
    }

    if (s.powerRatio <= 0.01) {
      s.workload = 0;
      s.stalled = true;
      continue;
    }

    if (s.type === 'EXTRACTOR') {
      // Always try pushing queued ore downstream first
      tryEject(s);
      if (t.terrain !== 'ORE_VEIN') {
        s.workload = 0;
        s.stalled = true;
        continue;
      }
      if (s.outputBuffer.length >= spec.outputBufferCap) {
        s.workload = 0;
        s.stalled = true;
        continue;
      }
      s.stalled = false;
      s.workload = s.powerRatio;
      s.progressTicks += s.powerRatio;
      if (s.progressTicks >= spec.mineIntervalTicks) {
        s.progressTicks -= spec.mineIntervalTicks;
        s.outputBuffer.push('ORE');
        s.totalProduced++;
        oreProducedDelta++;
        tryEject(s);
      }
      continue;
    }

    if (s.type === 'REFINERY') {
      tryEject(s);
      if (s.outputBuffer.length >= spec.outputBufferCap) {
        s.workload = 0;
        s.stalled = true;
        continue;
      }
      const oreIdx = s.inputBuffer.indexOf('ORE');
      if (oreIdx === -1 && s.progressTicks === 0) {
        s.workload = 0;
        s.stalled = true;
        continue;
      }
      // Consume 1 ORE atomically when starting a refining cycle
      if (s.progressTicks === 0 && oreIdx !== -1) {
        s.inputBuffer.splice(oreIdx, 1);
        s.totalConsumed++;
      }
      s.stalled = false;
      s.workload = s.powerRatio;
      s.progressTicks += s.powerRatio;
      if (s.progressTicks >= spec.processTicks) {
        s.progressTicks -= spec.processTicks;
        s.outputBuffer.push('REFINED');
        s.totalProduced++;
        refinedProducedDelta++;
        tryEject(s);
      }
    }
  }

  // 2. Advance active items on conveyors (sorted descending by progress so front-most items clear space first!)
  items.sort((a, b) => (b.progress !== a.progress ? b.progress - a.progress : a.id - b.id));

  const consumedIds = new Set<number>();
  let stalledItemCount = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const curIdx = tileIndex(it.tileX, it.tileY);
    const s = tiles[curIdx].structure;

    if (!s || s.type !== 'CONVEYOR') {
      it.stalled = true;
      stalledItemCount++;
      continue;
    }

    if (!s.enabled || s.thermalShutdown || s.powerRatio <= 0.01) {
      it.stalled = true;
      s.workload = 0;
      s.stalled = true;
      stalledItemCount++;
      continue;
    }

    const stepDelta = STRUCTURE_SPECS.CONVEYOR.beltSpeedPerTick * s.powerRatio;
    const nextProgress = it.progress + stepDelta;

    // Normalize float precision around 1.0 boundary so exact 20 ticks transitions cleanly
    if (nextProgress < 1.0 - 1e-9) {
      it.progress = nextProgress;
      it.stalled = false;
      s.workload = s.powerRatio;
      s.stalled = false;
      continue;
    }

    // Attempt deterministic handoff to downstream tile in belt's facing direction
    const tx = it.tileX + DIR_DX[s.direction];
    const ty = it.tileY + DIR_DY[s.direction];
    let handedOff = false;

    if (inBounds(tx, ty)) {
      const nextIdx = tileIndex(tx, ty);
      const nextStruct = tiles[nextIdx].structure;
      if (nextStruct) {
        if (nextStruct.type === 'CONVEYOR' && !tileOccupant.has(nextIdx)) {
          // Move cleanly to downstream conveyor tile at exact progress = 0 (carrying zero extra overflow skip)
          tileOccupant.delete(curIdx);
          it.tileX = tx;
          it.tileY = ty;
          it.entryDir = oppositeDir(s.direction);
          it.progress = 0;
          it.stalled = false;
          tileOccupant.set(nextIdx, it);
          s.workload = s.powerRatio;
          s.stalled = false;
          handedOff = true;
        } else if (
          nextStruct.type === 'REFINERY' &&
          it.type === 'ORE' &&
          nextStruct.inputBuffer.length < STRUCTURE_SPECS.REFINERY.inputBufferCap
        ) {
          tileOccupant.delete(curIdx);
          nextStruct.inputBuffer.push(it.type);
          consumedIds.add(it.id);
          s.workload = s.powerRatio;
          s.stalled = false;
          handedOff = true;
        } else if (
          nextStruct.type === 'REACTOR' &&
          it.type === 'REFINED' &&
          nextStruct.inputBuffer.length < STRUCTURE_SPECS.REACTOR.inputBufferCap
        ) {
          tileOccupant.delete(curIdx);
          nextStruct.inputBuffer.push(it.type);
          consumedIds.add(it.id);
          s.workload = s.powerRatio;
          s.stalled = false;
          handedOff = true;
        }
      }
    }

    if (!handedOff) {
      // Physical backpressure: item stalls cleanly at edge of current belt tile!
      it.progress = 1.0;
      it.stalled = true;
      s.workload = 0;
      s.stalled = true;
      stalledItemCount++;
    }
  }

  if (consumedIds.size > 0) {
    let write = 0;
    for (let i = 0; i < items.length; i++) {
      if (!consumedIds.has(items[i].id)) {
        items[write++] = items[i];
      }
    }
    items.length = write;
  }

  return {
    nextItemId,
    oreProducedDelta,
    refinedProducedDelta,
    refinedConsumedDelta,
    stalledItemCount,
  };
}

export function canAcceptItem(type: ItemType, targetType: Structure['type']): boolean {
  if (targetType === 'CONVEYOR') return true;
  if (targetType === 'REFINERY') return type === 'ORE';
  if (targetType === 'REACTOR') return type === 'REFINED';
  return false;
}
