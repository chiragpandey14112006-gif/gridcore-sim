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
import { createProceduralTextures, type ProceduralTextureSet } from './proceduralTextures';

export type LightingMood = 'DUSK' | 'DAY';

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
  onMoodChange?: (mood: LightingMood) => void;
  onHoverStatus?: (status: RenderHoverStatus | null) => void;
  onPlace?: () => void;
  onRemove?: () => void;
  onStateChange?: () => void;
}

interface PuffParticle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

interface PowerPulseBead {
  mesh: THREE.Mesh;
  curve: THREE.QuadraticBezierCurve3;
  phase: number;
  speed: number;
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

function computeBeltDragPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Array<{ x: number; y: number; dir: Direction }> {
  const out: Array<{ x: number; y: number; dir: Direction }> = [];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const sx = dx >= 0 ? 1 : -1;
  const sy = dy >= 0 ? 1 : -1;
  const horizDir: Direction = sx > 0 ? 1 : 3;
  const vertDir: Direction = sy > 0 ? 2 : 0;

  if (Math.abs(dx) >= Math.abs(dy)) {
    for (let x = x0; x !== x1 + sx; x += sx) {
      const dir = x === x1 && dy !== 0 ? vertDir : horizDir;
      out.push({ x, y: y0, dir });
    }
    for (let y = y0 + sy; y !== y1 + sy; y += sy) {
      out.push({ x: x1, y, dir: vertDir });
    }
  } else {
    for (let y = y0; y !== y1 + sy; y += sy) {
      const dir = y === y1 && dx !== 0 ? horizDir : vertDir;
      out.push({ x: x0, y, dir });
    }
    for (let x = x0 + sx; x !== x1 + sx; x += sx) {
      out.push({ x, y: y1, dir: horizDir });
    }
  }
  return out;
}

/**
 * Full-viewport raw Three.js renderer for `gridcore-sim` featuring procedural PBR textures,
 * baked IBL environment reflections, golden-hour dusk & daylight moods, basalt mesa scenery,
 * UV-scrolling conveyors, smoke/mist/spark particle VFX, energy cable pulses, drag-to-paint
 * conveyor routing, build pop-in juice, hover reticle, and 4 instant Data-Lens modes.
 */
export class WorldRenderer {
  private container: HTMLElement;
  private sim: SimEngine;
  private callbacks: WorldRendererCallbacks;

  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private cameraRig: CameraRig;
  private textures: ProceduralTextureSet;
  private sharedMats: SharedMaterials;
  private envRenderTarget: THREE.WebGLRenderTarget;

  // Lights
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private fog!: THREE.FogExp2;

  // Scene layers
  private envGroup = new THREE.Group();
  private structuresGroup = new THREE.Group();
  private powerLinesGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private gizmoGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private dataLens = new DataLensController();

  // Environment material refs for mood & lens switching
  private deckMat!: THREE.MeshStandardMaterial;
  private outerFloorMat!: THREE.MeshStandardMaterial;
  private gridMat!: THREE.LineBasicMaterial;
  private mesaMat!: THREE.MeshStandardMaterial;
  private ventGlowMats: THREE.MeshBasicMaterial[] = [];

  // Pools & state
  private structureVisuals = new Map<number, StructureVisual>();
  private popInTimers = new Map<number, number>(); // id -> age (0..0.24s)
  private oreItemMesh: THREE.InstancedMesh;
  private rodItemMesh: THREE.InstancedMesh;
  private itemDummy = new THREE.Object3D();
  private itemColor = new THREE.Color();
  private lastGridVersion = -1;
  private lastPowerLinkKey = '';
  private pulseBeads: PowerPulseBead[] = [];
  private beadGeo = new THREE.SphereGeometry(0.058, 8, 8);
  private beadMat = new THREE.MeshBasicMaterial({ color: 0xffe49e });

  // Active smoke / mist / burst VFX
  private puffParticles: PuffParticle[] = [];
  private debrisParticles: DebrisParticle[] = [];
  private debrisGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  private debrisAmberMat = new THREE.MeshBasicMaterial({ color: PALETTE.amber });
  private debrisSteelMat = new THREE.MeshBasicMaterial({ color: PALETTE.hullLight });
  private smokeSpawnTimer = 0;

  // Gizmos
  private selectionBracket!: THREE.Group;
  private hoverReticle!: THREE.Group;
  private substationRadiusGroup = new THREE.Group();
  private ghostOutline!: THREE.LineSegments;
  private ghostOutlineMat!: THREE.LineBasicMaterial;
  private ghostMeshWrap = new THREE.Group();
  private ghostBuiltTool: BuildTool | null = null;
  private ghostTintMat!: THREE.MeshBasicMaterial;
  private dragPreviewGroup = new THREE.Group();

  // Interactive tool state
  private activeTool: BuildTool = 'SELECT';
  private buildDir: Direction = 1;
  private mood: LightingMood = 'DUSK';
  private hoverTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;
  private isDraggingBelt = false;
  private dragStartTile: { x: number; y: number } | null = null;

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

    this.textures = createProceduralTextures();
    this.sharedMats = new SharedMaterials(this.textures);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x2a3646);
    this.fog = new THREE.FogExp2(0x2a3646, 0.011);
    this.scene.fog = this.fog;

    this.cameraRig = new CameraRig(w / h);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    // Bake crisp procedural IBL reflection cubemap so brushed steel, copper & ceramic gleam!
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x3a4a5e);
    const warmPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd29d, side: THREE.DoubleSide }),
    );
    warmPanel.position.set(10, 8, 10);
    warmPanel.lookAt(0, 0, 0);
    const coolPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 16),
      new THREE.MeshBasicMaterial({ color: 0x99ccff, side: THREE.DoubleSide }),
    );
    coolPanel.position.set(-12, 12, -10);
    coolPanel.lookAt(0, 0, 0);
    envScene.add(warmPanel, coolPanel);
    this.envRenderTarget = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    warmPanel.geometry.dispose();
    (warmPanel.material as THREE.Material).dispose();
    coolPanel.geometry.dispose();
    (coolPanel.material as THREE.Material).dispose();
    pmrem.dispose();

    // Rich golden-hour industrial lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xaad0f5, 0x4d4136, 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffd7a3, 2.55);
    this.sunLight.position.set(20, 24, 16);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 78;
    const frustum = 20;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x88bef0, 0.65);
    this.rimLight.position.set(-18, 12, -18);
    this.scene.add(this.rimLight);

    this.scene.add(this.envGroup);
    this.scene.add(this.dataLens.group);
    this.scene.add(this.structuresGroup);
    this.scene.add(this.powerLinesGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.gizmoGroup);
    this.scene.add(this.ghostGroup);
    this.ghostGroup.add(this.dragPreviewGroup);

    // Dual InstancedMesh cargo pools (2 draw calls total for up to 1024 moving packets!)
    const oreGeo = new THREE.DodecahedronGeometry(0.145, 0);
    const oreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.36,
      metalness: 0.52,
    });
    this.oreItemMesh = new THREE.InstancedMesh(oreGeo, oreMat, MAX_ITEM_INSTANCES);
    this.oreItemMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.oreItemMesh.castShadow = true;
    this.oreItemMesh.receiveShadow = true;
    this.oreItemMesh.count = 0;
    this.scene.add(this.oreItemMesh);

    const rodGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.38, 10);
    rodGeo.rotateX(Math.PI / 2);
    const rodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x104c66,
      emissiveIntensity: 0.65,
      roughness: 0.22,
      metalness: 0.45,
    });
    this.rodItemMesh = new THREE.InstancedMesh(rodGeo, rodMat, MAX_ITEM_INSTANCES);
    this.rodItemMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rodItemMesh.castShadow = true;
    this.rodItemMesh.receiveShadow = true;
    this.rodItemMesh.count = 0;
    this.scene.add(this.rodItemMesh);

    this.buildEnvironment();
    this.buildGizmos();
    this.applyMoodColors();
    this.syncStructures(true);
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

  private applyMoodColors(): void {
    const isDay = this.mood === 'DAY';
    const isLens = this.dataLens.getMode() !== 'STD';

    if (isLens) {
      this.scene.background = new THREE.Color(0x1b1f25);
      this.fog.color.setHex(0x1b1f25);
      this.fog.density = 0.008;
      this.sunLight.intensity = 1.6;
      this.sunLight.color.setHex(0xffffff);
      this.hemiLight.intensity = 0.95;
      this.hemiLight.color.setHex(0xe5eaf0);
      this.hemiLight.groundColor.setHex(0x282d33);
      return;
    }

    if (isDay) {
      this.scene.background = new THREE.Color(0x8fa7bc);
      this.fog.color.setHex(0x8fa7bc);
      this.fog.density = 0.009;
      this.deckMat.color.setHex(0xb8c0c8);
      this.outerFloorMat.color.setHex(0x7c867f);
      this.gridMat.color.setHex(0x525c68);
      this.mesaMat.color.setHex(0x6e6a63);
      this.sunLight.color.setHex(0xfff6e8);
      this.sunLight.intensity = 2.45;
      this.hemiLight.color.setHex(0xdceeff);
      this.hemiLight.groundColor.setHex(0x787066);
      this.hemiLight.intensity = 1.1;
      this.rimLight.intensity = 0.4;
      this.renderer.toneMappingExposure = 1.04;
    } else {
      // Rich Golden-Hour Industrial Dusk
      this.scene.background = new THREE.Color(0x293545);
      this.fog.color.setHex(0x293545);
      this.fog.density = 0.011;
      this.deckMat.color.setHex(0x8b95a2);
      this.outerFloorMat.color.setHex(0x3a3d42);
      this.gridMat.color.setHex(0x232932);
      this.mesaMat.color.setHex(0x4a433e);
      this.sunLight.color.setHex(0xffd29b);
      this.sunLight.intensity = 2.65;
      this.hemiLight.color.setHex(0xa6ccf2);
      this.hemiLight.groundColor.setHex(0x4d3f33);
      this.hemiLight.intensity = 0.92;
      this.rimLight.intensity = 0.65;
      this.renderer.toneMappingExposure = 1.14;
    }
  }

  setMood(mood: LightingMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    this.applyMoodColors();
    this.callbacks.onMoodChange?.(mood);
  }

  toggleMood(): void {
    this.setMood(this.mood === 'DUSK' ? 'DAY' : 'DUSK');
  }

  setTool(tool: BuildTool): void {
    this.activeTool = tool;
    this.isDraggingBelt = false;
    this.dragStartTile = null;
    this.clearGroup(this.dragPreviewGroup);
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
    this.syncStructures(false);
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
      mesaMat: this.mesaMat,
      restoreEnv: () => this.applyMoodColors(),
    });
    this.applyMoodColors();
    this.syncPowerLines(true);
    this.callbacks.onLensChange?.(mode);
  }

  cycleLensMode(): void {
    const order: LensMode[] = ['STD', 'PWR', 'TEMP', 'FLOW'];
    const next = order[(order.indexOf(this.dataLens.getMode()) + 1) % order.length];
    this.setLensMode(next);
  }

  private buildEnvironment(): void {
    // Textured weathered industrial yard surrounding terrain
    this.outerFloorMat = new THREE.MeshStandardMaterial({
      color: 0x3a3d42,
      roughness: 0.96,
      metalness: 0.04,
      bumpMap: this.textures.deckBump,
      bumpScale: 0.02,
    });
    const outerFloor = new THREE.Mesh(new THREE.PlaneGeometry(210, 210), this.outerFloorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.22;
    outerFloor.receiveShadow = true;
    this.envGroup.add(outerFloor);

    // Main 32x32 machined concrete slab with procedural albedo, bump, and roughness PBR maps!
    this.deckMat = new THREE.MeshStandardMaterial({
      color: 0x8b95a2,
      map: this.textures.deckMap,
      bumpMap: this.textures.deckBump,
      bumpScale: 0.025,
      roughnessMap: this.textures.deckRough,
      roughness: 0.88,
      metalness: 0.08,
    });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(GRID_WIDTH + 0.5, 0.24, GRID_HEIGHT + 0.5), this.deckMat);
    deck.position.y = -0.12;
    deck.receiveShadow = true;
    this.envGroup.add(deck);

    // Hazard-striped perimeter retaining curb along the deck rim
    const curb = new THREE.Mesh(
      new THREE.BoxGeometry(GRID_WIDTH + 0.72, 0.12, GRID_HEIGHT + 0.72),
      this.sharedMats.hullDark,
    );
    curb.position.y = -0.18;
    curb.receiveShadow = true;
    this.envGroup.add(curb);

    // Subtle crisp grid lines
    const grid = new THREE.GridHelper(GRID_WIDTH, GRID_WIDTH, 0x232932, 0x232932);
    grid.position.y = 0.005;
    const rawGridMat = Array.isArray(grid.material) ? grid.material[0] : grid.material;
    this.gridMat = rawGridMat as THREE.LineBasicMaterial;
    this.gridMat.transparent = true;
    this.gridMat.opacity = 0.45;
    this.envGroup.add(grid);

    // Distant stepped basalt mesas & rocky ridges framing the industrial plateau
    this.mesaMat = new THREE.MeshStandardMaterial({
      color: 0x4a433e,
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
    });
    const mesaGeo = new THREE.CylinderGeometry(0.65, 1.1, 1.0, 6);
    const mesaCount = 38;
    const mesaInst = new THREE.InstancedMesh(mesaGeo, this.mesaMat, mesaCount);
    mesaInst.receiveShadow = true;
    const d = new THREE.Object3D();
    for (let i = 0; i < mesaCount; i++) {
      const ang = (i / mesaCount) * Math.PI * 2 + ((i * 11) % 7) * 0.05;
      const rad = 26 + ((i * 13) % 18);
      const sx = 3.2 + ((i * 7) % 6) * 1.1;
      const sy = 1.6 + ((i * 17) % 5) * 1.15;
      const sz = 2.8 + ((i * 5) % 5) * 1.0;
      d.position.set(Math.cos(ang) * rad, sy / 2 - 0.25, Math.sin(ang) * rad);
      d.rotation.set(0, i * 0.6, 0);
      d.scale.set(sx, sy, sz);
      d.updateMatrix();
      mesaInst.setMatrixAt(i, d.matrix);
    }
    mesaInst.instanceMatrix.needsUpdate = true;
    this.envGroup.add(mesaInst);

    // Industrial yard floodlight stanchions on the 4 corners of the sector deck
    const poleMat = this.sharedMats.titanium;
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe8b5 });
    for (const [cx, cz] of [[-16.1, -16.1], [16.1, -16.1], [-16.1, 16.1], [16.1, 16.1]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 3.2, 6), poleMat);
      pole.position.set(cx, 1.6, cz);
      pole.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.42), lampMat);
      head.position.set(cx, 3.24, cz);
      this.envGroup.add(pole, head);
    }

    // Rich colorful mineral ore vein outcrops (amber-gold & burnished copper crystals!)
    const oreTiles = this.sim.tiles.filter((t) => t.terrain === 'ORE_VEIN');
    if (oreTiles.length > 0) {
      const rockGeo = new THREE.DodecahedronGeometry(0.16, 0);
      const rockMat = new THREE.MeshStandardMaterial({ color: 0x574636, roughness: 0.85, metalness: 0.2 });
      const seamGeo = new THREE.OctahedronGeometry(0.095, 0);
      const seamMat = new THREE.MeshStandardMaterial({
        color: 0xf5a623,
        emissive: 0x6b3500,
        emissiveIntensity: 0.45,
        roughness: 0.24,
        metalness: 0.78,
      });

      const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, oreTiles.length * 4);
      const seamInst = new THREE.InstancedMesh(seamGeo, seamMat, oreTiles.length * 3);
      rockInst.receiveShadow = true;
      rockInst.castShadow = true;
      seamInst.castShadow = true;

      let ri = 0;
      let si = 0;
      for (const t of oreTiles) {
        const wx = tileToWorldX(t.x);
        const wz = tileToWorldZ(t.y);
        for (let k = 0; k < 4; k++) {
          const seed = (t.x * 31 + t.y * 17 + k * 13) % 100;
          const ox = ((seed % 11) / 10 - 0.5) * 0.62;
          const oz = (((seed * 7) % 11) / 10 - 0.5) * 0.62;
          d.position.set(wx + ox, 0.05, wz + oz);
          d.rotation.set(seed * 0.1, seed * 0.3, 0);
          d.scale.set(0.85 + (k % 3) * 0.25, 0.58 + (k % 2) * 0.22, 0.85 + ((k + 1) % 3) * 0.2);
          d.updateMatrix();
          rockInst.setMatrixAt(ri++, d.matrix);
        }
        for (let k = 0; k < 3; k++) {
          const seed = (t.x * 19 + t.y * 29 + k * 7) % 100;
          const ox = ((seed % 9) / 8 - 0.5) * 0.52;
          const oz = (((seed * 5) % 9) / 8 - 0.5) * 0.52;
          d.position.set(wx + ox, 0.1, wz + oz);
          d.rotation.set(0.4, seed * 0.4, 0.2);
          d.scale.setScalar(0.95 + (k % 2) * 0.4);
          d.updateMatrix();
          seamInst.setMatrixAt(si++, d.matrix);
        }
      }
      rockInst.instanceMatrix.needsUpdate = true;
      seamInst.instanceMatrix.needsUpdate = true;
      this.envGroup.add(rockInst, seamInst);
    }

    // Glowing recessed cyan geothermal coolant vents
    const ventTiles = this.sim.tiles.filter((t) => t.terrain === 'COOLANT_VENT');
    const ventRingGeo = new THREE.RingGeometry(0.24, 0.38, 8);
    ventRingGeo.rotateX(-Math.PI / 2);
    const ventRingMat = new THREE.MeshStandardMaterial({ color: 0x3b6c88, roughness: 0.35, metalness: 0.65 });
    const ventCoreGeo = new THREE.CircleGeometry(0.21, 8);
    ventCoreGeo.rotateX(-Math.PI / 2);

    for (const t of ventTiles) {
      const wx = tileToWorldX(t.x);
      const wz = tileToWorldZ(t.y);
      const glowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
      this.ventGlowMats.push(glowMat);
      const ring = new THREE.Mesh(ventRingGeo, ventRingMat);
      ring.position.set(wx, 0.012, wz);
      const core = new THREE.Mesh(ventCoreGeo, glowMat);
      core.position.set(wx, 0.01, wz);
      this.envGroup.add(ring, core);
    }
  }

  private makeCornerBracket(colorHex: number, arm: number, thick: number, h: number): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, depthTest: false });
    const half = 0.5;
    for (const [cx, cz, sx, sz] of [[-half, -half, 1, 1], [half, -half, -1, 1], [-half, half, 1, -1], [half, half, -1, -1]] as Array<[number, number, number, number]>) {
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(arm, 0.02, thick), mat);
      b1.position.set(cx + sx * (arm / 2), h, cz);
      b1.renderOrder = 10;
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(thick, 0.02, arm), mat);
      b2.position.set(cx, h, cz + sz * (arm / 2));
      b2.renderOrder = 10;
      g.add(b1, b2);
    }
    g.visible = false;
    return g;
  }

  private buildGizmos(): void {
    this.selectionBracket = this.makeCornerBracket(PALETTE.amber, 0.24, 0.04, 0.035);
    this.gizmoGroup.add(this.selectionBracket);

    // Interactive subtle hover reticle in SELECT mode
    this.hoverReticle = this.makeCornerBracket(PALETTE.cyan, 0.16, 0.025, 0.028);
    this.gizmoGroup.add(this.hoverReticle);

    // Substation Chebyshev 5-tile coverage radius outline (11x11 square)
    const span = SUBSTATION_RADIUS * 2 + 1;
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: 0.09, depthWrite: false }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.y = 0.016;
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(span, 0.02, span)),
      new THREE.LineBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: 0.85 }),
    );
    outline.position.y = 0.024;
    this.substationRadiusGroup.add(fill, outline);
    this.substationRadiusGroup.visible = false;
    this.gizmoGroup.add(this.substationRadiusGroup);

    this.ghostTintMat = new THREE.MeshBasicMaterial({
      color: PALETTE.validGreen,
      transparent: true,
      opacity: 0.45,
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

  private clearGroup(g: THREE.Group): void {
    while (g.children.length > 0) {
      const child = g.children.pop()!;
      disposeObject3D(child);
    }
  }

  private rebuildGhostMesh(): void {
    if (this.ghostBuiltTool === this.activeTool) return;
    this.ghostBuiltTool = this.activeTool;
    this.clearGroup(this.ghostMeshWrap);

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
      this.clearGroup(this.dragPreviewGroup);
      if (this.activeTool === 'SELECT' && this.hoverTile) {
        const hasStruct = Boolean(this.sim.getTile(this.hoverTile.x, this.hoverTile.y)?.structure);
        if (hasStruct) {
          this.hoverReticle.position.set(tileToWorldX(this.hoverTile.x), 0, tileToWorldZ(this.hoverTile.y));
          this.hoverReticle.visible = true;
        } else {
          this.hoverReticle.visible = false;
        }
      } else {
        this.hoverReticle.visible = false;
      }
      this.updateSubstationOverlay();
      this.callbacks.onHoverStatus?.(null);
      return;
    }

    this.hoverReticle.visible = false;

    // Multi-tile live drag preview for Conveyor chains
    this.clearGroup(this.dragPreviewGroup);
    if (this.isDraggingBelt && this.activeTool === 'CONVEYOR' && this.dragStartTile) {
      const path = computeBeltDragPath(this.dragStartTile.x, this.dragStartTile.y, this.hoverTile.x, this.hoverTile.y);
      let validCount = 0;
      for (const step of path) {
        const ok = this.sim.canPlace('CONVEYOR', step.x, step.y).valid;
        if (ok) validCount++;
        const col = ok ? PALETTE.validGreen : PALETTE.faultRed;
        const pad = new THREE.Mesh(
          new THREE.BoxGeometry(0.86, 0.14, 0.86),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.44, depthWrite: false }),
        );
        pad.position.set(tileToWorldX(step.x), 0.08, tileToWorldZ(step.y));
        this.dragPreviewGroup.add(pad);
      }
      this.ghostGroup.visible = true;
      this.ghostMeshWrap.visible = false;
      this.ghostOutline.visible = false;
      this.callbacks.onHoverStatus?.({
        x: this.hoverTile.x,
        y: this.hoverTile.y,
        valid: validCount > 0,
        reason: validCount > 0 ? '' : 'PATH BLOCKED',
        cost: validCount * STRUCTURE_SPECS.CONVEYOR.buildCost,
      });
      return;
    }

    this.ghostMeshWrap.visible = true;
    this.ghostOutline.visible = true;
    const { x, y } = this.hoverTile;
    this.ghostGroup.position.set(tileToWorldX(x), 0, tileToWorldZ(y));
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

  private spawnPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    life: number,
    startScale: number,
    endScale: number,
    baseOpacity: number,
  ): void {
    if (this.puffParticles.length >= 140) return;
    const mat = new THREE.SpriteMaterial({
      map: this.textures.puffMap,
      color: colorHex,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(startScale);
    this.fxGroup.add(sprite);
    this.puffParticles.push({ sprite, vx, vy, vz, age: 0, life, startScale, endScale, baseOpacity });
  }

  private spawnBuildBurst(wx: number, wz: number): void {
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      this.spawnPuff(wx + Math.cos(ang) * 0.25, 0.16, wz + Math.sin(ang) * 0.25, Math.cos(ang) * 1.1, 0.45, Math.sin(ang) * 1.1, 0xd8cbb8, 0.48, 0.25, 0.65, 0.42);
    }
  }

  private spawnDemolishBurst(wx: number, wz: number): void {
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const mat = i % 2 === 0 ? this.debrisAmberMat : this.debrisSteelMat;
      const mesh = new THREE.Mesh(this.debrisGeo, mat);
      mesh.position.set(wx, 0.35, wz);
      this.fxGroup.add(mesh);
      this.debrisParticles.push({
        mesh,
        vx: Math.cos(ang) * (1.2 + (i % 3) * 0.4),
        vy: 2.2 + (i % 2) * 1.1,
        vz: Math.sin(ang) * (1.2 + (i % 3) * 0.4),
        age: 0,
        life: 0.65,
      });
    }
    this.spawnBuildBurst(wx, wz);
  }

  private syncStructures(isInitial = false): void {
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
        if (!isInitial) {
          this.popInTimers.set(s.id, 0);
          vis.group.scale.setScalar(0.25);
        }
      }
      vis.group.position.set(tileToWorldX(s.x), 0, tileToWorldZ(s.y));
      vis.group.rotation.y = directionToYaw(s.direction);
    }

    for (const [id, vis] of this.structureVisuals) {
      if (!liveIds.has(id)) {
        this.structuresGroup.remove(vis.group);
        disposeObject3D(vis.group);
        this.structureVisuals.delete(id);
        this.popInTimers.delete(id);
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

    this.pulseBeads = [];
    while (this.powerLinesGroup.children.length > 0) {
      const child = this.powerLinesGroup.children.pop()!;
      if (child instanceof THREE.Mesh && child.geometry !== this.beadGeo) {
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
          : 0xe6a638;
    this.beadMat.color.setHex(this.sim.powerState.blackout ? PALETTE.faultRed : 0xfff0b8);
    const cableRadius = isPwrLens ? 0.03 + Math.min(0.022, (loadPct / 100) * 0.02) : 0.022;
    const cableMat = new THREE.MeshBasicMaterial({
      color: lineColor,
      transparent: true,
      opacity: lens === 'TEMP' || lens === 'FLOW' ? 0.25 : isPwrLens ? 0.96 : 0.86,
    });

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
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
      mid.y -= Math.min(0.85, Math.max(0.22, dist * 0.12));

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, cableRadius, 5, false), cableMat);
      this.powerLinesGroup.add(tube);

      // Animated live energy pulse bead traveling along every power cable
      const bead = new THREE.Mesh(this.beadGeo, this.beadMat);
      this.powerLinesGroup.add(bead);
      this.pulseBeads.push({
        mesh: bead,
        curve,
        phase: (i * 0.37) % 1,
        speed: 0.35 + (loadPct / 100) * 0.45,
      });
    }
  }

  /** Renders one visual frame using normalized interpolation factor `alpha` in [0..1]. */
  render(alpha: number, frameDt: number): void {
    this.animTime += frameDt;

    if (this.sim.gridVersion !== this.lastGridVersion) {
      this.syncStructures(false);
      this.syncPowerLines(true);
      this.updateGhostTransform();
    } else {
      this.syncPowerLines(false);
    }

    // Smooth camera pan & inertia update
    const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const right = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    this.cameraRig.panWorldKeys(fwd, right, frameDt);
    this.cameraRig.update(frameDt);

    // UV-scroll ribbed conveyor tread texture synced to simulation speed & grid power!
    const beltScroll = frameDt * (this.sim.speed > 0 ? this.sim.speed * Math.max(0.1, this.sim.powerState.globalPowerRatio) * 1.05 : 0);
    this.textures.beltMap.offset.y = (this.textures.beltMap.offset.y + beltScroll) % 1;
    this.textures.beltBump.offset.y = this.textures.beltMap.offset.y;

    // Gentle cyan shimmer on geothermal coolant vents
    const ventPulse = 0.52 + 0.25 * Math.sin(this.animTime * 2.2);
    for (const m of this.ventGlowMats) m.opacity = ventPulse;

    // Animate energy pulse beads zipping along overhead cables
    for (const pb of this.pulseBeads) {
      const flowSpeed = this.sim.powerState.blackout ? 0 : pb.speed * Math.max(0.4, Math.min(2.4, this.sim.speed || 0));
      pb.phase = (pb.phase + frameDt * flowSpeed) % 1;
      pb.mesh.visible = this.dataLens.getMode() === 'STD' || this.dataLens.getMode() === 'PWR';
      pb.curve.getPoint(pb.phase, pb.mesh.position);
    }

    // Spring pop-in scale animation on newly placed structures
    for (const [id, age] of this.popInTimers) {
      const vis = this.structureVisuals.get(id);
      if (!vis) {
        this.popInTimers.delete(id);
        continue;
      }
      const next = age + frameDt;
      const u = Math.min(1, next / 0.24);
      // Elastic overshoot settle (0.25 -> 1.08 -> 1.0)
      const s = u < 0.7 ? 0.25 + (u / 0.7) * 0.83 : 1.08 - ((u - 0.7) / 0.3) * 0.08;
      vis.group.scale.setScalar(s);
      if (u >= 1) {
        vis.group.scale.setScalar(1);
        this.popInTimers.delete(id);
      } else {
        this.popInTimers.set(id, next);
      }
    }

    // Animate structure mechanisms + emit smoke/mist/spark puffs while active!
    this.smokeSpawnTimer += frameDt;
    const emitPuffs = this.smokeSpawnTimer >= 0.26 && this.sim.speed > 0 && this.dataLens.getMode() !== 'FLOW';
    if (emitPuffs) this.smokeSpawnTimer = 0;

    for (let i = 0; i < this.sim.tiles.length; i++) {
      const tile = this.sim.tiles[i];
      const s = tile.structure;
      if (!s) continue;
      const vis = this.structureVisuals.get(s.id);
      if (!vis) continue;

      if (vis.drill) {
        vis.drill.rotation.y += frameDt * (s.workload > 0.01 ? 5.6 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.turbine) {
        vis.turbine.rotation.y += frameDt * (s.workload > 0.01 ? 4.2 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.fan) {
        vis.fan.rotation.y += frameDt * (s.workload > 0.01 ? 9.2 * s.workload * Math.max(0.5, this.sim.speed || 0) : 0);
      }
      if (vis.coreLight) {
        const active = s.enabled && !s.thermalShutdown && s.fuelTicksRemaining > 0 && !this.sim.powerState.blackout;
        vis.coreLight.color.setHex(tile.overheated ? PALETTE.faultRed : 0x38bdf8);
        vis.coreLight.intensity = active ? (tile.overheated ? 2.6 : 1.7 + 0.35 * Math.sin(this.animTime * 4)) : 0.15;
      }
      if (vis.statusMat) {
        const pulse = 0.5 + 0.5 * Math.sin(this.animTime * 5.2 + s.id);
        if (s.thermalShutdown || tile.overheated) {
          vis.statusMat.color.setHex(pulse > 0.4 ? PALETTE.faultRed : 0x7f1d1d);
        } else if (!s.enabled || (s.powerRatio <= 0.01 && s.type !== 'REACTOR')) {
          vis.statusMat.color.setHex(0x28303b);
        } else if (s.stalled) {
          vis.statusMat.color.setHex(pulse > 0.45 ? PALETTE.amber : 0x6b450b);
        } else {
          vis.statusMat.color.setHex(s.type === 'COOLER' ? PALETTE.cyan : PALETTE.amber);
        }
      }

      // Billowing smoke/steam from Refineries, cool mist from Coolers, mineral dust from Extractors
      if (emitPuffs && s.workload > 0.05 && this.dataLens.getMode() === 'STD') {
        const wx = tileToWorldX(s.x);
        const wz = tileToWorldZ(s.y);
        if (vis.smokeAnchors.length > 0) {
          for (const a of vis.smokeAnchors) {
            this.spawnPuff(wx + a.x, a.y, wz + a.z, 0.28, 0.72, -0.14, 0xd4dbe3, 2.2, 0.22, 0.78, 0.32);
          }
        }
        if (vis.mistAnchor) {
          this.spawnPuff(wx + vis.mistAnchor.x, vis.mistAnchor.y, wz + vis.mistAnchor.z, 0.08, 0.55, 0.04, 0x99e2ff, 1.4, 0.28, 0.68, 0.24);
        }
        if (vis.drillSparkAnchor && ((Math.floor(this.animTime * 10) + s.id) % 3 === 0)) {
          this.spawnPuff(wx + vis.drillSparkAnchor.x, vis.drillSparkAnchor.y, wz + vis.drillSparkAnchor.z, (Math.sin(this.animTime * 17) * 0.4), 0.35, (Math.cos(this.animTime * 13) * 0.4), 0xf59e0b, 0.55, 0.14, 0.34, 0.45);
        }
      }
    }

    // Update puff particles
    for (let i = this.puffParticles.length - 1; i >= 0; i--) {
      const p = this.puffParticles[i];
      p.age += frameDt;
      if (p.age >= p.life) {
        this.fxGroup.remove(p.sprite);
        p.sprite.material.dispose();
        this.puffParticles.splice(i, 1);
        continue;
      }
      const u = p.age / p.life;
      p.sprite.position.x += p.vx * frameDt;
      p.sprite.position.y += p.vy * frameDt;
      p.sprite.position.z += p.vz * frameDt;
      const sc = p.startScale + (p.endScale - p.startScale) * u;
      p.sprite.scale.setScalar(sc);
      p.sprite.material.opacity = p.baseOpacity * (1 - u);
    }

    // Update demolish debris sparks with gravity bounce
    for (let i = this.debrisParticles.length - 1; i >= 0; i--) {
      const db = this.debrisParticles[i];
      db.age += frameDt;
      if (db.age >= db.life) {
        this.fxGroup.remove(db.mesh);
        this.debrisParticles.splice(i, 1);
        continue;
      }
      db.vy -= 9.5 * frameDt;
      db.mesh.position.x += db.vx * frameDt;
      db.mesh.position.y = Math.max(0.05, db.mesh.position.y + db.vy * frameDt);
      db.mesh.position.z += db.vz * frameDt;
      db.mesh.rotation.x += frameDt * 8;
      db.mesh.rotation.y += frameDt * 6;
    }

    // Update Data-Lens overlay + always-on diegetic overheat beacons & shimmer particles
    this.dataLens.update(this.sim, this.structureVisuals, frameDt);

    // Smoothly interpolate all resource packets into dual InstancedMeshes (ore chunks vs fuel capsules!)
    let oreCount = 0;
    let rodCount = 0;
    const total = Math.min(this.sim.items.length, MAX_ITEM_INSTANCES);
    for (let i = 0; i < total; i++) {
      const it = this.sim.items[i];
      const tile = this.sim.tiles[tileIndex(it.tileX, it.tileY)];
      const exitDir = tile.structure ? tile.structure.direction : oppositeDir(it.entryDir);
      const curr = itemWorldPos(it, exitDir);
      const ix = it.prevX + (curr.x - it.prevX) * alpha;
      const iz = it.prevY + (curr.y - it.prevY) * alpha;

      this.itemDummy.position.set(tileToWorldX(ix), 0.19, tileToWorldZ(iz));
      this.itemDummy.rotation.set(0, directionToYaw(exitDir), 0);
      this.itemDummy.scale.setScalar(1);
      this.itemDummy.updateMatrix();

      if (it.type === 'ORE') {
        this.oreItemMesh.setMatrixAt(oreCount, this.itemDummy.matrix);
        this.itemColor.setHex(it.stalled ? 0xd97706 : 0xf7b02e);
        this.oreItemMesh.setColorAt(oreCount, this.itemColor);
        oreCount++;
      } else {
        this.rodItemMesh.setMatrixAt(rodCount, this.itemDummy.matrix);
        this.itemColor.setHex(it.type === 'COOLANT' ? PALETTE.validGreen : 0x56d8ff);
        this.rodItemMesh.setColorAt(rodCount, this.itemColor);
        rodCount++;
      }
    }
    this.oreItemMesh.count = oreCount;
    this.rodItemMesh.count = rodCount;
    if (oreCount > 0) {
      this.oreItemMesh.instanceMatrix.needsUpdate = true;
      if (this.oreItemMesh.instanceColor) this.oreItemMesh.instanceColor.needsUpdate = true;
    }
    if (rodCount > 0) {
      this.rodItemMesh.instanceMatrix.needsUpdate = true;
      if (this.rodItemMesh.instanceColor) this.rodItemMesh.instanceColor.needsUpdate = true;
    }

    // Subtle heartbeat on selection bracket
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
      return;
    }
    if (e.button === 0 && this.activeTool === 'CONVEYOR') {
      const coord = this.pickTile(e.clientX, e.clientY);
      if (coord) {
        this.isDraggingBelt = true;
        this.dragStartTile = coord;
        this.hoverTile = coord;
        this.updateGhostTransform();
      }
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
        if (this.activeTool !== 'SELECT') {
          this.setTool('SELECT');
          this.callbacks.onToolChange?.('SELECT');
        } else {
          this.clearSelection();
        }
      }
      return;
    }

    if (this.isPanning) {
      this.isPanning = false;
      return;
    }

    if (e.button === 0 && this.isDraggingBelt && this.dragStartTile && this.activeTool === 'CONVEYOR') {
      const endCoord = this.pickTile(e.clientX, e.clientY) ?? this.dragStartTile;
      const path = computeBeltDragPath(this.dragStartTile.x, this.dragStartTile.y, endCoord.x, endCoord.y);
      let placedAny = false;
      for (const step of path) {
        const useDir = path.length === 1 ? this.buildDir : step.dir;
        if (this.sim.placeStructure('CONVEYOR', step.x, step.y, useDir)) {
          placedAny = true;
          this.spawnBuildBurst(tileToWorldX(step.x), tileToWorldZ(step.y));
        }
      }
      this.isDraggingBelt = false;
      this.dragStartTile = null;
      this.clearGroup(this.dragPreviewGroup);
      if (placedAny) {
        this.syncStructures(false);
        this.syncPowerLines(true);
        this.callbacks.onPlace?.();
        this.callbacks.onStateChange?.();
      }
      this.updateGhostTransform();
      return;
    }

    if (e.button === 0 && moved < 6) {
      const coord = this.pickTile(e.clientX, e.clientY);
      if (!coord) return;

      if (this.activeTool === 'REMOVE') {
        if (this.sim.removeStructure(coord.x, coord.y)) {
          this.spawnDemolishBurst(tileToWorldX(coord.x), tileToWorldZ(coord.y));
          this.syncStructures(false);
          this.syncPowerLines(true);
          this.updateGhostTransform();
          this.callbacks.onRemove?.();
          this.callbacks.onStateChange?.();
        }
        return;
      }

      if (this.activeTool !== 'SELECT') {
        if (this.sim.placeStructure(this.activeTool, coord.x, coord.y, this.buildDir)) {
          this.spawnBuildBurst(tileToWorldX(coord.x), tileToWorldZ(coord.y));
          this.syncStructures(false);
          this.syncPowerLines(true);
          this.updateGhostTransform();
          this.callbacks.onPlace?.();
          this.callbacks.onStateChange?.();
        }
        return;
      }

      const tile = this.sim.getTile(coord.x, coord.y);
      if (tile?.structure) {
        this.selectedTile = coord;
        this.selectionBracket.position.set(tileToWorldX(coord.x), 0, tileToWorldZ(coord.y));
        this.selectionBracket.visible = true;
        this.updateSubstationOverlay();
        this.callbacks.onSelectTile?.(coord);
      } else {
        this.clearSelection();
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
    } else if (e.code === 'KeyL') {
      this.toggleMood();
    } else if (e.code === 'KeyR') {
      if (this.activeTool !== 'SELECT' && this.activeTool !== 'REMOVE') {
        this.buildDir = ((this.buildDir + 1) % 4) as Direction;
        this.updateGhostTransform();
      } else if (this.selectedTile) {
        if (this.sim.rotateStructure(this.selectedTile.x, this.selectedTile.y)) {
          this.syncStructures(false);
          this.callbacks.onStateChange?.();
        }
      }
    } else if (e.code === 'Escape') {
      if (this.activeTool !== 'SELECT') {
        this.setTool('SELECT');
        this.callbacks.onToolChange?.('SELECT');
      } else {
        this.clearSelection();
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

    for (const vis of this.structureVisuals.values()) disposeObject3D(vis.group);
    this.structureVisuals.clear();

    for (const p of this.puffParticles) p.sprite.material.dispose();
    this.puffParticles = [];

    disposeObject3D(this.envGroup);
    disposeObject3D(this.powerLinesGroup);
    disposeObject3D(this.gizmoGroup);
    disposeObject3D(this.ghostGroup);
    this.dataLens.dispose();
    this.oreItemMesh.geometry.dispose();
    (this.oreItemMesh.material as THREE.Material).dispose();
    this.rodItemMesh.geometry.dispose();
    (this.rodItemMesh.material as THREE.Material).dispose();
    this.beadGeo.dispose();
    this.beadMat.dispose();
    this.debrisGeo.dispose();
    this.debrisAmberMat.dispose();
    this.debrisSteelMat.dispose();
    this.sharedMats.dispose();
    this.textures.dispose();
    this.envRenderTarget.dispose();
    this.ghostTintMat.dispose();
    this.ghostOutlineMat.dispose();

    this.renderer.dispose();
    if (dom.parentNode === this.container) this.container.removeChild(dom);
  }
}
