import * as THREE from 'three';

export interface ProceduralTextureSet {
  deckMap: THREE.CanvasTexture;
  deckBump: THREE.CanvasTexture;
  deckRough: THREE.CanvasTexture;
  steelBump: THREE.CanvasTexture;
  hazardMap: THREE.CanvasTexture;
  beltMap: THREE.CanvasTexture;
  beltBump: THREE.CanvasTexture;
  puffMap: THREE.CanvasTexture;
  skyMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generates crisp zero-dependency procedural PBR CanvasTextures for concrete/basalt deck,
 * brushed steel, hazard safety stripes, UV-scrolling conveyor treads, soft smoke puffs,
 * and an atmospheric sky gradient dome.
 */
export function createProceduralTextures(): ProceduralTextureSet {
  // 1. Industrial weathered concrete/slate deck tile (seamless 512x512, repeats 8x8 -> 4x4 tiles per slab)
  const [deckC, deckCtx] = makeCanvas(512, 512);
  const [deckBumpC, deckBumpCtx] = makeCanvas(512, 512);
  const [deckRoughC, deckRoughCtx] = makeCanvas(512, 512);

  deckCtx.fillStyle = '#5a616b';
  deckCtx.fillRect(0, 0, 512, 512);
  deckBumpCtx.fillStyle = '#808080';
  deckBumpCtx.fillRect(0, 0, 512, 512);
  deckRoughCtx.fillStyle = '#cfcfcf';
  deckRoughCtx.fillRect(0, 0, 512, 512);

  // Subtle mineral aggregate & oil weathering blotches
  for (let i = 0; i < 6500; i++) {
    const x = pseudoNoise(i * 1.13) * 512;
    const y = pseudoNoise(i * 2.71 + 9) * 512;
    const r = 1 + pseudoNoise(i * 3.17) * 2.6;
    const v = 74 + Math.floor(pseudoNoise(i * 5.31) * 34);
    deckCtx.fillStyle = `rgb(${v},${v + 4},${v + 9})`;
    deckCtx.fillRect(x, y, r, r);

    const b = 105 + Math.floor(pseudoNoise(i * 7.1) * 46);
    deckBumpCtx.fillStyle = `rgb(${b},${b},${b})`;
    deckBumpCtx.fillRect(x, y, r, r);
  }
  for (let i = 0; i < 42; i++) {
    const x = pseudoNoise(i * 11.3) * 512;
    const y = pseudoNoise(i * 13.7) * 512;
    const rad = 18 + pseudoNoise(i * 17.9) * 48;
    const grd = deckCtx.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, i % 3 === 0 ? 'rgba(130, 108, 86, 0.14)' : 'rgba(42, 48, 56, 0.16)');
    grd.addColorStop(1, 'rgba(0, 0, 0, 0)');
    deckCtx.fillStyle = grd;
    deckCtx.fillRect(x - rad, y - rad, rad * 2, rad * 2);

    const rgrd = deckRoughCtx.createRadialGradient(x, y, 0, x, y, rad);
    rgrd.addColorStop(0, 'rgba(145, 145, 145, 0.32)');
    rgrd.addColorStop(1, 'rgba(0, 0, 0, 0)');
    deckRoughCtx.fillStyle = rgrd;
    deckRoughCtx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Crisp tile expansion joints (4x4 slabs inside 512)
  deckCtx.strokeStyle = 'rgba(26, 31, 38, 0.55)';
  deckCtx.lineWidth = 3;
  deckBumpCtx.strokeStyle = '#383838';
  deckBumpCtx.lineWidth = 4;
  for (let g = 0; g <= 512; g += 128) {
    deckCtx.beginPath();
    deckCtx.moveTo(g, 0);
    deckCtx.lineTo(g, 512);
    deckCtx.moveTo(0, g);
    deckCtx.lineTo(512, g);
    deckCtx.stroke();

    deckBumpCtx.beginPath();
    deckBumpCtx.moveTo(g, 0);
    deckBumpCtx.lineTo(g, 512);
    deckBumpCtx.moveTo(0, g);
    deckBumpCtx.lineTo(512, g);
    deckBumpCtx.stroke();
  }
  // Subtle highlight bevel beside joint lines
  deckCtx.strokeStyle = 'rgba(165, 178, 194, 0.18)';
  deckCtx.lineWidth = 1;
  for (let g = 3; g < 512; g += 128) {
    deckCtx.beginPath();
    deckCtx.moveTo(g, 0);
    deckCtx.lineTo(g, 512);
    deckCtx.moveTo(0, g);
    deckCtx.lineTo(512, g);
    deckCtx.stroke();
  }

  const deckMap = new THREE.CanvasTexture(deckC);
  deckMap.colorSpace = THREE.SRGBColorSpace;
  deckMap.wrapS = THREE.RepeatWrapping;
  deckMap.wrapT = THREE.RepeatWrapping;
  deckMap.repeat.set(8, 8);
  deckMap.anisotropy = 4;

  const deckBump = new THREE.CanvasTexture(deckBumpC);
  deckBump.wrapS = THREE.RepeatWrapping;
  deckBump.wrapT = THREE.RepeatWrapping;
  deckBump.repeat.set(8, 8);

  const deckRough = new THREE.CanvasTexture(deckRoughC);
  deckRough.wrapS = THREE.RepeatWrapping;
  deckRough.wrapT = THREE.RepeatWrapping;
  deckRough.repeat.set(8, 8);

  // 2. Brushed industrial metal bump map (256x256)
  const [steelC, steelCtx] = makeCanvas(256, 256);
  steelCtx.fillStyle = '#808080';
  steelCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const shade = 112 + Math.floor(pseudoNoise(y * 3.7) * 32);
    steelCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    steelCtx.fillRect(0, y, 256, 1);
  }
  // Subtle panel rivets along edges
  steelCtx.fillStyle = '#c8c8c8';
  for (let r = 16; r < 256; r += 48) {
    steelCtx.fillRect(r, 8, 4, 4);
    steelCtx.fillRect(r, 244, 4, 4);
  }
  const steelBump = new THREE.CanvasTexture(steelC);
  steelBump.wrapS = THREE.RepeatWrapping;
  steelBump.wrapT = THREE.RepeatWrapping;

  // 3. Industrial amber/charcoal safety hazard stripe trim (128x128)
  const [hazC, hazCtx] = makeCanvas(128, 128);
  hazCtx.fillStyle = '#252a30';
  hazCtx.fillRect(0, 0, 128, 128);
  hazCtx.fillStyle = '#e59a1a';
  for (let i = -128; i < 256; i += 32) {
    hazCtx.beginPath();
    hazCtx.moveTo(i, 0);
    hazCtx.lineTo(i + 16, 0);
    hazCtx.lineTo(i - 48, 128);
    hazCtx.lineTo(i - 64, 128);
    hazCtx.closePath();
    hazCtx.fill();
  }
  // Weather slightly
  hazCtx.fillStyle = 'rgba(20, 24, 28, 0.16)';
  for (let i = 0; i < 320; i++) {
    hazCtx.fillRect(pseudoNoise(i * 4.1) * 128, pseudoNoise(i * 6.3) * 128, 2, 2);
  }
  const hazardMap = new THREE.CanvasTexture(hazC);
  hazardMap.colorSpace = THREE.SRGBColorSpace;
  hazardMap.wrapS = THREE.RepeatWrapping;
  hazardMap.wrapT = THREE.RepeatWrapping;
  hazardMap.repeat.set(2, 0.5);

  // 4. UV-scrolling ribbed rubber conveyor belt with painted directional chevrons (256x256)
  // Flow points toward top of canvas (V decreasing -> local -Z forward)
  const [beltC, beltCtx] = makeCanvas(256, 256);
  const [beltBC, beltBCtx] = makeCanvas(256, 256);
  beltCtx.fillStyle = '#262d35';
  beltCtx.fillRect(0, 0, 256, 256);
  beltBCtx.fillStyle = '#606060';
  beltBCtx.fillRect(0, 0, 256, 256);

  // Ribbed tread slats
  for (let y = 0; y < 256; y += 32) {
    beltCtx.fillStyle = '#313a45';
    beltCtx.fillRect(0, y, 256, 12);
    beltBCtx.fillStyle = '#a8a8a8';
    beltBCtx.fillRect(0, y, 256, 10);
  }
  // Crisp cyan-silver directional chevron arrows (pointing upward / -Z!)
  const drawChevron = (cy: number, color: string, lw: number) => {
    beltCtx.strokeStyle = color;
    beltCtx.lineWidth = lw;
    beltCtx.lineCap = 'square';
    beltCtx.beginPath();
    beltCtx.moveTo(46, cy + 40);
    beltCtx.lineTo(128, cy - 22);
    beltCtx.lineTo(210, cy + 40);
    beltCtx.stroke();
  };
  drawChevron(72, '#86a2bc', 16);
  drawChevron(200, '#86a2bc', 16);
  // Subtle edge wear strips
  beltCtx.fillStyle = '#d98a1e';
  beltCtx.fillRect(8, 0, 10, 256);
  beltCtx.fillRect(238, 0, 10, 256);

  const beltMap = new THREE.CanvasTexture(beltC);
  beltMap.colorSpace = THREE.SRGBColorSpace;
  beltMap.wrapS = THREE.RepeatWrapping;
  beltMap.wrapT = THREE.RepeatWrapping;
  beltMap.anisotropy = 4;

  const beltBump = new THREE.CanvasTexture(beltBC);
  beltBump.wrapS = THREE.RepeatWrapping;
  beltBump.wrapT = THREE.RepeatWrapping;

  // 5. Soft radial sprite for rising steam, smoke, mist, and dust bursts (128x128)
  const [puffC, puffCtx] = makeCanvas(128, 128);
  const puffG = puffCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  puffG.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  puffG.addColorStop(0.42, 'rgba(240, 244, 248, 0.5)');
  puffG.addColorStop(1, 'rgba(255, 255, 255, 0)');
  puffCtx.fillStyle = puffG;
  puffCtx.fillRect(0, 0, 128, 128);
  const puffMap = new THREE.CanvasTexture(puffC);

  // 6. Atmospheric horizon sky dome gradient (dusk/day blended nicely via tint)
  const [skyC, skyCtx] = makeCanvas(32, 256);
  const skyG = skyCtx.createLinearGradient(0, 0, 0, 256);
  skyG.addColorStop(0, '#1d2d44');
  skyG.addColorStop(0.42, '#425b78');
  skyG.addColorStop(0.56, '#9eb0be');
  skyG.addColorStop(0.66, '#d9b58e');
  skyG.addColorStop(0.75, '#4b4744');
  skyG.addColorStop(1, '#252930');
  skyCtx.fillStyle = skyG;
  skyCtx.fillRect(0, 0, 32, 256);
  const skyMap = new THREE.CanvasTexture(skyC);
  skyMap.colorSpace = THREE.SRGBColorSpace;

  return {
    deckMap,
    deckBump,
    deckRough,
    steelBump,
    hazardMap,
    beltMap,
    beltBump,
    puffMap,
    skyMap,
    dispose: () => {
      deckMap.dispose();
      deckBump.dispose();
      deckRough.dispose();
      steelBump.dispose();
      hazardMap.dispose();
      beltMap.dispose();
      beltBump.dispose();
      puffMap.dispose();
      skyMap.dispose();
    },
  };
}
