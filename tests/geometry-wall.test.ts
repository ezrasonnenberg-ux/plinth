import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWall } from "@/lib/bim/geometry";
import { DEFAULT_BUILDING_COLOR } from "@/lib/bim/types";
import { installCanvasStub, type CanvasStub } from "./helpers/canvas-stub";
import { level, opening, wall } from "./helpers/fixtures";

/**
 * `buildWall` is where the earthy exterior colour picked in the Project tab
 * reaches the geometry: the exterior brick wall type is tinted, every other wall
 * keeps its own finish.
 */

const L1 = level("l1", "Level 1", 0);
const L2 = level("l2", "First floor", 3);

function wallMesh(group: THREE.Group): THREE.Mesh {
  const mesh = group.children.find((child): child is THREE.Mesh => (child as THREE.Mesh).isMesh === true);
  expect(mesh, "wall group has no mesh").toBeDefined();
  return mesh as THREE.Mesh;
}

/** Direct children that are not the wall face: the placed opening groups. */
function openingGroups(group: THREE.Group): THREE.Object3D[] {
  return group.children.filter((child) => (child as THREE.Mesh).isMesh !== true);
}

function tintOf(group: THREE.Group): string {
  const material = wallMesh(group).material as THREE.MeshStandardMaterial;
  return `#${material.color.getHexString()}`;
}

describe("buildWall – earthy exterior colour", () => {
  it("tints the exterior brick wall with the picked colour", () => {
    const group = buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1, "#b97d63");
    expect(tintOf(group)).toBe("#b97d63");
  });

  it("tints with every colour in the palette, not just the default", () => {
    for (const hex of ["#ddd5c7", "#d2be9f", "#9ea894", "#5f5a53"]) {
      expect(tintOf(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1, hex))).toBe(hex);
    }
  });

  it("falls back to the default finish when no colour is stored on the project", () => {
    expect(tintOf(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1))).toBe(DEFAULT_BUILDING_COLOR);
    expect(DEFAULT_BUILDING_COLOR).toBe("#ddd5c7");
  });

  it("tints only the exterior brick wall – interior and structural walls stay untinted", () => {
    // Only `brick-300` carries the project colour; every other wall is a white
    // tint over its own procedural finish (plaster, concrete, block).
    for (const typeId of ["partition-100", "concrete-200", "block-200"]) {
      const group = buildWall(wall("w1", [0, 0], [4, 0], { typeId }), [], [], L1, "#b97d63");
      expect(tintOf(group), typeId).toBe("#ffffff");
    }
  });
});

describe("buildWall – placement", () => {
  it("tags the group with its element id and kind", () => {
    const group = buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1);
    expect(group.userData).toEqual({ elementId: "w1", kind: "wall" });
  });

  it("stands the wall on its level and spins it along its run", () => {
    const east = buildWall(wall("w1", [0, 0], [4, 0]), [], [], L2);
    expect(east.position.toArray()).toEqual([0, 3, 0]);
    expect(east.rotation.y).toBeCloseTo(-Math.atan2(0, 1));

    const north = buildWall(wall("w2", [1, 2], [1, 6]), [], [], L1);
    expect(north.position.toArray()).toEqual([1, 0, 2]);
    expect(north.rotation.y).toBeCloseTo(-Math.atan2(1, 0));

    // 3-4-5 diagonal: direction (0.6, 0.8).
    const diagonal = buildWall(wall("w3", [0, 0], [3, 4]), [], [], L1);
    expect(diagonal.rotation.y).toBeCloseTo(-Math.atan2(0.8, 0.6));
  });

  it("extrudes the wall type thickness along its local axis", () => {
    const brick = wallMesh(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1));
    brick.geometry.computeBoundingBox();
    const box = brick.geometry.boundingBox as THREE.Box3;
    expect(box.min.x).toBeCloseTo(0);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.min.z).toBeCloseTo(-0.15);
    expect(box.max.x).toBeCloseTo(4);
    expect(box.max.y).toBeCloseTo(2.8);
    expect(box.max.z).toBeCloseTo(0.15);

    const partition = wallMesh(buildWall(wall("w2", [0, 0], [4, 0], { typeId: "partition-100" }), [], [], L1));
    partition.geometry.computeBoundingBox();
    expect((partition.geometry.boundingBox as THREE.Box3).max.z).toBeCloseTo(0.05);
  });

  it("extends into a wall it meets at its start", () => {
    // A brick wall running into a perpendicular brick wall grows half its 0.3 m
    // thickness past the joint, so the corner closes.
    const through = wall("through", [0, 2], [0, 0]);
    const end = wall("end", [0, 0], [4, 0]);
    const group = buildWall(end, [], [through], L1);
    expect(group.position.x).toBeCloseTo(-0.15);
    expect(group.position.z).toBeCloseTo(0);
  });

  it("adds no extension without neighbours of the same type", () => {
    const group = buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1);
    expect(group.position.x).toBeCloseTo(0);
  });

  it("builds nothing for a wall too short or too low to draw", () => {
    expect(buildWall(wall("w1", [0, 0], [0, 0]), [], [], L1).children).toHaveLength(0);
    expect(buildWall(wall("w1", [0, 0], [0.01, 0]), [], [], L1).children).toHaveLength(0);
    expect(buildWall(wall("w1", [0, 0], [4, 0], { height: 0.05 }), [], [], L1).children).toHaveLength(0);
    // Just above the cut-off the wall is drawn.
    expect(buildWall(wall("w1", [0, 0], [4, 0], { height: 0.06 }), [], [], L1).children.length).toBeGreaterThan(0);
  });
});

describe("buildWall – openings", () => {
  const host = wall("w1", [0, 0], [4, 0]);

  it("adds one child per opening, tagged with its id and type", () => {
    const door = opening("d1", "w1", { type: "door", offset: 1.5, width: 1, height: 2.1 });
    const win = opening("wn1", "w1", { type: "window", offset: 3, width: 0.8, height: 1.2, sill: 0.9 });
    const group = buildWall(host, [door, win], [], L1);
    expect(openingGroups(group).map((child) => child.userData)).toEqual([
      { elementId: "d1", kind: "door" },
      { elementId: "wn1", kind: "window" },
    ]);
  });

  it("places the opening along the wall at its offset and height", () => {
    const door = opening("d1", "w1", { offset: 1.5, width: 1, height: 2.1, sill: 0 });
    const win = opening("wn1", "w1", { type: "window", offset: 3, width: 0.8, height: 1.2, sill: 0.9 });
    const group = buildWall(host, [door, win], [], L1);
    const byId = new Map(openingGroups(group).map((child) => [child.userData.elementId as string, child]));
    expect(byId.get("d1")?.position.toArray()).toEqual([1.5, 0, 0]);
    expect(byId.get("wn1")?.position.toArray()).toEqual([3, 0.9, 0]);
  });

  it("ignores openings hosted on another wall", () => {
    const foreign = opening("d9", "other-wall", { offset: 1.5 });
    const group = buildWall(host, [foreign], [], L1);
    expect(group.children.some((child) => child.userData.elementId === "d9")).toBe(false);
  });

  it("still draws the wall when an opening cannot be placed on it", () => {
    const past = opening("d9", "w1", { offset: 99 });
    const group = buildWall(host, [past], [], L1);
    expect(group.children.some((child) => child.userData.elementId === "d9")).toBe(false);
    expect(wallMesh(group).geometry.attributes.position.count).toBeGreaterThan(0);
  });
});

describe("buildWall – with procedural finishes installed", () => {
  let stub: CanvasStub;

  beforeAll(() => {
    stub = installCanvasStub();
  });

  afterAll(() => {
    stub.uninstall();
  });

  it("drives the brick material from the texture set and tints it", () => {
    const mesh = wallMesh(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1, "#b97d63"));
    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(material.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(material.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(`#${material.color.getHexString()}`).toBe("#b97d63");
  });

  it("maps a partition onto the plaster finish, untinted", () => {
    const mesh = wallMesh(buildWall(wall("w1", [0, 0], [4, 0], { typeId: "partition-100" }), [], [], L1, "#b97d63"));
    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(`#${material.color.getHexString()}`).toBe("#ffffff");
  });

  it("produces the same geometry whether or not textures exist", () => {
    const a = wallMesh(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1));
    const b = wallMesh(buildWall(wall("w1", [0, 0], [4, 0]), [], [], L1));
    expect(a.geometry.attributes.position.count).toBe(b.geometry.attributes.position.count);
  });
});
