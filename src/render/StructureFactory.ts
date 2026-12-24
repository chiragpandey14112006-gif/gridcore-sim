import * as THREE from 'three';
import type { Direction, StructureType } from '../sim/types';
import type { ProceduralTextureSet } from './proceduralTextures';

export const PALETTE = {
  ground: 0x3b424c,
  gridLine: 0x262c35,
  hullDark: 0x2b333f,
  hullMid: 0x4b5666,
  hullLight: 0x8794a5,
  titanium: 0xaab5c2,
  concrete: 0x626973,
  beltBed: 0xffffff,
  ceramic: 0xdce4ed,
  copper: 0xc87a42,
  catAmber: 0xe6951a,
  terracotta: 0xb84f30,
  cobalt: 0x1f76a8,
  amber: 0xf59e0b,
  cyan: 0x38bdf8,
  faultRed: 0xef4444,
  validGreen: 0x10b981,
} as const;

export interface StructureVisual {
  readonly group: THREE.Group;
  readonly type: StructureType;
  readonly drill: THREE.Object3D | null;
  readonly turbine: THREE.Object3D | null;
  readonly fan: THREE.Object3D | null;
  readonly statusMat: THREE.MeshBasicMaterial | null;
  readonly anchorLocalY: number;
  readonly smokeAnchors: THREE.Vector3[];
  readonly mistAnchor: THREE.Vector3 | null;
  readonly drillSparkAnchor: THREE.Vector3 | null;
  readonly coreLight: THREE.PointLight | null;
  readonly tintMeshes: THREE.Mesh[];
  readonly originalMats: THREE.Material[];
}

/** Shared textured PBR industrial material factory (zero external downloads). */
export class SharedMaterials {
  readonly hullDark: THREE.MeshStandardMaterial;
  readonly hullMid: THREE.MeshStandardMaterial;
  readonly hullLight: THREE.MeshStandardMaterial;
  readonly titanium: THREE.MeshStandardMaterial;
  readonly concrete: THREE.MeshStandardMaterial;
  readonly hazard: THREE.MeshStandardMaterial;
  readonly beltScrolling: THREE.MeshStandardMaterial;
  readonly ceramic: THREE.MeshStandardMaterial;
  readonly copper: THREE.MeshStandardMaterial;
  readonly catAmber: THREE.MeshStandardMaterial;
  readonly terracotta: THREE.MeshStandardMaterial;
  readonly cobalt: THREE.MeshStandardMaterial;
  readonly amberAccent: THREE.MeshStandardMaterial;
  readonly cyanAccent: THREE.MeshStandardMaterial;
  readonly coreGlow: THREE.MeshBasicMaterial;
  readonly furnaceGlow: THREE.MeshBasicMaterial;

  constructor(textures: ProceduralTextureSet) {
    this.hullDark = new THREE.MeshStandardMaterial({
      color: PALETTE.hullDark,
      roughness: 0.56,
      metalness: 0.58,
      bumpMap: textures.steelBump,
      bumpScale: 0.015,
    });
    this.hullMid = new THREE.MeshStandardMaterial({
      color: PALETTE.hullMid,
      roughness: 0.44,
      metalness: 0.65,
      bumpMap: textures.steelBump,
      bumpScale: 0.018,
    });
    this.hullLight = new THREE.MeshStandardMaterial({
      color: PALETTE.hullLight,
      roughness: 0.34,
      metalness: 0.78,
      bumpMap: textures.steelBump,
      bumpScale: 0.012,
    });
    this.titanium = new THREE.MeshStandardMaterial({
      color: PALETTE.titanium,
      roughness: 0.38,
      metalness: 0.52,
      bumpMap: textures.steelBump,
      bumpScale: 0.01,
    });
    this.concrete = new THREE.MeshStandardMaterial({
      color: PALETTE.concrete,
      roughness: 0.88,
      metalness: 0.06,
      bumpMap: textures.deckBump,
      bumpScale: 0.02,
    });
    this.hazard = new THREE.MeshStandardMaterial({
      map: textures.hazardMap,
      roughness: 0.6,
      metalness: 0.15,
    });
    this.beltScrolling = new THREE.MeshStandardMaterial({
      map: textures.beltMap,
      bumpMap: textures.beltBump,
      bumpScale: 0.03,
      roughness: 0.72,
      metalness: 0.12,
    });
    this.ceramic = new THREE.MeshStandardMaterial({
      color: PALETTE.ceramic,
      roughness: 0.22,
      metalness: 0.18,
    });
    this.copper = new THREE.MeshStandardMaterial({
      color: PALETTE.copper,
      roughness: 0.28,
      metalness: 0.88,
    });
    this.catAmber = new THREE.MeshStandardMaterial({
      color: PALETTE.catAmber,
      roughness: 0.42,
      metalness: 0.24,
      bumpMap: textures.steelBump,
      bumpScale: 0.008,
    });
    this.terracotta = new THREE.MeshStandardMaterial({
      color: PALETTE.terracotta,
      roughness: 0.48,
      metalness: 0.25,
      bumpMap: textures.steelBump,
      bumpScale: 0.012,
    });
    this.cobalt = new THREE.MeshStandardMaterial({
      color: PALETTE.cobalt,
      roughness: 0.36,
      metalness: 0.42,
      bumpMap: textures.steelBump,
      bumpScale: 0.01,
    });
    this.amberAccent = new THREE.MeshStandardMaterial({ color: PALETTE.amber, roughness: 0.35, metalness: 0.3 });
    this.cyanAccent = new THREE.MeshStandardMaterial({ color: PALETTE.cyan, roughness: 0.28, metalness: 0.35 });
    this.coreGlow = new THREE.MeshBasicMaterial({ color: 0x56d8ff });
    this.furnaceGlow = new THREE.MeshBasicMaterial({ color: 0xffa733 });
  }

  dispose(): void {
    this.hullDark.dispose();
    this.hullMid.dispose();
    this.hullLight.dispose();
    this.titanium.dispose();
    this.concrete.dispose();
    this.hazard.dispose();
    this.beltScrolling.dispose();
    this.ceramic.dispose();
    this.copper.dispose();
    this.catAmber.dispose();
    this.terracotta.dispose();
    this.cobalt.dispose();
    this.amberAccent.dispose();
    this.cyanAccent.dispose();
    this.coreGlow.dispose();
    this.furnaceGlow.dispose();
  }
}

/** Local forward is -Z (Direction 0: North). Convert Direction -> Three.js Y rotation. */
export function directionToYaw(dir: Direction): number {
  return -dir * (Math.PI / 2);
}

function makeChamferedPad(w: number, h: number, d: number, bevel = 0.04): THREE.ExtrudeGeometry {
  const hw = w / 2 - bevel;
  const hd = d / 2 - bevel;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, h - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  return geo;
}

function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

/** Rich procedural industrial machinery factory with color coding, copper piping & emissive details. */
export function buildStructureVisual(
  type: StructureType,
  mats: SharedMaterials,
  isGhost = false,
): StructureVisual {
  const group = new THREE.Group();
  let drill: THREE.Object3D | null = null;
  let turbine: THREE.Object3D | null = null;
  let fan: THREE.Object3D | null = null;
  let coreLight: THREE.PointLight | null = null;
  const smokeAnchors: THREE.Vector3[] = [];
  let mistAnchor: THREE.Vector3 | null = null;
  let drillSparkAnchor: THREE.Vector3 | null = null;
  const statusMat: THREE.MeshBasicMaterial | null = isGhost
    ? null
    : new THREE.MeshBasicMaterial({ color: type === 'COOLER' ? PALETTE.cyan : PALETTE.amber });
  let anchorLocalY = 0.85;

  if (type === 'EXTRACTOR') {
    // Heavy concrete apron + hazard safety trim + Caterpillar-amber cowlings + rotating metallic drill
    group.add(mesh(makeChamferedPad(0.95, 0.12, 0.95, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(new THREE.BoxGeometry(0.92, 0.04, 0.12), mats.hazard, 0, 0.09, 0.42, false, true));
    group.add(mesh(makeChamferedPad(0.68, 0.42, 0.56, 0.04), mats.hullDark, 0, 0.1, 0.12));

    // Painted safety-amber side engine cowlings
    group.add(mesh(new THREE.BoxGeometry(0.16, 0.28, 0.62), mats.catAmber, -0.35, 0.26, 0.06));
    group.add(mesh(new THREE.BoxGeometry(0.16, 0.28, 0.62), mats.catAmber, 0.35, 0.26, 0.06));

    // Copper hydraulic pistons & discharge chute (-Z forward)
    group.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.52, 6), mats.copper, -0.22, 0.54, 0.14));
    group.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.52, 6), mats.copper, 0.22, 0.54, 0.14));

    const chute = mesh(new THREE.BoxGeometry(0.38, 0.22, 0.34), mats.hullLight, 0, 0.24, -0.31);
    chute.rotation.x = 0.18;
    group.add(chute);

    // Tall galvanized gantry frame holding rotating drill auger head
    group.add(mesh(new THREE.BoxGeometry(0.09, 0.96, 0.11), mats.titanium, -0.26, 0.58, -0.05));
    group.add(mesh(new THREE.BoxGeometry(0.09, 0.96, 0.11), mats.titanium, 0.26, 0.58, -0.05));
    group.add(mesh(new THREE.BoxGeometry(0.68, 0.13, 0.24), mats.catAmber, 0, 1.04, -0.05));
    group.add(mesh(new THREE.BoxGeometry(0.38, 0.16, 0.18), mats.hullMid, 0, 1.15, -0.05));

    // Rotating spiral drill auger assembly
    const augerGroup = new THREE.Group();
    augerGroup.position.set(0, 0.54, -0.05);
    augerGroup.add(mesh(new THREE.CylinderGeometry(0.13, 0.03, 0.68, 8), mats.hullLight, 0, 0, 0));
    for (let i = -2; i <= 1; i++) {
      augerGroup.add(mesh(new THREE.CylinderGeometry(0.17, 0.1, 0.05, 8), mats.copper, 0, i * 0.13, 0));
    }
    group.add(augerGroup);
    drill = augerGroup;
    drillSparkAnchor = new THREE.Vector3(0, 0.22, -0.05);

    if (statusMat) {
      group.add(mesh(new THREE.BoxGeometry(0.42, 0.05, 0.04), statusMat, 0, 0.45, 0.41, false, false));
      group.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.12), statusMat, 0.28, 1.16, -0.05, false, false));
    }
    anchorLocalY = 1.12;
  } else if (type === 'CONVEYOR') {
    // Machined brushed-steel rails + safety amber edge clips + UV-scrolling ribbed rubber chevron belt!
    group.add(mesh(new THREE.BoxGeometry(0.66, 0.08, 0.99), mats.beltScrolling, 0, 0.055, 0, false, true));
    group.add(mesh(new THREE.BoxGeometry(0.09, 0.14, 1.0), mats.hullLight, -0.355, 0.08, 0, true, true));
    group.add(mesh(new THREE.BoxGeometry(0.09, 0.14, 1.0), mats.hullLight, 0.355, 0.08, 0, true, true));
    // Safety-amber bumper clips along rails
    for (const tz of [-0.36, 0.36]) {
      group.add(mesh(new THREE.BoxGeometry(0.045, 0.16, 0.1), mats.catAmber, -0.375, 0.09, tz, false, false));
      group.add(mesh(new THREE.BoxGeometry(0.045, 0.16, 0.1), mats.catAmber, 0.375, 0.09, tz, false, false));
    }
    // End steel roller drums
    const rollerGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.64, 8);
    rollerGeo.rotateZ(Math.PI / 2);
    group.add(mesh(rollerGeo, mats.hullMid, 0, 0.055, -0.47, false, false));
    group.add(mesh(rollerGeo, mats.hullMid, 0, 0.055, 0.47, false, false));
    anchorLocalY = 0.25;
  } else if (type === 'REFINERY') {
    // Concrete pad + hazard trim + terracotta boiler hall + twin brushed-steel kiln stacks + glowing furnace
    group.add(mesh(makeChamferedPad(0.96, 0.14, 0.96, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(new THREE.BoxGeometry(0.92, 0.04, 0.12), mats.hazard, 0, 0.1, -0.41, false, true));
    group.add(mesh(makeChamferedPad(0.84, 0.46, 0.64, 0.04), mats.terracotta, 0, 0.12, 0.06));
    group.add(mesh(new THREE.BoxGeometry(0.88, 0.08, 0.68), mats.hullDark, 0, 0.56, 0.06));

    // Twin tall cylindrical kiln stacks with copper thermal collars
    for (const sx of [-0.22, 0.22]) {
      group.add(mesh(new THREE.CylinderGeometry(0.165, 0.195, 1.05, 12), mats.titanium, sx, 0.68, 0.12));
      group.add(mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.09, 12), mats.copper, sx, 0.88, 0.12));
      group.add(mesh(new THREE.CylinderGeometry(0.21, 0.18, 0.12, 12), mats.hullDark, sx, 1.24, 0.12));
      group.add(mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 12), mats.hullDark, sx, 1.31, 0.12));
      smokeAnchors.push(new THREE.Vector3(sx, 1.38, 0.12));
    }
    // Gleaming copper cross-manifold pipe
    const manifold = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.48, 8), mats.copper, 0, 0.78, 0.12);
    manifold.rotation.z = Math.PI / 2;
    group.add(manifold);

    // Output (-Z) & intake (+Z) hoppers
    group.add(mesh(new THREE.BoxGeometry(0.4, 0.28, 0.26), mats.hullLight, 0, 0.26, -0.34));
    group.add(mesh(new THREE.BoxGeometry(0.36, 0.24, 0.18), mats.hullMid, 0, 0.24, 0.4));

    // Warm molten furnace glow windows
    if (statusMat) {
      group.add(mesh(new THREE.BoxGeometry(0.56, 0.08, 0.04), statusMat, 0, 0.42, -0.27, false, false));
      group.add(mesh(new THREE.BoxGeometry(0.56, 0.08, 0.04), statusMat, 0, 0.42, 0.39, false, false));
    }
    anchorLocalY = 1.24;
  } else if (type === 'REACTOR') {
    // High-contrast Titanium-White & Gunmetal octagonal reactor with Cherenkov cyan core & copper busbars
    group.add(mesh(makeChamferedPad(0.98, 0.16, 0.98, 0.04), mats.concrete, 0, 0, 0, false, true));
    // Hazard safety collar around base
    group.add(mesh(new THREE.CylinderGeometry(0.47, 0.49, 0.1, 8), mats.hazard, 0, 0.2, 0));
    // Main titanium octagonal pressure vessel
    group.add(mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.56, 8), mats.titanium, 0, 0.52, 0));
    // Cherenkov-cyan core viewing ring
    group.add(mesh(new THREE.CylinderGeometry(0.435, 0.435, 0.1, 8), isGhost ? mats.cyanAccent : mats.coreGlow, 0, 0.62, 0, false, false));
    // Heavy upper armor collar
    group.add(mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.14, 8), mats.hullDark, 0, 0.84, 0));
    group.add(mesh(new THREE.CylinderGeometry(0.31, 0.39, 0.36, 8), mats.hullMid, 0, 1.08, 0));

    // 8 radial dark-steel radiator fins + 4 copper busbars
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const fin = mesh(new THREE.BoxGeometry(0.06, 0.78, 0.18), mats.hullDark, Math.sin(ang) * 0.42, 0.58, Math.cos(ang) * 0.42);
      fin.rotation.y = ang;
      group.add(fin);
      if (i % 2 === 0) {
        const bus = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6), mats.copper, Math.sin(ang + 0.39) * 0.43, 0.62, Math.cos(ang + 0.39) * 0.43);
        group.add(bus);
      }
    }

    // Animated amber turbine crown ring
    const turbGroup = new THREE.Group();
    turbGroup.position.set(0, 1.28, 0);
    const ringMat = statusMat ?? mats.amberAccent;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.042, 8, 20), ringMat);
    ring.rotation.x = Math.PI / 2;
    turbGroup.add(ring);
    for (let i = 0; i < 4; i++) {
      const spoke = mesh(new THREE.BoxGeometry(0.5, 0.04, 0.06), mats.copper, 0, 0.01, 0);
      spoke.rotation.y = (i * Math.PI) / 4;
      turbGroup.add(spoke);
    }
    turbGroup.add(mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.2, 8), mats.hullDark, 0, 0.06, 0));
    group.add(turbGroup);
    turbine = turbGroup;

    // Subtle real local glow light (only on placed Reactor, never ghost)
    if (!isGhost) {
      coreLight = new THREE.PointLight(0x38bdf8, 1.8, 3.6, 2);
      coreLight.position.set(0, 0.95, 0);
      group.add(coreLight);
    }
    anchorLocalY = 1.38;
  } else if (type === 'COOLER') {
    // Industrial cobalt-blue cooling tower shroud + copper-rimmed duct + silver quad-blade fan + mist
    group.add(mesh(makeChamferedPad(0.94, 0.14, 0.94, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(new THREE.BoxGeometry(0.86, 0.32, 0.14), mats.cobalt, 0, 0.28, -0.35));
    group.add(mesh(new THREE.BoxGeometry(0.86, 0.32, 0.14), mats.cobalt, 0, 0.28, 0.35));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.32, 0.62), mats.cobalt, -0.36, 0.28, 0));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.32, 0.62), mats.cobalt, 0.36, 0.28, 0));
    // Copper-rimmed fan bezel ring
    group.add(mesh(new THREE.CylinderGeometry(0.36, 0.39, 0.14, 20, 1, true), mats.copper, 0, 0.41, 0));
    group.add(mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.05, 16), mats.hullDark, 0, 0.16, 0, false, true));

    // Gleaming brushed-silver quad-blade industrial fan hub
    const fanGroup = new THREE.Group();
    fanGroup.position.set(0, 0.34, 0);
    fanGroup.add(mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.12, 10), mats.copper, 0, 0, 0));
    for (let i = 0; i < 4; i++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.y = (i * Math.PI) / 2;
      const blade = mesh(new THREE.BoxGeometry(0.12, 0.025, 0.27), mats.ceramic, 0.04, 0, 0.19);
      blade.rotation.z = 0.28;
      bladeWrap.add(blade);
      fanGroup.add(bladeWrap);
    }
    group.add(fanGroup);
    fan = fanGroup;
    mistAnchor = new THREE.Vector3(0, 0.56, 0);

    // Bright cyan status LED corner strips
    if (statusMat) {
      for (const [cx, cz] of [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]]) {
        group.add(mesh(new THREE.BoxGeometry(0.065, 0.3, 0.065), statusMat, cx, 0.28, cz, false, false));
      }
    }
    anchorLocalY = 0.52;
  } else if (type === 'SUBSTATION') {
    // Concrete pad + hazard trim + copper transformer coils + galvanized steel lattice pylon + white insulators
    group.add(mesh(makeChamferedPad(0.84, 0.14, 0.84, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(makeChamferedPad(0.48, 0.34, 0.4, 0.03), mats.hullDark, 0, 0.12, 0));
    // Twin copper transformer coils
    group.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.3, 10), mats.copper, -0.14, 0.42, 0));
    group.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.3, 10), mats.copper, 0.14, 0.42, 0));

    // Galvanized bright-steel 4-leg tapered lattice pylon
    const legOffsets: Array<[number, number]> = [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];
    for (const [lx, lz] of legOffsets) {
      const leg = mesh(new THREE.BoxGeometry(0.055, 1.9, 0.055), mats.titanium, lx * 0.68, 1.02, lz * 0.68);
      leg.rotation.z = lx > 0 ? 0.09 : -0.09;
      leg.rotation.x = lz > 0 ? -0.09 : 0.09;
      group.add(leg);
    }
    // Cross-bracing rings
    for (const [ry, rw] of [[0.78, 0.44], [1.32, 0.34], [1.76, 0.26]]) {
      group.add(mesh(new THREE.BoxGeometry(rw, 0.04, 0.04), mats.hullLight, 0, ry, -rw / 2));
      group.add(mesh(new THREE.BoxGeometry(rw, 0.04, 0.04), mats.hullLight, 0, ry, rw / 2));
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.04, rw), mats.hullLight, -rw / 2, ry, 0));
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.04, rw), mats.hullLight, rw / 2, ry, 0));
    }

    // Elevated cross-arm + glazed porcelain-white ceramic disc insulators
    group.add(mesh(new THREE.BoxGeometry(0.96, 0.065, 0.095), mats.titanium, 0, 1.86, 0));
    for (const ix of [-0.38, 0, 0.38]) {
      group.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 10), mats.ceramic, ix, 1.96, 0));
      group.add(mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.032, 10), mats.ceramic, ix, 2.0, 0));
    }
    // Elevated glowing apex power anchor
    const tipMat = statusMat ?? mats.amberAccent;
    group.add(mesh(new THREE.CylinderGeometry(0.04, 0.065, 0.22, 6), mats.copper, 0, 2.08, 0));
    group.add(mesh(new THREE.OctahedronGeometry(0.095, 0), tipMat, 0, 2.24, 0, false, false));
    anchorLocalY = 2.22;
  }

  // Snapshot tintable body meshes so DataLensController swaps materials instantaneously (<1ms)
  const tintMeshes: THREE.Mesh[] = [];
  const originalMats: THREE.Material[] = [];
  group.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material !== statusMat) {
      tintMeshes.push(child);
      originalMats.push(child.material as THREE.Material);
    }
  });

  return {
    group,
    type,
    drill,
    turbine,
    fan,
    statusMat,
    anchorLocalY,
    smokeAnchors,
    mistAnchor,
    drillSparkAnchor,
    coreLight,
    tintMeshes,
    originalMats,
  };
}

export function disposeObject3D(obj: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.LineSegments) {
      geometries.add(child.geometry);
      const mat = child.material;
      if (mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.LineBasicMaterial) {
        materials.add(mat);
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}
