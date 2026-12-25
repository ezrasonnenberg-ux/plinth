import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialFor } from "@/lib/bim/geometry";

/**
 * `materialFor` is the single place where per-element looks (ghosted, clipped,
 * highlighted) are derived from a shared base material. Base materials are
 * cached and reused across elements, so a variant must never mutate them.
 */

const base = () => new THREE.MeshStandardMaterial({ color: 0xb97d63 });

describe("materialFor – base case", () => {
  it("returns the base material by identity when there is no variant", () => {
    const b = base();
    expect(materialFor(b)).toBe(b);
    expect(materialFor(b, {})).toBe(b);
    expect(materialFor(b, { ghost: null, clipKey: "", highlight: null })).toBe(b);
    expect(b.userData.variant).toBeUndefined();
  });
});

describe("materialFor – ghosted (x-ray)", () => {
  it("clones into a transparent, non-depth-writing variant", () => {
    const b = base();
    const ghosted = materialFor(b, { ghost: 0.3 }) as THREE.MeshStandardMaterial;
    expect(ghosted).not.toBe(b);
    expect(ghosted.transparent).toBe(true);
    expect(ghosted.opacity).toBeCloseTo(0.3);
    expect(ghosted.depthWrite).toBe(false);
  });

  it("scales the ghost factor by the base opacity", () => {
    const b = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 });
    expect(materialFor(b, { ghost: 0.5 }).opacity).toBeCloseTo(0.4);
  });

  it("never mutates the shared base material", () => {
    const b = base();
    materialFor(b, { ghost: 0.25 });
    expect(b.transparent).toBe(false);
    expect(b.opacity).toBe(1);
    expect(b.depthWrite).toBe(true);
    expect(b.userData.variant).toBeUndefined();
  });
});

describe("materialFor – cache identity", () => {
  it("reuses the variant for the same base and look", () => {
    const b = base();
    const first = materialFor(b, { ghost: 0.4 });
    expect(materialFor(b, { ghost: 0.4 })).toBe(first);
  });

  it("separates variants that differ in ghost factor or base material", () => {
    const b = base();
    const a = materialFor(b, { ghost: 0.4 });
    expect(materialFor(b, { ghost: 0.2 })).not.toBe(a);
    // A different base (its own uid) never shares another base's variant.
    expect(materialFor(base(), { ghost: 0.4 })).not.toBe(a);
  });

  it("returns separate instances for different highlight intensities", () => {
    const b = base();
    const hot = materialFor(b, { highlight: { color: 0x2563eb, intensity: 0.4 } });
    expect(materialFor(b, { highlight: { color: 0x2563eb, intensity: 0.8 } })).not.toBe(hot);
    expect(materialFor(b, { highlight: { color: 0x2563eb, intensity: 0.4 } })).toBe(hot);
  });
});

describe("materialFor – clipping planes", () => {
  it("assigns the clipping plane set", () => {
    const b = base();
    const planes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.2)];
    const clipped = materialFor(b, { clipKey: "cut:1.2", clipPlanes: planes }) as THREE.MeshStandardMaterial;
    expect(clipped.clippingPlanes).toBe(planes);
    expect(b.clippingPlanes).toBeNull();
  });

  it("re-points a cached variant at a new plane set of the same key", () => {
    const b = base();
    const first = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.2)];
    const cached = materialFor(b, { clipKey: "cut:1.2", clipPlanes: first });
    const second = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 3)];
    const again = materialFor(b, { clipKey: "cut:1.2", clipPlanes: second });
    expect(again).toBe(cached);
    expect((again as THREE.MeshStandardMaterial).clippingPlanes).toBe(second);
  });
});

describe("materialFor – highlight", () => {
  it("drives the emissive channel of standard materials", () => {
    const b = base();
    const hot = materialFor(b, {
      highlight: { color: 0x2563eb, intensity: 0.45 },
    }) as THREE.MeshStandardMaterial;
    expect(hot.emissive.getHex()).toBe(0x2563eb);
    expect(hot.emissiveIntensity).toBeCloseTo(0.45);
    expect(b.emissive.getHex()).toBe(0x000000);
    expect(b.emissiveIntensity).toBe(1);
  });

  it("composes ghost, clip and highlight on one material", () => {
    const b = base();
    const planes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.5)];
    const mat = materialFor(b, {
      ghost: 0.35,
      clipKey: "cut:1.5",
      clipPlanes: planes,
      highlight: { color: 0xf59e0b, intensity: 0.5 },
    }) as THREE.MeshStandardMaterial;
    expect(mat.transparent).toBe(true);
    expect(mat.opacity).toBeCloseTo(0.35);
    expect(mat.clippingPlanes).toBe(planes);
    expect(mat.emissive.getHex()).toBe(0xf59e0b);
    expect(mat.emissiveIntensity).toBeCloseTo(0.5);
  });
});
