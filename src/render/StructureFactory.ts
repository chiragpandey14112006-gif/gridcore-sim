import * as THREE from 'three';
import type { Direction, StructureType } from '../sim/types';

export const PALETTE = {
  ground: 0x161a20,
  gridLine: 0x222831,
  hullDark: 0x252c36,
  hullMid: 0x363f4d,
  hullLight: 0x525f70,
  concrete: 0x2e3540,
  beltBed: 0x1b2027,
  ceramic: 0x9aa6b4,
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
  readonly tintMeshes: THREE.Mesh[];
  readonly originalMats: THREE.Material[];
}

/** Shared matte industrial material factory (reused cleanly across structures) */
export class SharedMaterials {
  readonly hullDark = new THREE.MeshStandardMaterial({ color: PALETTE.hullDark, roughness: 0.72, metalness: 0.35 });
  readonly hullMid = new THREE.MeshStandardMaterial({ color: PALETTE.hullMid, roughness: 0.62, metalness: 0.45 });
  readonly hullLight = new THREE.MeshStandardMaterial({ color: PALETTE.hullLight, roughness: 0.48, metalness: 0.55 });
  readonly concrete = new THREE.MeshStandardMaterial({ color: PALETTE.concrete, roughness: 0.88, metalness: 0.08 });
  readonly beltBed = new THREE.MeshStandardMaterial({ color: PALETTE.beltBed, roughness: 0.86, metalness: 0.12 });
  readonly chevron = new THREE.MeshStandardMaterial({ color: 0x627082, roughness: 0.6, metalness: 0.3 });
  readonly ceramic = new THREE.MeshStandardMaterial({ color: PALETTE.ceramic, roughness: 0.35, metalness: 0.25 });
  readonly amberAccent = new THREE.MeshStandardMaterial({ color: PALETTE.amber, roughness: 0.42, metalness: 0.25 });
  readonly cyanAccent = new THREE.MeshStandardMaterial({ color: PALETTE.cyan, roughness: 0.38, metalness: 0.3 });

  dispose(): void {
    this.hullDark.dispose();
    this.hullMid.dispose();
    this.hullLight.dispose();
    this.concrete.dispose();
    this.beltBed.dispose();
    this.chevron.dispose();
    this.ceramic.dispose();
    this.amberAccent.dispose();
    this.cyanAccent.dispose();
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

function makeChevronGeo(): THREE.ExtrudeGeometry {
  // Points toward -Z (North forward) once rotated onto XZ plane
  const s = new THREE.Shape();
  s.moveTo(0, 0.14);
  s.lineTo(0.22, -0.06);
  s.lineTo(0.14, -0.14);
  s.lineTo(0, -0.01);
  s.lineTo(-0.14, -0.14);
  s.lineTo(-0.22, -0.06);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.018, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Procedural silhouette factory for all 6 industrial structures (zero bare cubes). */
export function buildStructureVisual(
  type: StructureType,
  mats: SharedMaterials,
  isGhost = false,
): StructureVisual {
  const group = new THREE.Group();
  let drill: THREE.Object3D | null = null;
  let turbine: THREE.Object3D | null = null;
  let fan: THREE.Object3D | null = null;
  let statusMat: THREE.MeshBasicMaterial | null = isGhost
    ? null
    : new THREE.MeshBasicMaterial({ color: type === 'COOLER' ? PALETTE.cyan : PALETTE.amber });
  let anchorLocalY = 0.85;

  if (type === 'EXTRACTOR') {
    // Chamfered steel deck + twin stabilizer skids + angled intake chute + rotating auger drill
    group.add(mesh(makeChamferedPad(0.92, 0.12, 0.92, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(makeChamferedPad(0.68, 0.42, 0.56, 0.04), mats.hullDark, 0, 0.1, 0.1));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.18, 0.78), mats.hullMid, -0.34, 0.19, 0.02));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.18, 0.78), mats.hullMid, 0.34, 0.19, 0.02));

    // Ore output chute pointing North (-Z) toward downstream belt
    const chute = mesh(new THREE.BoxGeometry(0.36, 0.24, 0.32), mats.hullLight, 0, 0.25, -0.31);
    chute.rotation.x = 0.18;
    group.add(chute);

    // Tall vertical gantry arch holding the rotating drill auger head
    group.add(mesh(new THREE.BoxGeometry(0.1, 0.92, 0.12), mats.hullLight, -0.26, 0.56, -0.05));
    group.add(mesh(new THREE.BoxGeometry(0.1, 0.92, 0.12), mats.hullLight, 0.26, 0.56, -0.05));
    group.add(mesh(new THREE.BoxGeometry(0.66, 0.12, 0.22), mats.hullMid, 0, 1.0, -0.05));

    // Rotating drill auger assembly
    const augerGroup = new THREE.Group();
    augerGroup.position.set(0, 0.52, -0.05);
    augerGroup.add(mesh(new THREE.CylinderGeometry(0.13, 0.03, 0.62, 6), mats.hullLight, 0, 0, 0));
    for (let i = -2; i <= 1; i++) {
      const collar = mesh(new THREE.CylinderGeometry(0.16, 0.1, 0.055, 6), mats.amberAccent, 0, i * 0.12, 0);
      augerGroup.add(collar);
    }
    group.add(augerGroup);
    drill = augerGroup;

    if (statusMat) {
      group.add(mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), statusMat, 0, 0.45, 0.39, false, false));
    }
    anchorLocalY = 1.06;
  } else if (type === 'CONVEYOR') {
    // Low machined steel side rails + recessed dark belt bed + raised directional chevrons (-Z forward)
    group.add(mesh(new THREE.BoxGeometry(0.66, 0.08, 0.98), mats.beltBed, 0, 0.05, 0, false, true));
    group.add(mesh(new THREE.BoxGeometry(0.085, 0.13, 1.0), mats.hullMid, -0.35, 0.08, 0, true, true));
    group.add(mesh(new THREE.BoxGeometry(0.085, 0.13, 1.0), mats.hullMid, 0.35, 0.08, 0, true, true));
    // Machined edge trim clips
    for (const tz of [-0.36, 0.36]) {
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.145, 0.09), mats.hullLight, -0.37, 0.085, tz, false, false));
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.145, 0.09), mats.hullLight, 0.37, 0.085, tz, false, false));
    }
    // Directional chevron bed plates pointing toward -Z
    const chevGeo = makeChevronGeo();
    group.add(mesh(chevGeo, mats.chevron, 0, 0.092, -0.22, false, false));
    group.add(mesh(chevGeo, mats.chevron, 0, 0.092, 0.22, false, false));
    anchorLocalY = 0.25;
  } else if (type === 'REFINERY') {
    // Heavy chamfered plinth + boiler manifold + twin cylindrical kiln stacks + side intake/output hoppers
    group.add(mesh(makeChamferedPad(0.95, 0.14, 0.95, 0.03), mats.concrete, 0, 0, 0, false, true));
    group.add(mesh(makeChamferedPad(0.84, 0.44, 0.64, 0.04), mats.hullDark, 0, 0.12, 0.06));

    // Twin cylindrical kiln stacks with flared exhaust collars (instant silhouette recognition!)
    for (const sx of [-0.21, 0.21]) {
      group.add(mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.95, 10), mats.hullMid, sx, 0.62, 0.12));
      group.add(mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.12, 10), mats.hullLight, sx, 1.12, 0.12));
      group.add(mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 10), mats.hullDark, sx, 1.19, 0.12));
    }
    // Cross-pipe joining kilns
    const manifold = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.46, 8), mats.hullLight, 0, 0.72, 0.12);
    manifold.rotation.z = Math.PI / 2;
    group.add(manifold);

    // Output hopper (-Z North) & side intake hopper (+Z South)
    group.add(mesh(new THREE.BoxGeometry(0.38, 0.26, 0.26), mats.hullLight, 0, 0.26, -0.34));
    group.add(mesh(new THREE.BoxGeometry(0.34, 0.22, 0.16), mats.hullMid, 0, 0.24, 0.4));

    // Subtle amber status slit across front hull
    if (statusMat) {
      group.add(mesh(new THREE.BoxGeometry(0.58, 0.055, 0.04), statusMat, 0, 0.42, -0.27, false, false));
      group.add(mesh(new THREE.BoxGeometry(0.58, 0.055, 0.04), statusMat, 0, 0.42, 0.39, false, false));
    }
    anchorLocalY = 1.18;
  } else if (type === 'REACTOR') {
    // Heavy octagonal containment core + 8 radial cooling fins + containment collar + animated turbine ring
    group.add(mesh(makeChamferedPad(0.98, 0.16, 0.98, 0.04), mats.concrete, 0, 0, 0, false, true));
    // Octagonal lower armor drum
    group.add(mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.56, 8), mats.hullDark, 0, 0.44, 0));
    // Containment waist collar
    group.add(mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.12, 8), mats.hullLight, 0, 0.76, 0));
    // Upper octagonal reactor cap
    group.add(mesh(new THREE.CylinderGeometry(0.3, 0.39, 0.36, 8), mats.hullMid, 0, 1.0, 0));

    // 8 radial cooling fin vanes
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const fin = mesh(new THREE.BoxGeometry(0.06, 0.72, 0.18), mats.hullMid, Math.sin(ang) * 0.41, 0.52, Math.cos(ang) * 0.41);
      fin.rotation.y = ang;
      group.add(fin);
    }

    // Animated internal amber turbine ring perched inside upper crown
    const turbGroup = new THREE.Group();
    turbGroup.position.set(0, 1.18, 0);
    const ringMat = statusMat ?? mats.amberAccent;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.038, 6, 16), ringMat);
    ring.rotation.x = Math.PI / 2;
    turbGroup.add(ring);
    for (let i = 0; i < 4; i++) {
      const spoke = mesh(new THREE.BoxGeometry(0.48, 0.04, 0.055), mats.hullLight, 0, 0.01, 0);
      spoke.rotation.y = (i * Math.PI) / 4;
      turbGroup.add(spoke);
    }
    turbGroup.add(mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.18, 8), mats.hullDark, 0, 0.05, 0));
    group.add(turbGroup);
    turbine = turbGroup;
    anchorLocalY = 1.28;
  } else if (type === 'COOLER') {
    // Low heatsink shroud + recessed circular duct + quad-blade spinning fan + cyan LED corner strips
    group.add(mesh(makeChamferedPad(0.92, 0.14, 0.92, 0.03), mats.concrete, 0, 0, 0, false, true));
    // 4 stepped heatsink fins framing fan housing
    group.add(mesh(new THREE.BoxGeometry(0.84, 0.28, 0.14), mats.hullDark, 0, 0.26, -0.34));
    group.add(mesh(new THREE.BoxGeometry(0.84, 0.28, 0.14), mats.hullDark, 0, 0.26, 0.34));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.28, 0.62), mats.hullDark, -0.35, 0.26, 0));
    group.add(mesh(new THREE.BoxGeometry(0.14, 0.28, 0.62), mats.hullDark, 0.35, 0.26, 0));
    // Outer bezel collar
    group.add(mesh(new THREE.CylinderGeometry(0.35, 0.38, 0.16, 16, 1, true), mats.hullLight, 0, 0.36, 0));
    group.add(mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.05, 16), mats.beltBed, 0, 0.16, 0, false, true));

    // Quad-blade spinning industrial fan hub
    const fanGroup = new THREE.Group();
    fanGroup.position.set(0, 0.31, 0);
    fanGroup.add(mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.1, 8), mats.hullLight, 0, 0, 0));
    for (let i = 0; i < 4; i++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.y = (i * Math.PI) / 2;
      const blade = mesh(new THREE.BoxGeometry(0.11, 0.025, 0.26), mats.ceramic, 0.04, 0, 0.18);
      blade.rotation.z = 0.28;
      bladeWrap.add(blade);
      fanGroup.add(bladeWrap);
    }
    group.add(fanGroup);
    fan = fanGroup;

    // Cyan status LED corner strips
    if (statusMat) {
      for (const [cx, cz] of [[-0.41, -0.41], [0.41, -0.41], [-0.41, 0.41], [0.41, 0.41]]) {
        group.add(mesh(new THREE.BoxGeometry(0.06, 0.26, 0.06), statusMat, cx, 0.26, cz, false, false));
      }
    }
    anchorLocalY = 0.48;
  } else if (type === 'SUBSTATION') {
    // Concrete pad + tapered 4-leg steel lattice pylon + cross-arms + ceramic insulators + elevated anchor
    group.add(mesh(makeChamferedPad(0.82, 0.14, 0.82, 0.03), mats.concrete, 0, 0, 0, false, true));
    // Transformer base box
    group.add(mesh(makeChamferedPad(0.46, 0.32, 0.38, 0.03), mats.hullDark, 0, 0.12, 0));

    // 4 tapered lattice legs
    const legOffsets: Array<[number, number]> = [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24]];
    for (const [lx, lz] of legOffsets) {
      const leg = mesh(new THREE.BoxGeometry(0.055, 1.85, 0.055), mats.hullLight, lx * 0.68, 1.0, lz * 0.68);
      leg.rotation.z = lx > 0 ? 0.09 : -0.09;
      leg.rotation.x = lz > 0 ? -0.09 : 0.09;
      group.add(leg);
    }
    // Horizontal cross-bracing rings
    for (const [ry, rw] of [[0.75, 0.44], [1.28, 0.34], [1.72, 0.26]]) {
      group.add(mesh(new THREE.BoxGeometry(rw, 0.04, 0.04), mats.hullMid, 0, ry, -rw / 2));
      group.add(mesh(new THREE.BoxGeometry(rw, 0.04, 0.04), mats.hullMid, 0, ry, rw / 2));
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.04, rw), mats.hullMid, -rw / 2, ry, 0));
      group.add(mesh(new THREE.BoxGeometry(0.04, 0.04, rw), mats.hullMid, rw / 2, ry, 0));
    }

    // Elevated cross-arm bar + 3 ceramic disc insulators
    group.add(mesh(new THREE.BoxGeometry(0.92, 0.06, 0.09), mats.hullLight, 0, 1.82, 0));
    for (const ix of [-0.36, 0, 0.36]) {
      group.add(mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.14, 8), mats.ceramic, ix, 1.92, 0));
      group.add(mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.03, 8), mats.ceramic, ix, 1.96, 0));
    }
    // Apex power anchor beacon
    const tipMat = statusMat ?? mats.amberAccent;
    group.add(mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.22, 6), mats.hullLight, 0, 2.04, 0));
    group.add(mesh(new THREE.OctahedronGeometry(0.085, 0), tipMat, 0, 2.18, 0, false, false));
    anchorLocalY = 2.16;
  }

  // Snapshot tintable body meshes so DataLensController can swap materials in-place (<1ms, zero rebuild!)
  const tintMeshes: THREE.Mesh[] = [];
  const originalMats: THREE.Material[] = [];
  group.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material !== statusMat) {
      tintMeshes.push(child);
      originalMats.push(child.material as THREE.Material);
    }
  });

  return { group, type, drill, turbine, fan, statusMat, anchorLocalY, tintMeshes, originalMats };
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
