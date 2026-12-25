import * as THREE from "three";

/**
 * Procedural PBR texture generator.
 *
 * Produces seamless `CanvasTexture` map sets (`map`, `bumpMap`, `roughnessMap`)
 * with zero external assets or network requests. Textures are cached by surface
 * id so every material referencing a given finish shares the same GPU textures.
 */

export type SurfaceId =
  | "brick"
  | "concrete"
  | "block"
  | "plaster"
  | "slab"
  | "roof"
  | "timber"
  | "ground";

export interface TextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpScale: number;
  roughness: number;
  metalness: number;
}

const SIZE = 256;
const cache = new Map<SurfaceId, TextureSet>();

/** Deterministic PRNG (Mulberry32) so textures look identical across sessions. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext("2d")!;
  return [c, ctx];
}

function toTexture(canvas: HTMLCanvasElement, isColor: boolean, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function fillNoise(
  ctx: CanvasRenderingContext2D,
  rand: () => number,
  base: number,
  spread: number,
  alpha = 1,
) {
  const img = ctx.getImageData(0, 0, SIZE, SIZE);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(base + (rand() - 0.5) * spread)));
    d[i] = Math.round(d[i] * (1 - alpha) + v * alpha);
    d[i + 1] = Math.round(d[i + 1] * (1 - alpha) + v * alpha);
    d[i + 2] = Math.round(d[i + 2] * (1 - alpha) + v * alpha);
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function buildBrick(): TextureSet {
  const rand = rng(101);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  // Neutral luminance mortar bed so `material.color` cleanly tints the wall
  m.fillStyle = "#b8b4ae";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#484848";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#f0f0f0";
  r.fillRect(0, 0, SIZE, SIZE);

  const rows = 8;
  const cols = 4;
  const mortar = 4;
  const rowH = SIZE / rows;
  const colW = SIZE / cols;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : colW / 2;
    for (let col = -1; col <= cols; col++) {
      const x = col * colW + offset + mortar / 2;
      const y = row * rowH + mortar / 2;
      const w = colW - mortar;
      const h = rowH - mortar;
      const tone = Math.round(238 + (rand() - 0.5) * 28);
      m.fillStyle = `rgb(${tone},${tone},${tone})`;
      m.fillRect(x, y, w, h);

      const bh = Math.round(190 + (rand() - 0.5) * 30);
      b.fillStyle = `rgb(${bh},${bh},${bh})`;
      b.fillRect(x, y, w, h);

      const rh = Math.round(205 + (rand() - 0.5) * 28);
      r.fillStyle = `rgb(${rh},${rh},${rh})`;
      r.fillRect(x, y, w, h);
    }
  }
  fillNoise(m, rand, 128, 30, 0.08);
  fillNoise(b, rand, 128, 45, 0.2);

  return {
    map: toTexture(cMap, true, 0.5, 0.5),
    bumpMap: toTexture(cBump, false, 0.5, 0.5),
    roughnessMap: toTexture(cRough, false, 0.5, 0.5),
    bumpScale: 0.025,
    roughness: 0.92,
    metalness: 0,
  };
}

function buildBlock(): TextureSet {
  const rand = rng(202);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#b9ae98";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#525252";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#ececec";
  r.fillRect(0, 0, SIZE, SIZE);

  const rows = 4;
  const cols = 2;
  const mortar = 5;
  const rowH = SIZE / rows;
  const colW = SIZE / cols;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : colW / 2;
    for (let col = -1; col <= cols; col++) {
      const x = col * colW + offset + mortar / 2;
      const y = row * rowH + mortar / 2;
      const w = colW - mortar;
      const h = rowH - mortar;
      const t = (rand() - 0.5) * 18;
      m.fillStyle = `rgb(${Math.round(212 + t)},${Math.round(199 + t)},${Math.round(168 + t)})`;
      m.fillRect(x, y, w, h);

      const bv = Math.round(188 + (rand() - 0.5) * 24);
      b.fillStyle = `rgb(${bv},${bv},${bv})`;
      b.fillRect(x, y, w, h);

      const rv = Math.round(215 + (rand() - 0.5) * 20);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(x, y, w, h);
    }
  }
  fillNoise(m, rand, 180, 28, 0.1);
  fillNoise(b, rand, 128, 40, 0.18);

  return {
    map: toTexture(cMap, true, 0.5, 0.5),
    bumpMap: toTexture(cBump, false, 0.5, 0.5),
    roughnessMap: toTexture(cRough, false, 0.5, 0.5),
    bumpScale: 0.022,
    roughness: 0.94,
    metalness: 0,
  };
}

function buildConcrete(): TextureSet {
  const rand = rng(303);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#b8bcc2";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#888888";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#dcdcdc";
  r.fillRect(0, 0, SIZE, SIZE);

  // Subtle blotches for cast variation
  for (let i = 0; i < 45; i++) {
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    const rad = 14 + rand() * 38;
    const g = m.createRadialGradient(x, y, 0, x, y, rad);
    const v = 165 + Math.round(rand() * 35);
    g.addColorStop(0, `rgba(${v},${v + 2},${v + 5},0.16)`);
    g.addColorStop(1, `rgba(${v},${v + 2},${v + 5},0)`);
    m.fillStyle = g;
    m.fillRect(0, 0, SIZE, SIZE);
  }
  // Faint formwork seam
  m.strokeStyle = "rgba(95, 100, 108, 0.22)";
  m.lineWidth = 2;
  m.beginPath();
  m.moveTo(0, SIZE / 2);
  m.lineTo(SIZE, SIZE / 2);
  m.stroke();

  b.strokeStyle = "#505050";
  b.lineWidth = 2;
  b.beginPath();
  b.moveTo(0, SIZE / 2);
  b.lineTo(SIZE, SIZE / 2);
  b.stroke();

  fillNoise(m, rand, 180, 34, 0.14);
  fillNoise(b, rand, 136, 60, 0.35);
  fillNoise(r, rand, 210, 40, 0.25);

  return {
    map: toTexture(cMap, true, 0.35, 0.35),
    bumpMap: toTexture(cBump, false, 0.35, 0.35),
    roughnessMap: toTexture(cRough, false, 0.35, 0.35),
    bumpScale: 0.012,
    roughness: 0.88,
    metalness: 0.02,
  };
}

function buildPlaster(): TextureSet {
  const rand = rng(404);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#f0ece4";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#888888";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#e0e0e0";
  r.fillRect(0, 0, SIZE, SIZE);

  fillNoise(m, rand, 236, 16, 0.22);
  fillNoise(b, rand, 136, 36, 0.28);
  fillNoise(r, rand, 218, 22, 0.2);

  return {
    map: toTexture(cMap, true, 0.5, 0.5),
    bumpMap: toTexture(cBump, false, 0.5, 0.5),
    roughnessMap: toTexture(cRough, false, 0.5, 0.5),
    bumpScale: 0.005,
    roughness: 0.92,
    metalness: 0,
  };
}

function buildSlab(): TextureSet {
  const rand = rng(505);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#d9d4ca";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#909090";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#c8c8c8";
  r.fillRect(0, 0, SIZE, SIZE);

  // Subtle architectural tile / screed control grid
  m.strokeStyle = "rgba(130, 124, 114, 0.22)";
  m.lineWidth = 1.5;
  b.strokeStyle = "#585858";
  b.lineWidth = 2;
  for (const pos of [0, SIZE / 2]) {
    m.beginPath();
    m.moveTo(pos, 0);
    m.lineTo(pos, SIZE);
    m.moveTo(0, pos);
    m.lineTo(SIZE, pos);
    m.stroke();

    b.beginPath();
    b.moveTo(pos, 0);
    b.lineTo(pos, SIZE);
    b.moveTo(0, pos);
    b.lineTo(SIZE, pos);
    b.stroke();
  }

  fillNoise(m, rand, 212, 22, 0.14);
  fillNoise(b, rand, 144, 30, 0.22);
  fillNoise(r, rand, 185, 35, 0.28);

  return {
    map: toTexture(cMap, true, 0.35, 0.35),
    bumpMap: toTexture(cBump, false, 0.35, 0.35),
    roughnessMap: toTexture(cRough, false, 0.35, 0.35),
    bumpScale: 0.008,
    roughness: 0.78,
    metalness: 0,
  };
}

function buildRoof(): TextureSet {
  const rand = rng(606);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#48505a";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#404040";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#d0d0d0";
  r.fillRect(0, 0, SIZE, SIZE);

  const rows = 8;
  const cols = 6;
  const rowH = SIZE / rows;
  const colW = SIZE / cols;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : colW / 2;
    for (let col = -1; col <= cols; col++) {
      const x = col * colW + offset;
      const y = row * rowH;
      const t = (rand() - 0.5) * 18;
      // Subtle vertical overlap gradient on each slate
      const grad = m.createLinearGradient(0, y, 0, y + rowH);
      grad.addColorStop(0, `rgb(${Math.round(80 + t)},${Math.round(88 + t)},${Math.round(98 + t)})`);
      grad.addColorStop(1, `rgb(${Math.round(98 + t)},${Math.round(106 + t)},${Math.round(118 + t)})`);
      m.fillStyle = grad;
      m.fillRect(x + 1, y + 1, colW - 2, rowH - 2);

      const bGrad = b.createLinearGradient(0, y, 0, y + rowH);
      bGrad.addColorStop(0, "#686868");
      bGrad.addColorStop(1, "#e8e8e8");
      b.fillStyle = bGrad;
      b.fillRect(x + 1, y + 1, colW - 2, rowH - 2);

      const rv = Math.round(170 + (rand() - 0.5) * 35);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(x + 1, y + 1, colW - 2, rowH - 2);
    }
  }
  fillNoise(m, rand, 128, 22, 0.08);

  return {
    map: toTexture(cMap, true, 0.65, 0.65),
    bumpMap: toTexture(cBump, false, 0.65, 0.65),
    roughnessMap: toTexture(cRough, false, 0.65, 0.65),
    bumpScale: 0.028,
    roughness: 0.72,
    metalness: 0.05,
  };
}

function buildTimber(): TextureSet {
  const rand = rng(707);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  m.fillStyle = "#9b6d47";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#888888";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#b8b8b8";
  r.fillRect(0, 0, SIZE, SIZE);

  for (let y = 0; y < SIZE; y++) {
    const wave = Math.sin((y / SIZE) * Math.PI * 16) * 0.5 + Math.sin((y / SIZE) * Math.PI * 5) * 0.5;
    const tone = wave * 14 + (rand() - 0.5) * 8;
    m.fillStyle = `rgb(${Math.round(145 + tone)},${Math.round(101 + tone * 0.75)},${Math.round(66 + tone * 0.55)})`;
    m.fillRect(0, y, SIZE, 1);

    const bv = Math.round(136 + wave * 28);
    b.fillStyle = `rgb(${bv},${bv},${bv})`;
    b.fillRect(0, y, SIZE, 1);

    const rv = Math.round(170 - wave * 24);
    r.fillStyle = `rgb(${rv},${rv},${rv})`;
    r.fillRect(0, y, SIZE, 1);
  }

  return {
    map: toTexture(cMap, true, 1, 1),
    bumpMap: toTexture(cBump, false, 1, 1),
    roughnessMap: toTexture(cRough, false, 1, 1),
    bumpScale: 0.008,
    roughness: 0.65,
    metalness: 0,
  };
}

function buildGround(): TextureSet {
  const rand = rng(808);
  const [cMap, m] = makeCanvas();
  const [cBump, b] = makeCanvas();
  const [cRough, r] = makeCanvas();

  // Muted architectural lawn tone — natural without overpowering the model
  m.fillStyle = "#d5dccb";
  m.fillRect(0, 0, SIZE, SIZE);
  b.fillStyle = "#888888";
  b.fillRect(0, 0, SIZE, SIZE);
  r.fillStyle = "#f2f2f2";
  r.fillRect(0, 0, SIZE, SIZE);

  for (let i = 0; i < 60; i++) {
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    const rad = 16 + rand() * 44;
    const g = m.createRadialGradient(x, y, 0, x, y, rad);
    const shift = Math.round((rand() - 0.5) * 18);
    g.addColorStop(0, `rgba(${206 + shift},${214 + shift},${192 + shift},0.22)`);
    g.addColorStop(1, `rgba(${206 + shift},${214 + shift},${192 + shift},0)`);
    m.fillStyle = g;
    m.fillRect(0, 0, SIZE, SIZE);
  }
  fillNoise(m, rand, 210, 26, 0.12);
  fillNoise(b, rand, 136, 48, 0.28);

  return {
    map: toTexture(cMap, true, 50, 50),
    bumpMap: toTexture(cBump, false, 50, 50),
    roughnessMap: toTexture(cRough, false, 50, 50),
    bumpScale: 0.015,
    roughness: 0.96,
    metalness: 0,
  };
}

export function getTextureSet(id: SurfaceId): TextureSet | null {
  if (typeof document === "undefined") return null;
  const hit = cache.get(id);
  if (hit) return hit;
  let set: TextureSet;
  switch (id) {
    case "brick":
      set = buildBrick();
      break;
    case "block":
      set = buildBlock();
      break;
    case "concrete":
      set = buildConcrete();
      break;
    case "plaster":
      set = buildPlaster();
      break;
    case "slab":
      set = buildSlab();
      break;
    case "roof":
      set = buildRoof();
      break;
    case "timber":
      set = buildTimber();
      break;
    case "ground":
      set = buildGround();
      break;
  }
  cache.set(id, set);
  return set;
}

/** Map a Plinth wall type id to a procedural PBR surface. */
export function surfaceForWallType(typeId: string): SurfaceId {
  if (typeId.includes("brick")) return "brick";
  if (typeId.includes("block")) return "block";
  if (typeId.includes("concrete")) return "concrete";
  return "plaster";
}
