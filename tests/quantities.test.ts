import { describe, expect, it } from "vitest";
import {
  buildSchedules,
  roofSurfaceArea,
  schedulesToCsv,
  summarize,
  wallMetrics,
  type ScheduleTable,
} from "@/lib/bim/quantities";
import { computeMarks } from "@/lib/bim/types";
import { everyElementModel, member, model, opening, room, singleStoreyHouse, slab, wall } from "./helpers/fixtures";

const square: [number, number][] = [
  [0, 0],
  [6, 0],
  [6, 4],
  [0, 4],
];

describe("wallMetrics", () => {
  it("takes the door area out of the brick wall it is cut into", () => {
    const m = model([
      wall("w1", [0, 0], [10, 0]),
      opening("d1", "w1", { offset: 5, width: 1, height: 2.1 }),
    ]);
    const [metrics] = wallMetrics(m);
    expect(metrics.len).toBeCloseTo(10);
    expect(metrics.gross).toBeCloseTo(28);
    expect(metrics.openingArea).toBeCloseTo(2.1);
    expect(metrics.net).toBeCloseTo(25.9);
    expect(metrics.volume).toBeCloseTo(25.9 * 0.3);
  });

  it("uses the thickness of each wall's own type", () => {
    const m = model([
      wall("brick", [0, 0], [4, 0]),
      wall("partition", [0, 2], [4, 2], { typeId: "partition-100" }),
    ]);
    const [brick, partition] = wallMetrics(m);
    expect(brick.volume).toBeCloseTo(4 * 2.8 * 0.3);
    expect(partition.volume).toBeCloseTo(4 * 2.8 * 0.1);
  });

  it("deducts a window at the height it is actually cut to", () => {
    const m = model([
      wall("w1", [0, 0], [4, 0]),
      opening("wn1", "w1", { type: "window", offset: 2, width: 1.2, height: 5, sill: 0.9 }),
    ]);
    const [metrics] = wallMetrics(m);
    // Clamped to 2.8 – 0.9 – 0.05 = 1.85 rather than the stored 5 m.
    expect(metrics.openingArea).toBeCloseTo(1.2 * 1.85);
    expect(metrics.net).toBeCloseTo(4 * 2.8 - 1.2 * 1.85);
  });

  it("ignores openings that cannot be cut into the wall", () => {
    const m = model([
      wall("w1", [0, 0], [4, 0]),
      opening("d1", "w1", { offset: 99, width: 1 }),
      opening("d2", "other-wall", { offset: 1, width: 1 }),
    ]);
    expect(wallMetrics(m)[0].openingArea).toBe(0);
  });

  it("reports one row per wall and nothing for other elements", () => {
    const m = model([
      wall("w1", [0, 0], [4, 0]),
      room("r1", "Lounge", square),
      slab("s1", square),
    ]);
    expect(wallMetrics(m)).toHaveLength(1);
  });
});

describe("roofSurfaceArea", () => {
  it("matches the footprint when the roof is flat and has no eaves", () => {
    expect(roofSurfaceArea(square, 0, 0)).toBeCloseTo(24);
  });

  it("grows with the rise", () => {
    const low = roofSurfaceArea(square, 0.3, 0.5);
    const high = roofSurfaceArea(square, 0.3, 2);
    expect(low).toBeGreaterThan(roofSurfaceArea(square, 0.3, 0));
    expect(high).toBeGreaterThan(low);
  });

  it("grows with the eave overhang", () => {
    const tight = roofSurfaceArea(square, 0, 1.2);
    const deep = roofSurfaceArea(square, 0.6, 1.2);
    expect(deep).toBeGreaterThan(tight);
  });
});

describe("summarize", () => {
  it("totals the single-storey house", () => {
    const s = summarize(singleStoreyHouse());
    expect(s.walls).toBe(5);
    expect(s.doors).toBe(1);
    expect(s.windows).toBe(1);
    expect(s.columns).toBe(0);
    expect(s.members).toBe(0);
    expect(s.roofs).toBe(0);
    expect(s.rooms).toBe(0);
    // 23.38 + 19.6 + 28 + 19.6 + 19.6 – the south wall loses its door and window.
    expect(s.wallArea).toBeCloseTo(110.18);
    expect(s.wallVolume).toBeCloseTo(29.134);
  });

  it("totals a model holding every element kind", () => {
    const m = everyElementModel();
    const s = summarize(m);
    expect(s.walls).toBe(1);
    expect(s.wallArea).toBeCloseTo(13.26); // 16.8 – 2.1 – 1.44
    expect(s.wallVolume).toBeCloseTo(13.26 * 0.3);
    expect(s.columns).toBe(1);
    expect(s.members).toBe(1);
    expect(s.memberLength).toBeCloseTo(6);
    expect(s.components).toBe(1);
    expect(s.doors).toBe(1);
    expect(s.windows).toBe(1);
    expect(s.slabArea).toBeCloseTo(24);
    expect(s.slabVolume).toBeCloseTo(24 * 0.2);
    expect(s.roofs).toBe(1);
    expect(s.roofArea).toBeCloseTo(roofSurfaceArea(square, 0.3, 1.2));
    expect(s.rooms).toBe(1);
    expect(s.roomArea).toBeCloseTo(24);
  });

  it("adds up an arched member by its arc length", () => {
    const arched = summarize(model([member("m1", [0, 0], [4, 0], { rise: 0.5 })]));
    expect(arched.members).toBe(1);
    expect(arched.memberLength).toBeGreaterThan(4);
  });

  it("is all zeroes for an empty model", () => {
    const s = summarize(model([]));
    expect(Object.values(s).every((n) => n === 0)).toBe(true);
  });
});

describe("buildSchedules", () => {
  const tables = buildSchedules(singleStoreyHouse());
  const byId = (id: string): ScheduleTable => {
    const table = tables.find((t) => t.id === id);
    expect(table, `no schedule "${id}"`).toBeDefined();
    return table as ScheduleTable;
  };

  it("produces the eight standard schedules in a stable order", () => {
    expect(tables.map((t) => t.id)).toEqual([
      "walls",
      "openings",
      "columns",
      "members",
      "components",
      "slabs",
      "roofs",
      "rooms",
    ]);
    for (const t of tables) expect(t.title.length).toBeGreaterThan(0);
  });

  it("gives every row and footer the width of its header", () => {
    for (const t of tables) {
      for (const row of t.rows) expect(row, t.id).toHaveLength(t.headers.length);
      if (t.footer) expect(t.footer, `${t.id} footer`).toHaveLength(t.headers.length);
    }
  });

  it("lists each wall with its mark, level, type, net area and volume", () => {
    const walls = byId("walls");
    expect(walls.rows).toHaveLength(5);
    expect(walls.rows[0][0]).toMatch(/^W-\d{2}$/);
    expect(walls.rows[0][1]).toBe("Level 1");
    expect(walls.rows[0][2]).toBe("Exterior – Brick 300");
    expect(walls.rows[0][3]).toBe("10.00");
    expect(walls.rows[0][4]).toBe("2.80");
    expect(walls.rows[0][5]).toBe("23.38"); // 28 – door 2.1 – window 2.52
    expect(walls.rows[0][6]).toBe("7.014");
    expect(walls.footer?.[0]).toBe("5 walls");
    expect(walls.footer?.[3]).toBe("41.00"); // 10 + 7 + 10 + 7 + 7
    expect(walls.footer?.[5]).toBe("110.18");
    expect(walls.footer?.[6]).toBe("29.134");
  });

  it("groups doors and windows by size in the openings schedule", () => {
    const openings = byId("openings");
    expect(openings.rows).toEqual([
      ["Door", "1.00", "2.10", "0.00", "1"],
      ["Window", "1.80", "1.40", "0.80", "1"],
    ]);
    expect(openings.footer).toEqual(["Total", "", "", "", "2"]);
  });

  it("counts equal openings together", () => {
    const m = model([
      wall("w1", [0, 0], [10, 0]),
      opening("d1", "w1", { offset: 2, width: 0.9, height: 2.1 }),
      opening("d2", "w1", { offset: 5, width: 0.9, height: 2.1 }),
      opening("d3", "w1", { offset: 8, width: 0.9, height: 2.1 }),
    ]);
    const openings = buildSchedules(m).find((t) => t.id === "openings");
    expect(openings?.rows).toEqual([["Door", "0.90", "2.10", "0.00", "3"]]);
  });

  it("states the count in each schedule footer, even when empty", () => {
    const empty = buildSchedules(model([wall("w1", [0, 0], [4, 0])]));
    expect(empty.find((t) => t.id === "columns")?.rows).toEqual([]);
    expect(empty.find((t) => t.id === "columns")?.footer?.[0]).toBe("0 columns");
    expect(empty.find((t) => t.id === "members")?.footer?.[0]).toBe("0 members");
    expect(empty.find((t) => t.id === "slabs")?.footer?.[0]).toBe("0 slabs");
    expect(empty.find((t) => t.id === "roofs")?.footer?.[0]).toBe("0 roofs");
    expect(empty.find((t) => t.id === "rooms")?.footer?.[0]).toBe("0 rooms");
  });

  it("prints the level name for every element and a dash when it is unknown", () => {
    const m = model([wall("w1", [0, 0], [4, 0], { levelId: "gone" })]);
    expect(buildSchedules(m).find((t) => t.id === "walls")?.rows[0][1]).toBe("–");
  });

  it("schedules rooms by name and sloped roof area", () => {
    const s = buildSchedules(everyElementModel());
    expect(s.find((t) => t.id === "rooms")?.rows[0][1]).toBe("Lounge");
    expect(s.find((t) => t.id === "rooms")?.rows[0][3]).toBe("24.00");
    expect(s.find((t) => t.id === "slabs")?.rows[0][4]).toBe("24.00");
    expect(s.find((t) => t.id === "slabs")?.rows[0][5]).toBe("4.800");
    const roofSurface = roofSurfaceArea(square, 0.3, 1.2);
    expect(s.find((t) => t.id === "roofs")?.rows[0][4]).toBe(roofSurface.toFixed(2));
  });
});

describe("schedulesToCsv", () => {
  it("writes one CSV block per table, separated by a blank line", () => {
    const tables: ScheduleTable[] = [
      {
        id: "a",
        title: "Wall schedule",
        headers: ["Mark", "Net area (m²)"],
        rows: [
          ["W-01", "23.38"],
          ["W-02", "19.60"],
        ],
        footer: ["2 walls", "42.98"],
      },
      { id: "b", title: "Room schedule", headers: ["Mark", "Name"], rows: [["RM-01", "Lounge"]] },
    ];
    expect(schedulesToCsv(tables)).toBe(
      [
        "Wall schedule",
        "Mark,Net area (m²)",
        "W-01,23.38",
        "W-02,19.60",
        "2 walls,42.98",
        "",
        "Room schedule",
        "Mark,Name",
        "RM-01,Lounge",
      ].join("\n"),
    );
  });

  it("quotes cells containing a comma, a quote or a newline and doubles inner quotes", () => {
    const tables: ScheduleTable[] = [
      {
        id: "a",
        title: "Table, with comma",
        headers: ["Note"],
        rows: [['say "hi"'], ["a,b"], ["two\nlines"], ["plain"]],
      },
    ];
    expect(schedulesToCsv(tables)).toBe(
      ['"Table, with comma"', "Note", '"say ""hi"""', '"a,b"', '"two\nlines"', "plain"].join("\n"),
    );
  });

  it("omits the footer line when a table has none", () => {
    const csv = schedulesToCsv([{ id: "a", title: "T", headers: ["H"], rows: [["v"]] }]);
    expect(csv).toBe("T\nH\nv");
    expect(csv.split("\n")).toHaveLength(3);
  });

  it("returns an empty string for no tables", () => {
    expect(schedulesToCsv([])).toBe("");
  });

  it("exports the live model's schedules without losing a column", () => {
    const csv = schedulesToCsv(buildSchedules(singleStoreyHouse()));
    const lines = csv.split("\n");
    expect(lines).toContain("Wall schedule");
    expect(lines).toContain("Door & window schedule");
    expect(lines).toContain("Total,,,,2");
    expect(csv).not.toMatch(/undefined/);
  });
});

describe("computeMarks", () => {
  it("numbers each element type independently", () => {
    const m = model([
      wall("w1", [0, 0], [4, 0]),
      opening("d1", "w1", { offset: 1 }),
      opening("wn1", "w1", { type: "window", offset: 3 }),
      wall("w2", [0, 2], [4, 2]),
      member("m1", [0, 0], [4, 0]),
    ]);
    const marks = computeMarks(m);
    expect(marks.get("w1")).toBe("W-01");
    expect(marks.get("w2")).toBe("W-02");
    expect(marks.get("d1")).toBe("D-01");
    expect(marks.get("wn1")).toBe("WN-01");
    expect(marks.get("m1")).toBe("BM-01");
  });

  it("keeps three digits on the hundredth wall", () => {
    const walls = Array.from({ length: 100 }, (_, i) => wall(`w${i}`, [0, i], [4, i]));
    const marks = computeMarks(model(walls));
    expect(marks.get("w0")).toBe("W-01");
    expect(marks.get("w9")).toBe("W-10");
    expect(marks.get("w99")).toBe("W-100");
  });
});
