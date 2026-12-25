import { describe, expect, it } from "vitest";
import { sampleModel } from "@/lib/bim/sample";
import type { Vec2 } from "@/lib/bim/types";
import { parseModel } from "@/lib/bim/validate";
import { everyElementModel, level, model, singleStoreyHouse, twoStoreyHouse, wall } from "./helpers/fixtures";

/**
 * `parseModel` is the boundary between untrusted JSON (API requests, the
 * database) and the typed model the rest of the app trusts. Every fixture in
 * `tests/helpers/fixtures.ts` is expected to pass it, which keeps the fixtures
 * and the validator honest about each other.
 */

const L1 = level("l1", "Level 1");
const withElement = (element: unknown) => parseModel({ levels: [L1], elements: [element] });
const accepts = (element: unknown) => expect(withElement(element)).not.toBeNull();
const rejects = (element: unknown) => expect(withElement(element)).toBeNull();

const points = (n: number): Vec2[] => Array.from({ length: n }, (_, i) => [i, i * 2]);

describe("parseModel – fixtures and round trip", () => {
  it("accepts the built-in sample model unchanged", () => {
    const sample = sampleModel();
    const parsed = parseModel(sample);
    expect(parsed).toEqual(sample);
    expect(parseModel(parsed)).toEqual(sample);
  });

  it.each([
    ["everyElementModel", everyElementModel()],
    ["singleStoreyHouse", singleStoreyHouse()],
    ["twoStoreyHouse", twoStoreyHouse()],
  ])("accepts the %s fixture", (_name, fixture) => {
    expect(parseModel(fixture)).toEqual(fixture);
  });

  it("returns a fresh object holding only levels and elements", () => {
    const raw = { levels: [L1], elements: [wall("w1", [0, 0], [4, 0])], extra: "dropped", version: 3 };
    const parsed = parseModel(raw);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toBe(raw);
    expect(Object.keys(parsed ?? {}).sort()).toEqual(["elements", "levels"]);
  });
});

describe("parseModel – rejections at the top level", () => {
  it.each([null, undefined, 42, "model", true, [1, 2]])("rejects the non-object %j", (raw) => {
    expect(parseModel(raw)).toBeNull();
  });

  it("rejects a payload missing either array", () => {
    expect(parseModel({})).toBeNull();
    expect(parseModel({ levels: [L1] })).toBeNull();
    expect(parseModel({ elements: [] })).toBeNull();
    expect(parseModel({ levels: "l1", elements: [] })).toBeNull();
  });

  it("rejects a model with no levels", () => {
    expect(parseModel({ levels: [], elements: [] })).toBeNull();
  });

  it("caps the number of levels at 200", () => {
    const many = Array.from({ length: 201 }, (_, i) => level(`l${i}`, `Level ${i}`, i * 3));
    expect(parseModel({ levels: many, elements: [] })).toBeNull();
    expect(parseModel({ levels: many.slice(0, 200), elements: [] })).not.toBeNull();
  });

  it("caps the number of elements at 20000", () => {
    const elements = Array.from({ length: 20001 }, (_, i) => wall(`w${i}`, [0, i], [4, i]));
    expect(parseModel({ levels: [L1], elements })).toBeNull();
    expect(parseModel({ levels: [L1], elements: elements.slice(0, 20000) })).not.toBeNull();
  });

  it("rejects a malformed level", () => {
    expect(parseModel({ levels: [null], elements: [] })).toBeNull();
    expect(parseModel({ levels: [{ id: "", name: "L1", elevation: 0 }], elements: [] })).toBeNull();
    expect(parseModel({ levels: [{ id: "l1", name: 7, elevation: 0 }], elements: [] })).toBeNull();
    expect(parseModel({ levels: [{ id: "l1", name: "L1", elevation: NaN }], elements: [] })).toBeNull();
    expect(parseModel({ levels: [{ id: "l1", name: "x".repeat(200), elevation: 0 }], elements: [] })).toBeNull();
    expect(parseModel({ levels: [{ id: "l1", name: "x".repeat(199), elevation: 0 }], elements: [] })).not.toBeNull();
  });

  it("accepts a level with an empty name", () => {
    expect(parseModel({ levels: [{ id: "l1", name: "", elevation: 0 }], elements: [] })).not.toBeNull();
  });

  it("rejects the whole model when one element is bad", () => {
    const good = wall("w1", [0, 0], [4, 0]);
    expect(parseModel({ levels: [L1], elements: [good, { id: "x", type: "wall" }] })).toBeNull();
  });
});

describe("parseModel – elements", () => {
  it("rejects an unknown element type", () => {
    rejects({ id: "e1", type: "beam", levelId: "l1" });
    rejects({ id: "e1", levelId: "l1" });
  });

  it("requires a usable id and level on everything", () => {
    rejects({ ...wall("w1", [0, 0], [4, 0]), id: "" });
    rejects({ ...wall("w1", [0, 0], [4, 0]), id: 42 });
    rejects({ ...wall("w1", [0, 0], [4, 0]), id: "x".repeat(200) });
    rejects({ ...wall("w1", [0, 0], [4, 0]), levelId: "" });
    rejects({ ...wall("w1", [0, 0], [4, 0]), levelId: undefined });
    accepts({ ...wall("w1", [0, 0], [4, 0]), id: "x".repeat(199) });
  });

  it("validates walls", () => {
    accepts({ id: "w1", type: "wall", levelId: "l1", typeId: "brick-300", start: [0, 0], end: [4, 0], height: 2.8 });
    rejects({ id: "w1", type: "wall", levelId: "l1", typeId: "brick-300", start: [0, 0], end: [4, 0] }); // no height
    rejects({ ...wall("w1", [0, 0], [4, 0]), height: Infinity });
    rejects({ ...wall("w1", [0, 0], [4, 0]), typeId: "" });
    rejects({ ...wall("w1", [0, 0], [4, 0]), start: [0, 0, 0] });
    rejects({ ...wall("w1", [0, 0], [4, 0]), end: [4, "0"] });
    rejects({ ...wall("w1", [0, 0], [4, 0]), start: undefined });
  });

  it("validates columns, with an optional catalogue type", () => {
    accepts({ id: "c1", type: "column", levelId: "l1", position: [1, 1], width: 0.3, depth: 0.3, height: 2.8 });
    accepts({
      id: "c1",
      type: "column",
      levelId: "l1",
      typeId: "pillar-steel-150",
      position: [1, 1],
      width: 0.15,
      depth: 0.15,
      height: 2.8,
    });
    rejects({ id: "c1", type: "column", levelId: "l1", position: [1, 1], width: 0.3, depth: 0.3 });
    rejects({ id: "c1", type: "column", levelId: "l1", typeId: "", position: [1, 1], width: 0.3, depth: 0.3, height: 2.8 });
  });

  it("validates members, with an optional rise", () => {
    const base = {
      id: "m1",
      type: "member",
      levelId: "l1",
      typeId: "beam-steel-203",
      start: [0, 0],
      end: [4, 0],
      width: 0.133,
      depth: 0.203,
      elevation: 2.5,
    };
    accepts(base);
    accepts({ ...base, rise: 0.6 });
    accepts({ ...base, rise: -0.6 });
    rejects({ ...base, rise: "0.6" });
    rejects({ ...base, elevation: NaN });
    rejects({ ...base, end: [4] });
  });

  it("validates components", () => {
    const base = {
      id: "cp1",
      type: "component",
      levelId: "l1",
      typeId: "joint-base-plate",
      position: [1, 1],
      rotation: 0,
      elevation: 0,
      width: 0.3,
      depth: 0.3,
      height: 0.02,
    };
    accepts(base);
    rejects({ ...base, rotation: NaN });
    rejects({ ...base, typeId: undefined });
  });

  it("validates slabs, roofs and rooms by their point lists", () => {
    accepts({ id: "s1", type: "slab", levelId: "l1", points: points(3), thickness: 0.2 });
    rejects({ id: "s1", type: "slab", levelId: "l1", points: points(2), thickness: 0.2 });
    rejects({ id: "s1", type: "slab", levelId: "l1", points: points(3) });
    rejects({ id: "s1", type: "slab", levelId: "l1", points: [[0, 0], [1, 1], [2, NaN]], thickness: 0.2 });

    accepts({ id: "r1", type: "roof", levelId: "l1", points: points(64), rise: 1.2, overhang: 0.3 });
    rejects({ id: "r1", type: "roof", levelId: "l1", points: points(65), rise: 1.2, overhang: 0.3 });
    rejects({ id: "r1", type: "roof", levelId: "l1", points: points(4), rise: 1.2 });

    accepts({ id: "rm1", type: "room", levelId: "l1", name: "Lounge", points: points(64) });
    rejects({ id: "rm1", type: "room", levelId: "l1", name: "Lounge", points: points(65) });
    rejects({ id: "rm1", type: "room", levelId: "l1", name: "", points: points(4) });
  });

  it("validates doors and windows", () => {
    const base = { id: "d1", type: "door", levelId: "l1", hostId: "w1", offset: 1.5, width: 1, height: 2.1, sill: 0 };
    accepts(base);
    accepts({ ...base, type: "window", sill: 0.9 });
    rejects({ ...base, hostId: undefined });
    rejects({ ...base, offset: undefined });
    rejects({ ...base, width: "1" });
  });

  it("validates runs, including their system and point count", () => {
    const base = {
      id: "sr1",
      type: "run",
      levelId: "l1",
      system: "electrical",
      typeId: "cond-pvc-20",
      points: points(2),
      elevation: 2.6,
      slope: 0,
    };
    accepts(base);
    accepts({ ...base, points: points(256) });
    accepts({ ...base, system: "sewage", typeId: "pvc-dn110" });
    rejects({ ...base, points: points(1) });
    rejects({ ...base, points: points(257) });
    rejects({ ...base, system: "gas" });
    rejects({ ...base, typeId: "" });
    rejects({ ...base, slope: Infinity });
  });

  it("validates devices, with an optional host", () => {
    const base = {
      id: "sd1",
      type: "device",
      levelId: "l1",
      system: "electrical",
      typeId: "socket-uk",
      position: [3, 1],
      elevation: 0.3,
    };
    accepts(base);
    accepts({ ...base, hostId: "w1", offset: 1.5 });
    rejects({ ...base, system: "gas" });
    rejects({ ...base, hostId: "" });
    rejects({ ...base, offset: "1.5" });
    rejects({ ...base, position: [3] });
  });
});

describe("parseModel – whole-model behaviour", () => {
  it("accepts a wall-only model and an empty element list", () => {
    expect(parseModel(model([wall("w1", [0, 0], [4, 0])]))).not.toBeNull();
    expect(parseModel(model([]))).toEqual({ levels: [L1], elements: [] });
  });

  it("accepts every element kind in one model", () => {
    const m = everyElementModel();
    expect(parseModel(m)?.elements).toHaveLength(m.elements.length);
  });

  it("does not silently repair or clamp values", () => {
    const odd = wall("w1", [0, 0], [4, 0], { height: -1 });
    const parsed = parseModel({ levels: [L1], elements: [odd] });
    expect(parsed).not.toBeNull();
    expect((parsed?.elements[0] as typeof odd).height).toBe(-1);
  });
});
