import type { SimEngine } from './simEngine';
import { GRID_TILE_COUNT, type SerializedSimState } from './types';

export const SAVE_STORAGE_KEY = 'gridcore-sim.save.v1';

/** Pure TypeScript JSON serializer (zero DOM/localStorage imports). */
export function serializeBlueprint(sim: SimEngine): string {
  return JSON.stringify(sim.exportState(), null, 2);
}

/** Validates and parses an untrusted blueprint JSON string into a SerializedSimState. */
export function parseBlueprint(rawJson: string): SerializedSimState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON syntax in blueprint file');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Blueprint root must be a JSON object');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Unsupported blueprint version: ${String(obj.version)}`);
  }
  if (!Array.isArray(obj.tiles) || obj.tiles.length !== GRID_TILE_COUNT) {
    throw new Error(`Expected ${GRID_TILE_COUNT} tiles in blueprint`);
  }
  if (!Array.isArray(obj.items)) {
    throw new Error('Blueprint items field must be an array');
  }
  if (typeof obj.tick !== 'number' || !Number.isFinite(obj.tick) || obj.tick < 0) {
    throw new Error('Blueprint tick must be a non-negative finite number');
  }
  if (typeof obj.credits !== 'number' || !Number.isFinite(obj.credits)) {
    throw new Error('Blueprint credits must be a finite number');
  }
  if (typeof obj.seed !== 'number' || !Number.isFinite(obj.seed)) {
    throw new Error('Blueprint seed must be a finite number');
  }

  return obj as unknown as SerializedSimState;
}

/** Restores a serialized blueprint JSON string into a running SimEngine instance. */
export function loadBlueprintIntoEngine(sim: SimEngine, rawJson: string): SerializedSimState {
  const validated = parseBlueprint(rawJson);
  sim.importState(validated);
  return validated;
}
