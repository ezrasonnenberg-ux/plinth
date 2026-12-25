import { describe, expect, it } from "vitest";
import {
  MEMBER_ARC_MIN_RISE,
  OPENING_MARGIN,
  deviceAnchor,
  deviceIssue,
  devicePosition,
  dist,
  findElement,
  layoutOpenings,
  memberArc,
  memberCrown,
  memberLength,
  offsetPolygon,
  openingBox,
  openingIssue,
  openingsByHost,
  polygonArea,
  polygonCentroid,
  polygonPerimeter,
  polylineLength,
  removeElement,
  runEndElevation,
  runVertices,
  wallExtensions,
  wallVector,
} from "@/lib/bim/rules";
import { device, model, opening, room, run, wall } from "./helpers/fixtures";

const HOST = wall("w1", [0, 0], [4, 0]);

describe("dist / wallVector", () => {
  it("measures plan distance", () => {
    expect(dist([0, 0], [3, 4])).toBeCloseTo(5);
    expect(dist([1, 1], [1, 1])).toBe(0);
  });

  it("returns the run length and unit direction of a wall", () => {
    const v = wallVector(wall("w", [1, 1], [4, 5]));
    expect(v.dx).toBeCloseTo(3);
    expect(v.dz).toBeCloseTo(4);
    expect(v.len).toBeCloseTo(5);
    expect(v.ux).toBeCloseTo(0.6);
    expect(v.uz).toBeCloseTo(0.8);
  });

  it("falls back to +X for a zero-length wall instead of dividing by zero", () => {
    const v = wallVector(wall("w", [2, 2], [2, 2]));
    expect(v.len).toBe(0);
    expect(v.ux).toBe(1);
    expect(v.uz).toBe(0);
  });
});

describe("members (beams and arches)", () => {
  it("treats a member with no rise as straight", () => {
    expect(memberArc([0, 0], [4, 0], undefined)).toBeNull();
    expect(memberArc([0, 0], [4, 0], 0)).toBeNull();
    expect(memberLength({ start: [0, 0], end: [4, 0] })).toBeCloseTo(4);
  });

  it("ignores a rise below the arc threshold", () => {
    expect(MEMBER_ARC_MIN_RISE).toBeCloseTo(0.02);
    expect(memberArc([0, 0], [4, 0], MEMBER_ARC_MIN_RISE - 0.001)).toBeNull();
    expect(memberArc([0, 0], [4, 0], NaN)).toBeNull();
    expect(memberArc([0, 0], [4, 0], Infinity)).toBeNull();
    expect(memberArc([0, 0], [4, 0], MEMBER_ARC_MIN_RISE)).not.toBeNull();
  });

  it("ignores a member too short to arch", () => {
    expect(memberArc([0, 0], [0.01, 0], 1)).toBeNull();
  });

  it("solves the circle through a shallow arch", () => {
    const arc = memberArc([0, 0], [4, 0], 0.5);
    expect(arc).not.toBeNull();
    if (!arc) return;
    expect(arc.chord).toBeCloseTo(4);
    expect(arc.rise).toBeCloseTo(0.5);
    // r = (c²/4 + h²) / 2h
    const radius = (16 / 4 + 0.25) / 1;
    expect(arc.radius).toBeCloseTo(radius);
    expect(arc.halfAngle).toBeCloseTo(Math.asin(4 / (2 * radius)));
    // The arc is longer than its chord.
    const length = memberLength({ start: [0, 0], end: [4, 0], rise: 0.5 });
    expect(length).toBeCloseTo(2 * radius * arc.halfAngle);
    expect(length).toBeGreaterThan(4);
  });

  it("builds a semicircle when the rise is half the chord", () => {
    const arc = memberArc([0, 0], [4, 0], 2);
    expect(arc).not.toBeNull();
    if (!arc) return;
    expect(arc.radius).toBeCloseTo(2);
    expect(arc.halfAngle).toBeCloseTo(Math.PI / 2);
    expect(memberLength({ start: [0, 0], end: [4, 0], rise: 2 })).toBeCloseTo(Math.PI * 2);
  });

  it("clamps an over-tall rise to a semicircle", () => {
    const arc = memberArc([0, 0], [4, 0], 10);
    expect(arc).not.toBeNull();
    if (!arc) return;
    expect(arc.rise).toBeCloseTo(2);
    expect(arc.radius).toBeCloseTo(2);
    expect(arc.halfAngle).toBeCloseTo(Math.PI / 2);
  });

  it("keeps the sign of a sagging member", () => {
    const arc = memberArc([0, 0], [4, 0], -0.5);
    expect(arc).not.toBeNull();
    if (!arc) return;
    expect(arc.rise).toBeCloseTo(-0.5);
    expect(arc.radius).toBeCloseTo(4.25);
    // A sagging member crowns nothing above its soffit.
    expect(memberCrown({ rise: -0.5 })).toBe(0);
    expect(memberCrown({ rise: 0.7 })).toBeCloseTo(0.7);
    expect(memberCrown({})).toBe(0);
  });
});

describe("wall joins (extensions)", () => {
  const east = wall("east", [0, 0], [4, 0]);

  it("adds half the neighbour thickness where a wall meets it at an angle", () => {
    const north = wall("north", [0, 0], [0, 3]);
    expect(wallExtensions(east, [north])).toEqual([0.15, 0]);

    const south = wall("south", [4, 0], [4, -3]);
    expect(wallExtensions(east, [south])).toEqual([0, 0.15]);
  });

  it("uses the neighbour's own thickness", () => {
    const partition = wall("p", [0, 0], [0, 3], { typeId: "partition-100" });
    expect(wallExtensions(east, [partition])[0]).toBeCloseTo(0.05);
    const concrete = wall("c", [0, 0], [0, 3], { typeId: "concrete-200" });
    expect(wallExtensions(east, [concrete])[0]).toBeCloseTo(0.1);
  });

  it("takes the largest of several walls meeting at one point", () => {
    const thin = wall("thin", [0, 0], [0, 3], { typeId: "partition-100" });
    const thick = wall("thick", [0, 0], [0, -3]);
    expect(wallExtensions(east, [thin, thick])[0]).toBeCloseTo(0.15);
  });

  it("extends nothing for a collinear continuation", () => {
    const next = wall("next", [4, 0], [8, 0]);
    expect(wallExtensions(east, [next])).toEqual([0, 0]);
  });

  it("ignores walls on another level, walls that do not touch and itself", () => {
    expect(wallExtensions(east, [wall("other-level", [0, 0], [0, 3], { levelId: "l2" })])).toEqual([0, 0]);
    expect(wallExtensions(east, [wall("far", [10, 0], [10, 3])])).toEqual([0, 0]);
    expect(wallExtensions(east, [east])).toEqual([0, 0]);
    expect(wallExtensions(east, [wall("zero", [0, 0], [0, 0])])).toEqual([0, 0]);
  });
});

describe("openingBox – clamping an opening to its wall", () => {
  it("puts a door on the floor whatever sill was stored", () => {
    expect(openingBox(opening("d", "w1", { sill: 0.9, height: 2.1 }), HOST)).toEqual({ sill: 0, h: 2.1 });
  });

  it("keeps a window off the floor", () => {
    expect(openingBox(opening("wn", "w1", { type: "window", sill: 0.9, height: 1.2 }), HOST).sill).toBeCloseTo(0.9);
    expect(openingBox(opening("wn", "w1", { type: "window", sill: 0.01, height: 1.2 }), HOST).sill).toBeCloseTo(0.05);
    expect(openingBox(opening("wn", "w1", { type: "window", sill: -1, height: 1.2 }), HOST).sill).toBeCloseTo(0.05);
  });

  it("shortens an opening that would break through the head of the wall", () => {
    const tall = opening("wn", "w1", { type: "window", sill: 0.9, height: 5 });
    expect(openingBox(tall, HOST).h).toBeCloseTo(2.8 - 0.9 - 0.05);
  });

  it("leaves a too-short wall to openingIssue rather than clamping to zero", () => {
    const low = wall("low", [0, 0], [4, 0], { height: 0.5 });
    const win = opening("wn", "low", { type: "window", sill: 0.9, height: 1.2 });
    expect(openingBox(win, low).h).toBeLessThan(0);
  });
});

describe("openingIssue – placement validation", () => {
  it("accepts an opening that fits", () => {
    const door = opening("d", "w1", { offset: 2, width: 1, height: 2.1 });
    expect(openingIssue(HOST, [], door)).toBeNull();
  });

  it("rejects an opening that is too narrow", () => {
    const narrow = opening("d", "w1", { offset: 2, width: 0.05 });
    expect(openingIssue(HOST, [], narrow)).toBe("Opening is too narrow");
  });

  it("rejects an opening that runs past either end of the wall", () => {
    const nearStart = opening("d", "w1", { offset: 0.5, width: 1 });
    const nearEnd = opening("d", "w1", { offset: 3.6, width: 1 });
    expect(openingIssue(HOST, [], nearStart)).toBe("Opening does not fit within the wall length");
    expect(openingIssue(HOST, [], nearEnd)).toBe("Opening does not fit within the wall length");
  });

  it("honours the margin at both ends", () => {
    expect(OPENING_MARGIN).toBeCloseTo(0.1);
    // offset 0.6 with a 1 m door leaves exactly the margin at the start.
    const atMargin = opening("d", "w1", { offset: 0.6, width: 1 });
    expect(openingIssue(HOST, [], atMargin)).toBeNull();
    const insideMargin = opening("d", "w1", { offset: 0.59, width: 1 });
    expect(openingIssue(HOST, [], insideMargin)).toBe("Opening does not fit within the wall length");
  });

  it("rejects an opening that cannot fit the wall height", () => {
    const low = wall("low", [0, 0], [4, 0], { height: 0.2 });
    const door = opening("d", "low", { offset: 2, width: 1, height: 2.1 });
    expect(openingIssue(low, [], door)).toBe("Opening does not fit the wall height");
  });

  it("rejects an opening that overlaps a sibling on the same wall", () => {
    const existing = opening("d1", "w1", { offset: 2, width: 1 });
    const overlapping = opening("d2", "w1", { offset: 2.7, width: 1 });
    expect(openingIssue(HOST, [existing], overlapping)).toBe("Overlaps another opening");
    const clear = opening("d3", "w1", { offset: 3.2, width: 1 });
    expect(openingIssue(HOST, [existing], clear)).toBeNull();
  });

  it("ignores siblings on other walls and the candidate itself", () => {
    const elsewhere = opening("d1", "other-wall", { offset: 2, width: 1 });
    const candidate = opening("d2", "w1", { offset: 2, width: 1 });
    expect(openingIssue(HOST, [elsewhere], candidate)).toBeNull();
    expect(openingIssue(HOST, [candidate], candidate)).toBeNull();
  });
});

describe("layoutOpenings", () => {
  const long = wall("wl", [0, 0], [10, 0]);

  it("keeps only the openings that can be cut, sorted and non-overlapping", () => {
    const openings = [
      opening("a", "wl", { type: "window", offset: 6, width: 1.2, height: 1.2, sill: 0.9 }),
      opening("b", "wl", { offset: 2, width: 1 }),
      opening("c", "wl", { offset: 2.4, width: 1 }), // overlaps b
      opening("d", "wl", { offset: 0.5, width: 1 }), // breaks the start margin
      opening("e", "other", { offset: 8, width: 1 }), // another wall
      opening("f", "wl", { offset: 8, width: 1.4 }),
    ];
    expect(layoutOpenings(long, openings).map((o) => o.id)).toEqual(["b", "a", "f"]);
  });

  it("returns nothing for a wall with no openings", () => {
    expect(layoutOpenings(long, [])).toEqual([]);
  });
});

describe("openingsByHost", () => {
  it("groups openings by the wall they are hosted on", () => {
    const m = model([
      wall("w1", [0, 0], [4, 0]),
      wall("w2", [0, 0], [0, 4]),
      opening("d1", "w1", { offset: 1 }),
      opening("wn1", "w1", { type: "window", offset: 3 }),
      opening("d2", "w2", { offset: 2 }),
    ]);
    const grouped = openingsByHost(m);
    expect([...grouped.keys()].sort()).toEqual(["w1", "w2"]);
    expect(grouped.get("w1")?.map((o) => o.id)).toEqual(["d1", "wn1"]);
    expect(grouped.get("w2")?.map((o) => o.id)).toEqual(["d2"]);
  });

  it("leaves walls without openings out of the map", () => {
    expect(openingsByHost(model([wall("w1", [0, 0], [4, 0])])).size).toBe(0);
  });
});

describe("service runs", () => {
  it("measures a polyline by summing its segments", () => {
    expect(polylineLength([[0, 0], [3, 4]])).toBeCloseTo(5);
    expect(
      polylineLength([
        [0, 0],
        [3, 4],
        [3, 6],
      ]),
    ).toBeCloseTo(7);
    expect(polylineLength([[0, 0]])).toBe(0);
    expect(polylineLength([])).toBe(0);
  });

  it("applies the fall by cumulative plan distance", () => {
    const r = run(
      "r",
      [
        [0, 0],
        [5, 0],
        [5, 4],
      ],
      { elevation: 2.6, slope: -0.02 },
    );
    const vertices = runVertices(r);
    expect(vertices).toHaveLength(3);
    expect(vertices[0].y).toBeCloseTo(2.6);
    expect(vertices[1].y).toBeCloseTo(2.6 - 0.02 * 5);
    expect(vertices[2].y).toBeCloseTo(2.6 - 0.02 * 9);
    expect(runEndElevation(r)).toBeCloseTo(2.6 - 0.02 * 9);
  });

  it("keeps the ends level when there is no fall", () => {
    const r = run("r", [[0, 0], [4, 3]], { elevation: 2.4, slope: 0 });
    expect(runVertices(r).map((v) => v.y)).toEqual([2.4, 2.4]);
    expect(runEndElevation(r)).toBeCloseTo(2.4);
  });

  it("lets a vertical riser change level without adding plan distance", () => {
    const r = run(
      "r",
      [
        [0, 0],
        [4, 0],
        [4, 0],
      ],
      { elevation: 2.6, slope: -0.02 },
    );
    const vertices = runVertices(r);
    expect(vertices[1].y).toBeCloseTo(vertices[2].y);
  });
});

describe("service devices", () => {
  it("anchors a hosted device on its wall", () => {
    const host = wall("w1", [0, 0], [4, 0]);
    const anchor = deviceAnchor(device("d1", [9, 9], { hostId: "w1", offset: 1.5 }), host);
    expect(anchor).not.toBeNull();
    expect(anchor?.position[0]).toBeCloseTo(1.5);
    expect(anchor?.position[1]).toBeCloseTo(0);
    expect(anchor?.angle).toBeCloseTo(0);
    expect(anchor?.thickness).toBeCloseTo(0.3);
  });

  it("orients the anchor with a diagonal wall", () => {
    const host = wall("w1", [0, 0], [4, 4]);
    const anchor = deviceAnchor(device("d1", [0, 0], { hostId: "w1", offset: 2 }), host);
    expect(anchor?.position[0]).toBeCloseTo(Math.SQRT2);
    expect(anchor?.position[1]).toBeCloseTo(Math.SQRT2);
    expect(anchor?.angle).toBeCloseTo(-Math.PI / 4);
  });

  it("has no anchor for a free-standing device or a device whose wall is gone", () => {
    expect(deviceAnchor(device("d1", [1, 1]), undefined)).toBeNull();
    expect(deviceAnchor(device("d1", [1, 1]), wall("w1", [0, 0], [4, 0]))).toBeNull();
    expect(deviceAnchor(device("d1", [1, 1], { hostId: "w1", offset: 1 }), undefined)).toBeNull();
  });

  it("follows the host wall for its plan position", () => {
    const m = model([wall("w1", [0, 0], [4, 0])]);
    const hosted = device("d1", [9, 9], { hostId: "w1", offset: 2 });
    expect(devicePosition(m, hosted)[0]).toBeCloseTo(2);
    expect(devicePosition(m, hosted)[1]).toBeCloseTo(0);
    // Free-standing devices sit where they were placed.
    expect(devicePosition(m, device("d2", [7, 8]))).toEqual([7, 8]);
    // A device whose wall was deleted keeps its stored position.
    const orphan = device("d3", [5, 6], { hostId: "gone", offset: 2 });
    expect(devicePosition(m, orphan)).toEqual([5, 6]);
  });

  it("accepts a device inside its host wall", () => {
    const m = model([wall("w1", [0, 0], [4, 0])]);
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: 2 }))).toBeNull();
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: 0.05 }))).toBeNull();
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: 3.95 }))).toBeNull();
  });

  it("flags a device whose host wall is missing", () => {
    const m = model([wall("w1", [0, 0], [4, 0])]);
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "gone", offset: 2 }))).toBe("Host wall is missing");
    // A non-wall element cannot host a device either.
    const withRoom = model([room("r1", "Lounge", [[0, 0], [4, 0], [4, 4]])]);
    expect(deviceIssue(withRoom, device("d1", [0, 0], { hostId: "r1", offset: 2 }))).toBe("Host wall is missing");
  });

  it("flags a device outside the wall length", () => {
    const m = model([wall("w1", [0, 0], [4, 0])]);
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: 0 }))).toBe("Device is outside the wall length");
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: 4 }))).toBe("Device is outside the wall length");
    expect(deviceIssue(m, device("d1", [0, 0], { hostId: "w1", offset: -1 }))).toBe("Device is outside the wall length");
  });

  it("has nothing to say about a free-standing device", () => {
    expect(deviceIssue(model([]), device("d1", [0, 0]))).toBeNull();
  });
});

describe("polygons", () => {
  const square: [number, number][] = [
    [0, 0],
    [4, 0],
    [4, 4],
    [0, 4],
  ];

  it("computes area regardless of winding", () => {
    expect(polygonArea(square)).toBeCloseTo(16);
    expect(polygonArea([...square].reverse())).toBeCloseTo(16);
    expect(polygonArea([[0, 0], [4, 0], [0, 3]])).toBeCloseTo(6);
    expect(polygonArea([[0, 0], [4, 0]])).toBe(0);
    expect(polygonArea([])).toBe(0);
  });

  it("computes perimeter", () => {
    expect(polygonPerimeter(square)).toBeCloseTo(16);
    expect(polygonPerimeter([[0, 0], [4, 0], [0, 3]])).toBeCloseTo(12);
  });

  it("averages the vertices for the centroid", () => {
    expect(polygonCentroid(square)).toEqual([2, 2]);
    expect(polygonCentroid([])).toEqual([0, 0]);
  });

  it("offsets a polygon outward with mitre joints", () => {
    const grown = offsetPolygon(square, 1);
    expect(grown).toHaveLength(4);
    expect(polygonArea(grown)).toBeCloseTo(36); // (4 + 2·1)²
    // Every corner moves diagonally by 1 m on both axes.
    expect(grown.map(([x, z]) => [Math.round(x), Math.round(z)])).toEqual([
      [-1, -1],
      [5, -1],
      [5, 5],
      [-1, 5],
    ]);
  });

  it("offsets inward for a negative distance", () => {
    expect(polygonArea(offsetPolygon(square, -0.5))).toBeCloseTo(9);
  });

  it("is independent of winding", () => {
    expect(polygonArea(offsetPolygon([...square].reverse(), 1))).toBeCloseTo(36);
  });

  it("returns the polygon untouched for a zero offset or too few points", () => {
    expect(offsetPolygon(square, 0)).toBe(square);
    const line: [number, number][] = [
      [0, 0],
      [4, 0],
    ];
    expect(offsetPolygon(line, 1)).toBe(line);
  });

  it("keeps a sliver polygon finite at a sharp corner", () => {
    const sliver: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 0.1],
    ];
    const grown = offsetPolygon(sliver, 0.5);
    expect(grown).toHaveLength(3);
    expect(grown.flat().every((n) => Number.isFinite(n))).toBe(true);
  });
});

describe("model edits", () => {
  const door = opening("d1", "w1", { offset: 1 });
  const dev = device("sd1", [1, 0], { hostId: "w1", offset: 1 });
  const m = model([wall("w1", [0, 0], [4, 0]), door, dev, wall("w2", [0, 2], [4, 2])]);

  it("removes a wall together with the openings and devices hosted on it", () => {
    const after = removeElement(m, "w1");
    expect(after.elements.map((e) => e.id)).toEqual(["w2"]);
    // The original model is left alone.
    expect(m.elements).toHaveLength(4);
  });

  it("removes a single element and nothing else", () => {
    expect(removeElement(m, "w2").elements.map((e) => e.id)).toEqual(["w1", "d1", "sd1"]);
    expect(removeElement(m, "d1").elements.map((e) => e.id)).toEqual(["w1", "sd1", "w2"]);
  });

  it("returns the same model when the id is unknown", () => {
    expect(removeElement(m, "nope")).toBe(m);
  });

  it("looks up an element by id", () => {
    expect(findElement(m, "w1")?.type).toBe("wall");
    expect(findElement(m, "nope")).toBeUndefined();
    expect(findElement(m, null)).toBeUndefined();
    expect(findElement(m, "")).toBeUndefined();
  });
});
