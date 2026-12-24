import * as THREE from 'three';
import type { SimEngine } from '../sim/simEngine';
import {
  AMBIENT_TEMP_C,
  GRID_HEIGHT,
  GRID_TILE_COUNT,
  GRID_WIDTH,
  SUBSTATION_RADIUS,
  type Tile,
} from '../sim/types';
import { PALETTE, directionToYaw, type StructureVisual } from './StructureFactory';

export type LensMode = 'STD' | 'PWR' | 'TEMP' | 'FLOW';

function tileToWorldX(x: number): number {
  return x - (GRID_WIDTH - 1) / 2;
}

function tileToWorldZ(y: number): number {
  return y - (GRID_HEIGHT - 1) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const TEMP_COLD = new THREE.Color(0x1e293b);
const TEMP_WARM = new THREE.Color(0xf59e0b);
const TEMP_HOT = new THREE.Color(0xef4444);

/** Smooth industrial thermal ramp: 22 C cool slate -> 60 C amber -> 95+ C crimson (zero allocations). */
export function temperatureColorHex(tempC: number, target: THREE.Color): void {
  const t = clamp((tempC - AMBIENT_TEMP_C) / (95 - AMBIENT_TEMP_C), 0, 1);
  if (t < 0.52) {
    target.copy(TEMP_COLD).lerp(TEMP_WARM, t / 0.52);
  } else {
    target.copy(TEMP_WARM).lerp(TEMP_HOT, (t - 0.52) / 0.48);
  }
}

interface HeatParticle {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  age: number;
  life: number;
}

/**
 * Owns all 4 Data-Lens overlays (`STD`, `PWR`, `TEMP`, `FLOW`) plus
 * always-on diegetic cues (overheat red beacon pins & rising heat-shimmer particles).
 */
export class DataLensController {
  readonly group = new THREE.Group();

  private mode: LensMode = 'STD';
  private greyMat: THREE.MeshStandardMaterial;
  private heatMat: THREE.MeshBasicMaterial;
  private heatMesh: THREE.InstancedMesh;
  private flowArrowMesh: THREE.InstancedMesh;
  private powerZonesGroup = new THREE.Group();
  private beaconsGroup = new THREE.Group();
  private shimmerGroup = new THREE.Group();

  private perStructTintMats = new Map<number, THREE.MeshStandardMaterial>();
  private beaconMeshes = new Map<number, THREE.Group>();
  private shimmerParticles: HeatParticle[] = [];
  private shimmerGeo = new THREE.OctahedronGeometry(0.065, 0);
  private shimmerMat = new THREE.MeshBasicMaterial({ color: PALETTE.faultRed, transparent: true, opacity: 0.72, depthWrite: false });
  private beaconGeo = new THREE.OctahedronGeometry(0.14, 0);
  private beaconStemGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.45, 5);
  private beaconMat = new THREE.MeshBasicMaterial({ color: PALETTE.faultRed, transparent: true, opacity: 0.92 });

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private lastZoneKey = '';
  private animTime = 0;

  constructor() {
    this.greyMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.85, metalness: 0.12 });

    // Per-tile 32x32 thermal ground heatmap (InstancedMesh, crisp flat matte tiles)
    const heatGeo = new THREE.PlaneGeometry(0.95, 0.95);
    heatGeo.rotateX(-Math.PI / 2);
    this.heatMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.heatMesh = new THREE.InstancedMesh(heatGeo, this.heatMat, GRID_TILE_COUNT);
    this.heatMesh.position.y = 0.012;
    this.heatMesh.visible = false;
    this.group.add(this.heatMesh);

    // Directional FLOW arrows floating just above active/stalled belts
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.24);
    shape.lineTo(0.24, -0.14);
    shape.lineTo(0.12, -0.14);
    shape.lineTo(0.12, -0.26);
    shape.lineTo(-0.12, -0.26);
    shape.lineTo(-0.12, -0.14);
    shape.lineTo(-0.24, -0.14);
    shape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(shape);
    arrowGeo.rotateX(-Math.PI / 2);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.flowArrowMesh = new THREE.InstancedMesh(arrowGeo, arrowMat, GRID_TILE_COUNT);
    this.flowArrowMesh.position.y = 0.28;
    this.flowArrowMesh.count = 0;
    this.flowArrowMesh.visible = false;
    this.group.add(this.flowArrowMesh);

    this.powerZonesGroup.visible = false;
    this.group.add(this.powerZonesGroup);
    this.group.add(this.beaconsGroup);
    this.group.add(this.shimmerGroup);
  }

  getMode(): LensMode {
    return this.mode;
  }

  setMode(
    mode: LensMode,
    sim: SimEngine,
    structureVisuals: Map<number, StructureVisual>,
    envMaterials: {
      deckMat: THREE.MeshStandardMaterial;
      outerMat: THREE.MeshStandardMaterial;
      gridMat: THREE.LineBasicMaterial;
      mesaMat: THREE.MeshStandardMaterial;
      restoreEnv: () => void;
    },
  ): void {
    this.mode = mode;
    this.heatMesh.visible = mode === 'TEMP';
    this.flowArrowMesh.visible = mode === 'FLOW';
    this.powerZonesGroup.visible = mode === 'PWR';

    // Desaturate base colorful PBR terrain & structures instantly when any non-STD lens is active
    if (mode === 'STD') {
      envMaterials.restoreEnv();
      this.restoreStructureMaterials(structureVisuals);
    } else {
      envMaterials.deckMat.color.setHex(0x4c525a);
      envMaterials.outerMat.color.setHex(0x1f2329);
      envMaterials.gridMat.color.setHex(0x323842);
      envMaterials.mesaMat.color.setHex(0x2d323a);
    }

    this.update(sim, structureVisuals, 0);
  }

  private getTintMat(id: number): THREE.MeshStandardMaterial {
    let m = this.perStructTintMats.get(id);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: 0x555e6a, roughness: 0.65, metalness: 0.2 });
      this.perStructTintMats.set(id, m);
    }
    return m;
  }

  private restoreStructureMaterials(structureVisuals: Map<number, StructureVisual>): void {
    for (const vis of structureVisuals.values()) {
      for (let i = 0; i < vis.tintMeshes.length; i++) {
        vis.tintMeshes[i].material = vis.originalMats[i];
      }
    }
  }

  private applyUniformMat(vis: StructureVisual, mat: THREE.Material): void {
    for (let i = 0; i < vis.tintMeshes.length; i++) {
      vis.tintMeshes[i].material = mat;
    }
  }

  private syncPowerZones(sim: SimEngine): void {
    const subs = sim.tiles
      .map((t) => t.structure)
      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.type === 'SUBSTATION'));
    const key = `${sim.gridVersion}:${subs.map((s) => `${s.id}:${s.enabled && !s.thermalShutdown ? 1 : 0}:${s.powerRatio > 0 ? 1 : 0}`).join(',')}`;
    if (key === this.lastZoneKey) return;
    this.lastZoneKey = key;

    while (this.powerZonesGroup.children.length > 0) {
      const c = this.powerZonesGroup.children.pop()!;
      if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) {
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
    }

    const span = SUBSTATION_RADIUS * 2 + 1;
    for (const sub of subs) {
      const active = sub.enabled && !sub.thermalShutdown;
      const col = !active ? 0x525f70 : sub.powerRatio >= 0.99 ? PALETTE.cyan : sub.powerRatio > 0 ? PALETTE.amber : PALETTE.faultRed;

      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(span, span),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: active ? 0.12 : 0.05, depthWrite: false }),
      );
      fill.rotation.x = -Math.PI / 2;
      fill.position.set(tileToWorldX(sub.x), 0.014, tileToWorldZ(sub.y));
      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(span, 0.02, span)),
        new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.8 }),
      );
      border.position.set(tileToWorldX(sub.x), 0.02, tileToWorldZ(sub.y));
      this.powerZonesGroup.add(fill, border);
    }
  }

  private syncDiegeticOverheatVfx(sim: SimEngine, frameDt: number): void {
    const hotTiles: Tile[] = [];
    for (let i = 0; i < sim.tiles.length; i++) {
      const t = sim.tiles[i];
      if (t.structure && (t.overheated || t.structure.thermalShutdown)) {
        hotTiles.push(t);
      }
    }

    const liveIds = new Set<number>();
    const pulse = 0.65 + 0.35 * Math.sin(this.animTime * 6.5);
    this.beaconMat.opacity = pulse;

    for (const t of hotTiles) {
      const s = t.structure!;
      liveIds.add(s.id);
      let pin = this.beaconMeshes.get(s.id);
      if (!pin) {
        pin = new THREE.Group();
        const stem = new THREE.Mesh(this.beaconStemGeo, this.beaconMat);
        stem.position.y = -0.22;
        const gem = new THREE.Mesh(this.beaconGeo, this.beaconMat);
        pin.add(stem, gem);
        this.beaconsGroup.add(pin);
        this.beaconMeshes.set(s.id, pin);

        // Seed 3 crisp rising heat-shimmer particles per overheated tile
        for (let p = 0; p < 3; p++) {
          const m = new THREE.Mesh(this.shimmerGeo, this.shimmerMat);
          this.shimmerGroup.add(m);
          this.shimmerParticles.push({
            mesh: m,
            baseX: tileToWorldX(t.x) + (p - 1) * 0.22,
            baseZ: tileToWorldZ(t.y) + ((p % 2) - 0.5) * 0.22,
            age: (p / 3) * 1.6,
            life: 1.6,
          });
        }
      }
      const pinY = s.type === 'REACTOR' ? 1.95 : s.type === 'REFINERY' ? 1.8 : 1.45;
      pin.position.set(tileToWorldX(t.x), pinY + Math.sin(this.animTime * 5 + s.id) * 0.06, tileToWorldZ(t.y));
      pin.rotation.y += frameDt * 2.4;
      pin.visible = true;
    }

    for (const [id, pin] of this.beaconMeshes) {
      if (!liveIds.has(id)) {
        this.beaconsGroup.remove(pin);
        this.beaconMeshes.delete(id);
      }
    }

    // Remove shimmer particles if no tiles are overheating
    if (hotTiles.length === 0 && this.shimmerParticles.length > 0) {
      for (const p of this.shimmerParticles) this.shimmerGroup.remove(p.mesh);
      this.shimmerParticles.length = 0;
    } else {
      for (const p of this.shimmerParticles) {
        p.age += frameDt;
        if (p.age >= p.life) p.age -= p.life;
        const u = p.age / p.life;
        p.mesh.position.set(p.baseX, 0.8 + u * 1.45, p.baseZ);
        p.mesh.rotation.y = this.animTime * 2.2;
        p.mesh.scale.setScalar(1.0 - u * 0.65);
      }
    }
  }

  update(
    sim: SimEngine,
    structureVisuals: Map<number, StructureVisual>,
    frameDt: number,
  ): void {
    this.animTime += frameDt;

    // Diegetic overheat pins & shimmer particles run in ALL lens modes (strongest readability in STD & TEMP)
    this.syncDiegeticOverheatVfx(sim, frameDt);

    // Prune tint materials for demolished structures to prevent GPU memory leaks over long sessions
    if (this.perStructTintMats.size > structureVisuals.size) {
      for (const [id, mat] of this.perStructTintMats) {
        if (!structureVisuals.has(id)) {
          mat.dispose();
          this.perStructTintMats.delete(id);
        }
      }
    }

    if (this.mode === 'STD') return;

    if (this.mode === 'PWR') {
      this.syncPowerZones(sim);
      for (const t of sim.tiles) {
        const s = t.structure;
        if (!s) continue;
        const vis = structureVisuals.get(s.id);
        if (!vis) continue;

        if (s.type === 'CONVEYOR') {
          this.applyUniformMat(vis, this.greyMat);
          continue;
        }
        const m = this.getTintMat(s.id);
        if (!s.enabled || s.thermalShutdown) {
          m.color.setHex(0x475569);
        } else if (s.type === 'REACTOR') {
          m.color.setHex(
            sim.powerState.blackout
              ? PALETTE.faultRed
              : s.fuelTicksRemaining > 0
                ? PALETTE.validGreen
                : PALETTE.amber,
          );
        } else if (s.powerRatio >= 0.99) {
          m.color.setHex(PALETTE.validGreen);
        } else if (s.powerRatio > 0.01) {
          m.color.setHex(PALETTE.amber);
        } else {
          m.color.setHex(PALETTE.faultRed);
        }
        this.applyUniformMat(vis, m);
      }
      return;
    }

    if (this.mode === 'TEMP') {
      // Exact 2D finite-difference temperature matrix -> crisp per-tile InstancedMesh heatmap!
      for (let i = 0; i < sim.tiles.length; i++) {
        const t = sim.tiles[i];
        this.dummy.position.set(tileToWorldX(t.x), 0, tileToWorldZ(t.y));
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.heatMesh.setMatrixAt(i, this.dummy.matrix);

        temperatureColorHex(t.temperatureC, this.tmpColor);
        this.heatMesh.setColorAt(i, this.tmpColor);

        if (t.structure) {
          const vis = structureVisuals.get(t.structure.id);
          if (vis) {
            const m = this.getTintMat(t.structure.id);
            m.color.copy(this.tmpColor);
            this.applyUniformMat(vis, m);
          }
        }
      }
      this.heatMesh.instanceMatrix.needsUpdate = true;
      if (this.heatMesh.instanceColor) this.heatMesh.instanceColor.needsUpdate = true;
      return;
    }

    if (this.mode === 'FLOW') {
      const pulseOffset = ((this.animTime * 0.9) % 1 - 0.5) * 0.28;
      let arrowIdx = 0;

      for (const t of sim.tiles) {
        const s = t.structure;
        if (!s) continue;
        const vis = structureVisuals.get(s.id);
        if (!vis) continue;

        const m = this.getTintMat(s.id);
        if (s.type === 'CONVEYOR') {
          if (!s.enabled || s.powerRatio <= 0.01) {
            m.color.setHex(0x475569);
          } else if (s.stalled) {
            m.color.setHex(PALETTE.faultRed);
          } else {
            m.color.setHex(PALETTE.cyan);
          }
          this.applyUniformMat(vis, m);

          const dx = s.direction === 1 ? 1 : s.direction === 3 ? -1 : 0;
          const dz = s.direction === 2 ? 1 : s.direction === 0 ? -1 : 0;
          const shift = s.stalled ? 0 : pulseOffset;
          this.dummy.position.set(tileToWorldX(t.x) + dx * shift, 0, tileToWorldZ(t.y) + dz * shift);
          this.dummy.rotation.set(0, directionToYaw(s.direction), 0);
          this.dummy.scale.setScalar(s.stalled ? 1.15 : 0.95);
          this.dummy.updateMatrix();
          this.flowArrowMesh.setMatrixAt(arrowIdx, this.dummy.matrix);
          this.tmpColor.setHex(s.stalled ? PALETTE.faultRed : PALETTE.cyan);
          this.flowArrowMesh.setColorAt(arrowIdx, this.tmpColor);
          arrowIdx++;
        } else if (s.type === 'EXTRACTOR' || s.type === 'REFINERY') {
          m.color.setHex(s.stalled ? PALETTE.amber : 0x2b6f8f);
          this.applyUniformMat(vis, m);
        } else {
          this.applyUniformMat(vis, this.greyMat);
        }
      }

      this.flowArrowMesh.count = arrowIdx;
      this.flowArrowMesh.instanceMatrix.needsUpdate = true;
      if (this.flowArrowMesh.instanceColor) this.flowArrowMesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.greyMat.dispose();
    this.heatMesh.geometry.dispose();
    this.heatMat.dispose();
    this.flowArrowMesh.geometry.dispose();
    (this.flowArrowMesh.material as THREE.Material).dispose();
    this.shimmerGeo.dispose();
    this.shimmerMat.dispose();
    this.beaconGeo.dispose();
    this.beaconStemGeo.dispose();
    this.beaconMat.dispose();
    for (const m of this.perStructTintMats.values()) m.dispose();
    this.perStructTintMats.clear();
    while (this.powerZonesGroup.children.length > 0) {
      const c = this.powerZonesGroup.children.pop()!;
      if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) {
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
    }
  }
}
