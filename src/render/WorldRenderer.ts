import * as THREE from 'three';
import { SimEngine } from '../sim/simEngine';
import {
  GRID_HEIGHT,
  GRID_WIDTH,
  STRUCTURE_SPECS,
  SUBSTATION_RADIUS,
  itemWorldPos,
  oppositeDir,
  tileIndex,
  type BuildTool,
  type Direction,
} from '../sim/types';
import { CameraRig } from './CameraRig';
import { DataLensController, type LensMode } from './DataLensController';
import {
  PALETTE,
  SharedMaterials,
  buildStructureVisual,
  directionToYaw,
  disposeObject3D,
  type StructureVisual,
} from './StructureFactory';

export interface RenderHoverStatus {
  readonly x: number;
  readonly y: number;
  readonly valid: boolean;
  readonly reason: string;
  readonly cost: number;
}

export interface WorldRendererCallbacks {
  onSelectTile?: (coord: { x: number; y: number } | null) => void;
  onToolChange?: (tool: BuildTool) => void;
  onLensChange?: (lens: LensMode) => void;
  onHoverStatus?: (status: RenderHoverStatus | null) => void;
  onPlace?: () => void;
  onRemove?: () => void;
  onStateChange?: () => void;
}

const MAX_ITEM_INSTANCES = 1024;

function tileToWorldX(x: number): number {
  return x - (GRID_WIDTH - 1) / 2;
}

function tileToWorldZ(y: number): number {
  return y - (GRID_HEIGHT - 1) / 2;
}

function worldToTile(wx: number, wz: number): { x: number; y: number } | null {
  const x = Math.round(wx + (GRID_WIDTH - 1) / 2);
  const y = Math.round(wz + (GRID_HEIGHT - 1) / 2);
  if (x < 0 || x >= GRID_WIDTH || y < 0 || y >= GRID_HEIGHT) return null;
  return { x, y };
}

/**
 * Full-viewport raw Three.js renderer for `gridcore-sim`.
 * Reads read-only simulation state & interpolates moving resource packets
 * smoothly via `alpha = accumulator / FIXED_DT` at 60-144 FPS.
 */
export class WorldRenderer {
  private container: HTMLElement;
  private sim: SimEngine;
  private callbacks: WorldRendererCallbacks;

  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private cameraRig: CameraRig;
  private sharedMats = new SharedMaterials();

  // Scene layers
  private envGroup = new THREE.Group();
  private structuresGroup = new THREE.Group();
  private powerLinesGroup = new THREE.Group();
  private gizmoGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private dataLens = new DataLensController();

  // Environment material refs for instant lens desaturation
  private deckMat!: THREE.MeshStandardMaterial;
  private outerFloorMat!: THREE.MeshStandardMaterial;
  private gridMat!: THREE.LineBasicMaterial;

  // Pools & state
  private structureVisuals = new Map<number, StructureVisual>();
  private itemMesh: THREE.InstancedMesh;
  private itemDummy = new THREE.Object3D();
  private itemColor = new THREE.Color();
  private lastGridVersion = -1;
  private lastPowerLinkKey = '';

  // Gizmos
  private selectionBracket!: THREE.Group;
  private substationRadiusGroup = new THREE.Group();
  private ghostOutline!: THREE.LineSegments;
  private ghostOutlineMat!: THREE.LineBasicMaterial;
  private ghostMeshWrap = new THREE.Group();
  private ghostBuiltTool: BuildTool | null = null;
  private ghostTintMat!: THREE.MeshBasicMaterial;

  // Interactive tool state
  private activeTool: BuildTool = 'SELECT';
  private buildDir: Direction = 1; // E default
  private hoverTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;

  // Pointer & key tracking
  private keys = new Set<string>();
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointer = new THREE.Vector2();
  private pickHit = new THREE.Vector3();
  private isOrbiting = false;
  private isPanning = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private animTime = 0;

  // Bound event listeners
  private onResizeBound: () => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onContextMenuBound: (e: MouseEvent) => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, sim: SimEngine, callbacks: WorldRendererCallbacks = {}) {
    this.container = container;
    this.sim = sim;
    this.callbacks = callbacks;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.ground);

    this.cameraRig = new CameraRig(w / h);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Neutral grounded industrial lighting rig (zero neon fog / zero colored party lights)
    const hemi = new THREE.HemisphereLight(0xd2dcea, 0x1e242d, 0.82);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e2, 2.15);
    sun.position.set(18, 28, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 78;
    const frustum = 20;
    sun.shadow.camera.left = -frustum;
    sun.shadow.camera.right = frustum;
    sun.shadow.camera.top = frustum;
    sun.shadow.camera.bottom = -frustum;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x94a3b8, 0.36);
    rim.position.set(-18, 14, -18);
    this.scene.add(rim);

    this.scene.add(this.envGroup);
    this.scene.add(this.dataLens.group);
    this.scene.add(this.structuresGroup);
    this.scene.add(this.powerLinesGroup);
    this.scene.add(this.gizmoGroup);
    this.scene.add(this.ghostGroup);

    // Single high-performance InstancedMesh for moving cargo packets (ORE / REFINED / COOLANT)
    const packetGeo = new THREE.BoxGeometry(0.24, 0.16, 0.24);
    const packetMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.22,
    });
    this.itemMesh = new THREE.InstancedMesh(packetGeo, packetMat, MAX_ITEM_INSTANCES);
    this.itemMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.itemMesh.castShadow = true;
    this.itemMesh.receiveShadow = true;
    this.itemMesh.count = 0;
    this.scene.add(this.itemMesh);

    this.buildEnvironment();
    this.buildGizmos();
    this.syncStructures();
    this.syncPowerLines(true);

    // Listeners
    this.onResizeBound = this.handleResize.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = (e) => e.preventDefault();
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = (e) => this.keys.delete(e.code);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.onResizeBound);
    dom.addEventListener('pointermove', this.onPointerMoveBound);
    dom.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    dom.addEventListener('wheel', this.onWheelBound, { passive: false });
    dom.addEventListener('contextmenu', this.onContextMenuBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
  }

  setTool(tool: BuildTool): void {
    this.activeTool = tool;
    this.rebuildGhostMesh();
    this.updateGhostTransform();
  }

  getTool(): BuildTool {
    return this.activeTool;
  }

  setBuildDirection(dir: Direction): void {
    this.buildDir = dir;
    this.updateGhostTransform();
  }

  resetCamera(): void {
    this.cameraRig.reset();
  }

  focusTile(x: number, y: number): void {
    this.cameraRig.focusWorldPoint(tileToWorldX(x), tileToWorldZ(y), 16);
  }

  selectAndFocusTile(x: number, y: number): void {
    const tile = this.sim.getTile(x, y);
    if (!tile?.structure) return;
    this.selectedTile = { x, y };
    this.selectionBracket.position.set(tileToWorldX(x), 0, tileToWorldZ(y));
    this.selectionBracket.visible = true;
    this.updateSubstationOverlay();
    this.cameraRig.focusWorldPoint(tileToWorldX(x), tileToWorldZ(y), 15);
    this.callbacks.onSelectTile?.({ x, y });
  }

  clearSelection(): void {
    this.selectedTile = null;
    this.selectionBracket.visible = false;
    this.updateSubstationOverlay();
    this.callbacks.onSelectTile?.(null);
  }

  refreshWorld(): void {
    this.syncStructures();
    this.syncPowerLines(true);
    this.updateGhostTransform();
    this.dataLens.update(this.sim, this.structureVisuals, 0);
  }

  setLensMode(mode: LensMode): void {
    if (this.dataLens.getMode() === mode) return;
    this.dataLens.setMode(mode, this.sim, this.structureVisuals, {
      deckMat: this.deckMat,
      outerMat: this.outerFloorMat,
      gridMat: this.gridMat,
    });
    this.syncPowerLines(true);
    this.callbacks.onLensChange?.(mode);
  }

  cycleLensMode(): void {
    const order: LensMode[] = ['STD', 'PWR', 'TEMP', 'FLOW'];
    const next = order[(order.indexOf(this.dataLens.getMode()) + 1) % order.length];
    this.setLensMode(next);
  }

  private buildEnvironment(): void {
    // Matte charcoal sector ground plate (#161A20) extending seamlessly past the 32x32 grid
    this.outerFloorMat = new THREE.MeshStandardMaterial({ color: 0x13171d, roughness: 0.96, metalness: 0.0 });
    const outerFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      this.outerFloorMat,
    );
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.14;
    outerFloor.receiveShadow = true;
    this.envGroup.add(outerFloor);

    this.deckMat = new THREE.MeshStandardMaterial({ color: PALETTE.ground, roughness: 0.92, metalness: 0.05 });
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(GRID_WIDTH + 0.4, 0.16, GRID_HEIGHT + 0.4),
      this.deckMat,
    );
    deck.position.y = -0.08;
    deck.receiveShadow = true;
    this.envGroup.add(deck);

    // Subtle crisp hairline grid (#222831)
    const grid = new THREE.GridHelper(GRID_WIDTH, GRID_WIDTH, PALETTE.gridLine, PALETTE.gridLine);
    grid.position.y = 0.004;
    const rawGridMat = Array.isArray(grid.material) ? grid.material[0] : grid.material;
    this.gridMat = rawGridMat as THREE.LineBasicMaterial;
    this.envGroup.add(grid);

    // Subtle raised perimeter border framing the 32x32 engineering table
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x2a313c });
    const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(GRID_WIDTH + 0.42, 0.16, GRID_HEIGHT + 0.42));
    const edge = new THREE.LineSegments(edgeGeo, edgeMat);
    edge.position.y = -0.08;
    this.envGroup.add(edge);

    // Raised faceted mineral vein clusters on ORE_VEIN tiles (InstancedMesh)
    const oreTiles = this.sim.tiles.filter((t) => t.terrain === 'ORE_VEIN');
    if (oreTiles.length > 0) {
      const rockGeo = new THREE.DodecahedronGeometry(0.14, 0);
      const rockMat = new THREE.MeshStandardMaterial({ color: 0x4b4238, roughness: 0.85, metalness: 0.18 });
      const seamGeo = new THREE.OctahedronGeometry(0.08, 0);
      const seamMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.55 });

      const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, oreTiles.length * 4);
      const seamInst = new THREE.InstancedMesh(seamGeo, seamMat, oreTiles.length * 3);
      rockInst.receiveShadow = true;
      rockInst.castShadow = true;
      seamInst.castShadow = false;

      const d = new THREE.Object3D();
      let ri = 0;
      let si = 0;
      for (const t of oreTiles) {
        const wx = tileToWorldX(t.x);
        const wz = tileToWorldZ(t.y);
        for (let k = 0; k < 4; k++) {
          const seed = (t.x * 31 + t.y * 17 + k * 13) % 100;
          const ox = ((seed % 11) / 10 - 0.5) * 0.62;
          const oz = (((seed * 7) % 11) / 10 - 0.5) * 0.62;
          d.position.set(wx + ox, 0.04, wz + oz);
          d.rotation.set(seed * 0.1, seed * 0.3, 0);
          d.scale.set(0.8 + (k % 3) * 0.25, 0.55 + (k % 2) * 0.2, 0.8 + ((k + 1) % 3) * 0.2);
          d.updateMatrix();
          rockInst.setMatrixAt(ri++, d.matrix);
        }
        for (let k = 0; k < 3; k++) {
          const seed = (t.x * 19 + t.y * 29 + k * 7) % 100;
          const ox = ((seed % 9) / 8 - 0.5) * 0.52;
          const oz = (((seed * 5) % 9) / 8 - 0.5) * 0.52;
          d.position.set(wx + ox, 0.085, wz + oz);
          d.rotation.set(0.4, seed * 0.4, 0.2);
          d.scale.setScalar(0.85 + (k % 2) * 0.35);
          d.updateMatrix();
          seamInst.setMatrixAt(si++, d.matrix);
        }
      }
      rockInst.instanceMatrix.needsUpdate = true;
      seamInst.instanceMatrix.needsUpdate = true;
      this.envGroup.add(rockInst, seamInst);
    }

    // Recessed coolant vent rings on COOLANT_VENT tiles
    const ventTiles = this.sim.tiles.filter((t) => t.terrain === 'COOLANT_VENT');
    const ventRingGeo = new THREE.RingGeometry(0.24, 0.36, 8);
    ventRingGeo.rotateX(-Math.PI / 2);
    const ventRingMat = new THREE.MeshBasicMaterial({ color: 0x1e3a4c, side: THREE.DoubleSide });
    const ventCoreGeo = new THREE.CircleGeometry(0.18, 8);
    ventCoreGeo.rotateX(-Math.PI / 2);
    const ventCoreMat = new THREE.MeshBasicMaterial({ color: 0x142b38 });

    for (const t of ventTiles) {
      const wx = tileToWorldX(t.x);
      const wz = tileToWorldZ(t.y);
      const ring = new THREE.Mesh(ventRingGeo, ventRingMat);
      ring.position.set(wx, 0.008, wz);
      const core = new THREE.Mesh(ventCoreGeo, ventCoreMat);
      core.position.set(wx, 0.006, wz);
      this.envGroup.add(ring, core);
    }
  }

  private buildGizmos(): void {
    // Crisp amber floor selection bracket (4 L-shaped hairline corners)
    this.selectionBracket = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: PALETTE.amber, depthTest: false });
    const h = 0.03;
    const arm = 0.22;
    const thick = 0.035;
    const half = 0.5;
    const corners: Array<[number, number, number, number]> = [
      [-half, -half, 1, 1],
      [half, -half, -1, 1],
      [-half, half, 1, -1],
      [half, half, -1, -1],
    ];
    for (const [cx, cz, sx, sz] of corners) {
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(arm, 0.02, thick), mat);
      b1.position.set(cx + sx * (arm / 2), h, cz);
      b1.renderOrder = 10;
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(thick, 0.02, arm), mat);
      b2.position.set(cx, h, cz + sz * (arm / 2));
      b2.renderOrder = 10;
      this.selectionBracket.add(b1, b2);
    }
    this.selectionBracket.visible = false;
    this.gizmoGroup.add(this.selectionBracket);

    // Substation Chebyshev 5-tile coverage radius outline (11x11 square!)
    const span = SUBSTATION_RADIUS * 2 + 1;
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshBasicMaterial({
        color: PALETTE.cyan,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
      }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.y = 0.015;
    const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(span, 0.02, span));
    const outline = new THREE.LineSegments(
      outlineGeo,
      new THREE.LineBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: 0.72 }),
    );
    outline.position.y = 0.02;
    this.substationRadiusGroup.add(fill, outline);
    this.substationRadiusGroup.visible = false;
    this.gizmoGroup.add(this.substationRadiusGroup);

    // Ghost placement tile outline + translucent tint material
    this.ghostTintMat = new THREE.MeshBasicMaterial({
      color: PALETTE.validGreen,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.ghostOutlineMat = new THREE.LineBasicMaterial({ color: PALETTE.validGreen });
    this.ghostOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98, 0.05, 0.98)),
      this.ghostOutlineMat,
    );
    this.ghostOutline.position.y = 0.03;
    this.ghostGroup.add(this.ghostOutline);
    this.ghostGroup.add(this.ghostMeshWrap);
    this.ghostGroup.visible = false;
  }

  private rebuildGhostMesh(): void {
    if (this.ghostBuiltTool === this.activeTool) return;
    this.ghostBuiltTool = this.activeTool;

    while (this.ghostMeshWrap.children.length > 0) {
      const child = this.ghostMeshWrap.children.pop()!;
      disposeObject3D(child);
    }

    if (this.activeTool === 'SELECT') return;
    if (this.activeTool === 'REMOVE') {
      const removeBox = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.35, 0.92), this.ghostTintMat);
      removeBox.position.y = 0.2;
      this.ghostMeshWrap.add(removeBox);
      return;
    }

    const preview = buildStructureVisual(this.activeTool, this.sharedMats, true);
    preview.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.material = this.ghostTintMat;
      }
    });
    this.ghostMeshWrap.add(preview.group);
  }

  private updateGhostTransform(): void {
    if (this.activeTool === 'SELECT' || !this.hoverTile) {
      this.ghostGroup.visible = false;
      this.updateSubstationOverlay();
      this.callbacks.onHoverStatus?.(null);
      return;
    }

    const { x, y } = this.hoverTile;
    const wx = tileToWorldX(x);
    const wz = tileToWorldZ(y);
    this.ghostGroup.position.set(wx, 0, wz);
    this.ghostMeshWrap.rotation.y = this.activeTool === 'REMOVE' ? 0 : directionToYaw(this.buildDir);

    let valid = false;
    let reason = '';
    let cost = 0;
    let col: number = PALETTE.validGreen;
    if (this.activeTool === 'REMOVE') {
      const target = this.sim.getTile(x, y)?.structure;
      valid = Boolean(target);
      reason = target ? '' : 'NO STRUCTURE ON TILE';
      cost = target ? Math.floor(STRUCTURE_SPECS[target.type].buildCost * 0.5) : 0;
      col = target ? PALETTE.faultRed : 0x525f70;
    } else {
      const check = this.sim.canPlace(this.activeTool, x, y);
      valid = check.valid;
      reason = check.reason.toUpperCase();
      cost = check.cost;
      col = valid ? PALETTE.validGreen : PALETTE.faultRed;
    }

    this.ghostTintMat.color.setHex(col);
    this.ghostOutlineMat.color.setHex(col);
    this.ghostGroup.visible = true;

    this.callbacks.onHoverStatus?.({ x, y, valid, reason, cost });
    this.updateSubstationOverlay();
  }

  private updateSubstationOverlay(): void {
    if (this.activeTool === 'SUBSTATION' && this.hoverTile) {
      this.substationRadiusGroup.position.set(tileToWorldX(this.hoverTile.x), 0, tileToWorldZ(this.hoverTile.y));
      this.substationRadiusGroup.visible = true;
      return;
    }
    if (this.selectedTile) {
      const s = this.sim.getTile(this.selectedTile.x, this.selectedTile.y)?.structure;
      if (s && s.type === 'SUBSTATION') {
        this.substationRadiusGroup.position.set(tileToWorldX(s.x), 0, tileToWorldZ(s.y));
        this.substationRadiusGroup.visible = true;
        return;
      }
    }
    this.substationRadiusGroup.visible = false;
  }

  private syncStructures(): void {
    const liveIds = new Set<number>();

    for (let i = 0; i < this.sim.tiles.length; i++) {
      const s = this.sim.tiles[i].structure;
      if (!s) continue;
      liveIds.add(s.id);

      let vis = this.structureVisuals.get(s.id);
      if (!vis) {
        vis = buildStructureVisual(s.type, this.sharedMats, false);
        this.structureVisuals.set(s.id, vis);
        this.structuresGroup.add(vis.group);
      }
      vis.group.position.set(tileToWorldX(s.x), 0, tileToWorldZ(s.y));
      vis.group.rotation.y = directionToYaw(s.direction);
    }

    // Dispose removed structure meshes cleanly
    for (const [id, vis] of this.structureVisuals) {
      if (!liveIds.has(id)) {
        this.structuresGroup.remove(vis.group);
        disposeObject3D(vis.group);
        this.structureVisuals.delete(id);
      }
    }

    this.lastGridVersion = this.sim.gridVersion;
  }

  private syncPowerLines(force = false): void {
    const links = this.sim.powerState.links;
    const lens = this.dataLens.getMode();
    const loadPct = this.sim.powerState.totalSupplyMW > 0
      ? Math.round((this.sim.powerState.totalDemandMW / this.sim.powerState.totalSupplyMW) * 100)
      : 100;
    const key = `${lens}:${this.sim.gridVersion}:${links.length}:${this.sim.powerState.blackout ? 1 : 0}:${this.sim.powerState.brownout ? 1 : 0}:${Math.floor(loadPct / 10)}`;
    if (!force && key === this.lastPowerLinkKey) return;
    this.lastPowerLinkKey = key;

    while (this.powerLinesGroup.children.length > 0) {
      const child = this.powerLinesGroup.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }

    const isPwrLens = lens === 'PWR';
    const lineColor = this.sim.powerState.blackout
      ? PALETTE.faultRed
      : this.sim.powerState.brownout || loadPct >= 90
        ? PALETTE.amber
        : isPwrLens
          ? PALETTE.validGreen
          : 0xd99b26;
    const cableRadius = isPwrLens ? 0.028 + Math.min(0.022, (loadPct / 100) * 0.02) : 0.02;
    const cableMat = new THREE.MeshBasicMaterial({
      color: lineColor,
      transparent: true,
      opacity: lens === 'TEMP' || lens === 'FLOW' ? 0.25 : isPwrLens ? 0.96 : 0.78,
    });

    for (const link of links) {
      const fromTile = this.sim.getTile(link.fromX, link.fromY);
      const toTile = this.sim.getTile(link.toX, link.toY);
      const fromVis = fromTile?.structure ? this.structureVisuals.get(fromTile.structure.id) : null;
      const toVis = toTile?.structure ? this.structureVisuals.get(toTile.structure.id) : null;

      const y1 = fromVis ? fromVis.anchorLocalY : 1.5;
      const y2 = toVis ? toVis.anchorLocalY : 1.0;

      const start = new THREE.Vector3(tileToWorldX(link.fromX), y1, tileToWorldZ(link.fromY));
      const end = new THREE.Vector3(tileToWorldX(link.toX), y2, tileToWorldZ(link.toY));
      const dist = start.distanceTo(end);
      const mid = start.clone().lerp(end, 0.5);
      // Realistic catenary sag proportional to span distance
      mid.y -= Math.min(0.85, Math.max(0.2, dist * 0.12));

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, cableRadius, 4, false), cableMat);
      tube.castShadow = false;
      this.powerLinesGroup.add(tube);
    }
  }

  /** Renders one visual frame using normalized interpolation factor `alpha` in [0..1]. */
  render(alpha: number, frameDt: number): void {
    this.animTime += frameDt;

    if (this.sim.gridVersion !== this.lastGridVersion) {
      this.syncStructures();
      this.syncPowerLines(true);
      this.updateGhostTransform();
    } else {
      this.syncPowerLines(false);
    }

    // Smooth WASD / arrow camera pan + inertia update
    const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const right = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    this.cameraRig.panWorldKeys(fwd, right, frameDt);
    this.cameraRig.update(frameDt);

    // Animate structure mechanisms proportional to REAL live simulation workload & status
    for (let i = 0; i < this.sim.tiles.length; i++) {
      const tile = this.sim.tiles[i];
      const s = tile.structure;
      if (!s) continue;
      const vis = this.structureVisuals.get(s.id);
      if (!vis) continue;

      if (vis.drill) {
        vis.drill.rotation.y += frameDt * (s.workload > 0.01 ? 5.2 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.turbine) {
        vis.turbine.rotation.y += frameDt * (s.workload > 0.01 ? 3.8 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.fan) {
        vis.fan.rotation.y += frameDt * (s.workload > 0.01 ? 8.0 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.statusMat) {
        const pulse = 0.5 + 0.5 * Math.sin(this.animTime * 5.2 + s.id);
        if (s.thermalShutdown || tile.overheated) {
          vis.statusMat.color.setHex(pulse > 0.4 ? PALETTE.faultRed : 0x7f1d1d);
        } else if (!s.enabled || (s.powerRatio <= 0.01 && s.type !== 'REACTOR')) {
          vis.statusMat.color.setHex(0x28303b);
        } else if (s.stalled) {
          // Subtle pulsing amber status slit for stalled / backpressured units
          vis.statusMat.color.setHex(pulse > 0.45 ? PALETTE.amber : 0x6b450b);
        } else {
          vis.statusMat.color.setHex(s.type === 'COOLER' ? PALETTE.cyan : PALETTE.amber);
        }
      }
    }

    // Update live Data-Lens overlay + always-on diegetic overheat beacons & shimmer particles
    this.dataLens.update(this.sim, this.structureVisuals, frameDt);

    // Smoothly interpolate all resource packets into a single high-performance InstancedMesh
    const count = Math.min(this.sim.items.length, MAX_ITEM_INSTANCES);
    this.itemMesh.count = count;
    for (let i = 0; i < count; i++) {
      const it = this.sim.items[i];
      const tile = this.sim.tiles[tileIndex(it.tileX, it.tileY)];
      const exitDir = tile.structure ? tile.structure.direction : oppositeDir(it.entryDir);
      const curr = itemWorldPos(it, exitDir);
      const ix = it.prevX + (curr.x - it.prevX) * alpha;
      const iz = it.prevY + (curr.y - it.prevY) * alpha;

      this.itemDummy.position.set(tileToWorldX(ix), 0.175, tileToWorldZ(iz));
      this.itemDummy.rotation.set(0, directionToYaw(exitDir), 0);
      if (it.type === 'REFINED') {
        this.itemDummy.scale.set(0.62, 0.74, 1.48); // slender refined fuel rod silhouette
        this.itemColor.setHex(PALETTE.cyan);
      } else if (it.type === 'COOLANT') {
        this.itemDummy.scale.set(0.9, 1.0, 0.9);
        this.itemColor.setHex(PALETTE.validGreen);
      } else {
        this.itemDummy.scale.set(1.0, 0.92, 1.0); // raw ore crate
        this.itemColor.setHex(it.stalled ? 0xd97706 : PALETTE.amber);
      }
      this.itemDummy.updateMatrix();
      this.itemMesh.setMatrixAt(i, this.itemDummy.matrix);
      this.itemMesh.setColorAt(i, this.itemColor);
    }
    if (count > 0) {
      this.itemMesh.instanceMatrix.needsUpdate = true;
      if (this.itemMesh.instanceColor) this.itemMesh.instanceColor.needsUpdate = true;
    }

    // Subtle heartbeat on selection bracket when selected tile exists
    if (this.selectedTile && this.sim.getTile(this.selectedTile.x, this.selectedTile.y)?.structure) {
      this.selectionBracket.visible = true;
      this.selectionBracket.position.set(tileToWorldX(this.selectedTile.x), 0, tileToWorldZ(this.selectedTile.y));
      const pulse = 1 + Math.sin(this.animTime * 4) * 0.025;
      this.selectionBracket.scale.set(pulse, 1, pulse);
    } else if (this.selectedTile) {
      this.selectedTile = null;
      this.selectionBracket.visible = false;
      this.callbacks.onSelectTile?.(null);
    }

    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  private pickTile(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, this.pickHit)) return null;
    return worldToTile(this.pickHit.x, this.pickHit.z);
  }

  private handlePointerMove(e: PointerEvent): void {
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.isOrbiting) {
      this.cameraRig.orbitBy(dx, dy);
      return;
    }
    if (this.isPanning) {
      this.cameraRig.panScreenPixels(dx, dy);
      return;
    }

    this.hoverTile = this.pickTile(e.clientX, e.clientY);
    this.updateGhostTransform();
  }

  private handlePointerDown(e: PointerEvent): void {
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;

    if (e.button === 1) {
      e.preventDefault();
      this.isPanning = true;
      return;
    }
    if (e.button === 2) {
      this.isOrbiting = true;
      return;
    }
    if (e.button === 0 && e.shiftKey) {
      this.isPanning = true;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    const moved = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);

    if (e.button === 1) {
      this.isPanning = false;
      return;
    }
    if (e.button === 2) {
      this.isOrbiting = false;
      if (moved < 6) {
        // Right-click cancels active build tool (or clears selection)
        if (this.activeTool !== 'SELECT') {
          this.setTool('SELECT');
          this.callbacks.onToolChange?.('SELECT');
        } else {
          this.selectedTile = null;
          this.selectionBracket.visible = false;
          this.updateSubstationOverlay();
          this.callbacks.onSelectTile?.(null);
        }
      }
      return;
    }

    if (this.isPanning) {
      this.isPanning = false;
      return;
    }

    if (e.button === 0 && moved < 6) {
      const coord = this.pickTile(e.clientX, e.clientY);
      if (!coord) return;

      if (this.activeTool === 'REMOVE') {
        if (this.sim.removeStructure(coord.x, coord.y)) {
          this.syncStructures();
          this.syncPowerLines(true);
          this.updateGhostTransform();
          this.callbacks.onRemove?.();
          this.callbacks.onStateChange?.();
        }
        return;
      }

      if (this.activeTool !== 'SELECT') {
        if (this.sim.placeStructure(this.activeTool, coord.x, coord.y, this.buildDir)) {
          this.syncStructures();
          this.syncPowerLines(true);
          this.updateGhostTransform();
          this.callbacks.onPlace?.();
          this.callbacks.onStateChange?.();
        }
        return;
      }

      // Select existing structure or clear selection on empty floor
      const tile = this.sim.getTile(coord.x, coord.y);
      if (tile?.structure) {
        this.selectedTile = coord;
        this.selectionBracket.position.set(tileToWorldX(coord.x), 0, tileToWorldZ(coord.y));
        this.selectionBracket.visible = true;
        this.updateSubstationOverlay();
        this.callbacks.onSelectTile?.(coord);
      } else {
        this.selectedTile = null;
        this.selectionBracket.visible = false;
        this.updateSubstationOverlay();
        this.callbacks.onSelectTile?.(null);
      }
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.cameraRig.zoomAtScreenPoint(e.deltaY, e.clientX, e.clientY, rect);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.keys.add(e.code);

    if (e.code === 'KeyQ') {
      this.cameraRig.rotateYawStep(-1);
    } else if (e.code === 'KeyE') {
      this.cameraRig.rotateYawStep(1);
    } else if (e.code === 'KeyR') {
      if (this.activeTool !== 'SELECT' && this.activeTool !== 'REMOVE') {
        this.buildDir = ((this.buildDir + 1) % 4) as Direction;
        this.updateGhostTransform();
      } else if (this.selectedTile) {
        if (this.sim.rotateStructure(this.selectedTile.x, this.selectedTile.y)) {
          this.syncStructures();
          this.callbacks.onStateChange?.();
        }
      }
    } else if (e.code === 'Escape') {
      if (this.activeTool !== 'SELECT') {
        this.setTool('SELECT');
        this.callbacks.onToolChange?.('SELECT');
      } else {
        this.selectedTile = null;
        this.selectionBracket.visible = false;
        this.updateSubstationOverlay();
        this.callbacks.onSelectTile?.(null);
      }
    } else if (e.code === 'KeyF') {
      this.cameraRig.reset();
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.sim.setSpeed(this.sim.speed === 0 ? 1 : 0);
      this.callbacks.onStateChange?.();
    } else if (e.shiftKey && e.code === 'Digit1') {
      this.sim.setSpeed(1);
      this.callbacks.onStateChange?.();
    } else if (e.shiftKey && e.code === 'Digit2') {
      this.sim.setSpeed(2);
      this.callbacks.onStateChange?.();
    } else if (e.shiftKey && e.code === 'Digit3') {
      this.sim.setSpeed(5);
      this.callbacks.onStateChange?.();
    } else if (e.key === '0') {
      this.setTool('SELECT');
      this.callbacks.onToolChange?.('SELECT');
    } else if (e.key === '1') {
      this.setTool('EXTRACTOR');
      this.callbacks.onToolChange?.('EXTRACTOR');
    } else if (e.key === '2') {
      this.setTool('CONVEYOR');
      this.callbacks.onToolChange?.('CONVEYOR');
    } else if (e.key === '3') {
      this.setTool('REFINERY');
      this.callbacks.onToolChange?.('REFINERY');
    } else if (e.key === '4') {
      this.setTool('REACTOR');
      this.callbacks.onToolChange?.('REACTOR');
    } else if (e.key === '5') {
      this.setTool('COOLER');
      this.callbacks.onToolChange?.('COOLER');
    } else if (e.key === '6') {
      this.setTool('SUBSTATION');
      this.callbacks.onToolChange?.('SUBSTATION');
    } else if (e.code === 'KeyX') {
      const next: BuildTool = this.activeTool === 'REMOVE' ? 'SELECT' : 'REMOVE';
      this.setTool(next);
      this.callbacks.onToolChange?.(next);
    } else if (e.code === 'KeyV') {
      this.cycleLensMode();
    } else if (e.code === 'F1') {
      e.preventDefault();
      this.setLensMode('STD');
    } else if (e.code === 'F2') {
      e.preventDefault();
      this.setLensMode('PWR');
    } else if (e.code === 'F3') {
      e.preventDefault();
      this.setLensMode('TEMP');
    } else if (e.code === 'F4') {
      e.preventDefault();
      this.setLensMode('FLOW');
    }
  }

  private handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.cameraRig.resize(w, h);
    this.renderer.setSize(w, h);
  }

  /** Helper exposing current build cost metadata (used by future HUD layer). */
  getToolCost(tool: BuildTool): number {
    if (tool === 'SELECT' || tool === 'REMOVE') return 0;
    return STRUCTURE_SPECS[tool].buildCost;
  }

  dispose(): void {
    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.onResizeBound);
    dom.removeEventListener('pointermove', this.onPointerMoveBound);
    dom.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    dom.removeEventListener('wheel', this.onWheelBound);
    dom.removeEventListener('contextmenu', this.onContextMenuBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);

    for (const vis of this.structureVisuals.values()) {
      disposeObject3D(vis.group);
    }
    this.structureVisuals.clear();

    disposeObject3D(this.envGroup);
    disposeObject3D(this.powerLinesGroup);
    disposeObject3D(this.gizmoGroup);
    disposeObject3D(this.ghostGroup);
    this.dataLens.dispose();
    this.itemMesh.geometry.dispose();
    (this.itemMesh.material as THREE.Material).dispose();
    this.sharedMats.dispose();
    this.ghostTintMat.dispose();
    this.ghostOutlineMat.dispose();

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
