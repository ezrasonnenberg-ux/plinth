import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurfaceId } from "@/lib/bim/textures";
import { installCanvasStub, type CanvasStub } from "./helpers/canvas-stub";

/**
 * The procedural finishes in `textures.ts` are painted through a 2D canvas.
 * `tests/helpers/canvas-stub.ts` records those calls instead of rasterising, so
 * the whole module can be exercised in Node without jsdom or the native `canvas`
 * package.
 *
 * The texture cache is module-level, so every test gets a fresh module instance
 * (`vi.resetModules()` + dynamic import).
 */

type Textures = typeof import("@/lib/bim/textures");

const load = (): Promise<Textures> => import("@/lib/bim/textures");

/** Every surface with the tiling it must request (one tile per N metres). */
const SURFACES: { id: SurfaceId; repeat: number }[] = [
  { id: "brick", repeat: 0.5 },
  { id: "block", repeat: 0.5 },
  { id: "concrete", repeat: 0.35 },
  { id: "plaster", repeat: 0.5 },
  { id: "slab", repeat: 0.35 },
  { id: "roof", repeat: 0.65 },
  { id: "timber", repeat: 1 },
  { id: "ground", repeat: 50 },
];

describe("surfaceForWallType", () => {
  let stub: CanvasStub;
  let textures: Textures;

  beforeEach(async () => {
    vi.resetModules();
    stub = installCanvasStub();
    textures = await load();
  });

  afterEach(() => {
    stub.uninstall();
  });

  it("maps each wall type id to its finish", () => {
    expect(textures.surfaceForWallType("brick-300")).toBe("brick");
    expect(textures.surfaceForWallType("block-200")).toBe("block");
    expect(textures.surfaceForWallType("concrete-200")).toBe("concrete");
    expect(textures.surfaceForWallType("partition-100")).toBe("plaster");
  });

  it("matches on the id fragment, so new sizes of a material follow their finish", () => {
    expect(textures.surfaceForWallType("insulated-brick-cavity")).toBe("brick");
    expect(textures.surfaceForWallType("aerated-block-140")).toBe("block");
    expect(textures.surfaceForWallType("rc-concrete-300")).toBe("concrete");
  });

  it("falls back to plaster for anything it does not recognise", () => {
    expect(textures.surfaceForWallType("")).toBe("plaster");
    expect(textures.surfaceForWallType("glass-100")).toBe("plaster");
    expect(textures.surfaceForWallType("timber")).toBe("plaster");
  });
});

describe("getTextureSet – outside the browser (SSR)", () => {
  it("returns null instead of touching the DOM", async () => {
    vi.resetModules();
    const textures = await load();
    expect(typeof document).toBe("undefined");
    expect(textures.getTextureSet("brick")).toBeNull();
    expect(textures.getTextureSet("ground")).toBeNull();
  });
});

describe("getTextureSet – inside the browser", () => {
  let stub: CanvasStub;
  let textures: Textures;

  beforeEach(async () => {
    vi.resetModules();
    stub = installCanvasStub();
    textures = await load();
  });

  afterEach(() => {
    stub.uninstall();
  });

  it.each(SURFACES)("$id builds a full PBR set tiled at $repeat", ({ id, repeat }) => {
    const set = textures.getTextureSet(id);
    expect(set).not.toBeNull();
    if (!set) return;

    for (const tex of [set.map, set.bumpMap, set.roughnessMap]) {
      expect(tex.isCanvasTexture).toBe(true);
      expect(tex.wrapS).toBe(THREE.RepeatWrapping);
      expect(tex.wrapT).toBe(THREE.RepeatWrapping);
      expect(tex.repeat.x).toBeCloseTo(repeat);
      expect(tex.repeat.y).toBeCloseTo(repeat);
      expect(tex.anisotropy).toBe(4);
      // `needsUpdate` is a write-only setter in three; it bumps `version`, which
      // is what actually tells the renderer to upload the canvas.
      expect(tex.version).toBeGreaterThan(0);
    }

    // Albedo is sRGB; the data maps must stay linear or the lighting is wrong.
    expect(set.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(set.bumpMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(set.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);

    expect(set.bumpScale).toBeGreaterThan(0);
    expect(set.bumpScale).toBeLessThan(0.1);
    expect(set.roughness).toBeGreaterThan(0);
    expect(set.roughness).toBeLessThanOrEqual(1);
    expect(set.metalness).toBeGreaterThanOrEqual(0);
    expect(set.metalness).toBeLessThanOrEqual(0.2);
  });

  it.each(SURFACES)("$id paints onto its own canvas for each map", ({ id }) => {
    const set = textures.getTextureSet(id);
    expect(set).not.toBeNull();
    if (!set) return;
    const images = new Set([set.map.image, set.bumpMap.image, set.roughnessMap.image]);
    expect(images.size).toBe(3);
    expect(stub.ops.some((op) => op.op === "fillRect")).toBe(true);
  });

  it("hands out one shared texture set per surface", () => {
    const first = textures.getTextureSet("brick");
    expect(first).not.toBeNull();
    stub.reset();
    const second = textures.getTextureSet("brick");
    expect(second).toBe(first);
    // A cache hit must not repaint anything.
    expect(stub.ops).toEqual([]);
  });

  it("keeps a distinct set per surface", () => {
    const sets = SURFACES.map(({ id }) => textures.getTextureSet(id));
    expect(new Set(sets).size).toBe(SURFACES.length);
  });

  it("paints the same pixels on every load (seeded PRNG)", async () => {
    textures.getTextureSet("brick");
    const firstRun = [...stub.ops];

    vi.resetModules();
    stub.uninstall();
    stub = installCanvasStub();
    textures = await load();
    textures.getTextureSet("brick");

    expect(stub.ops.length).toBeGreaterThan(0);
    expect(stub.ops).toEqual(firstRun);
  });
});
