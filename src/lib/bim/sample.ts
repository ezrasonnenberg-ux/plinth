import { uid } from "./id";
import type { BimElement, BimModel, Level, ServiceSystem, Vec2 } from "./types";

export function emptyModel(): BimModel {
  return { levels: [{ id: uid("lvl-"), name: "Level 1", elevation: 0 }], elements: [] };
}

/** A small two-storey house so the editor has something to show immediately. */
export function sampleModel(): BimModel {
  const l1: Level = { id: uid("lvl-"), name: "Level 1", elevation: 0 };
  const l2: Level = { id: uid("lvl-"), name: "Level 2", elevation: 3 };
  // The roof sits on its own level at the top of the level 2 walls (3.0 + 2.8):
  // a roof on a storey level would start at that storey's floor and be
  // swallowed by the walls it is meant to cover.
  const lr: Level = { id: uid("lvl-"), name: "Roof", elevation: 5.8 };
  const els: BimElement[] = [];

  const wall = (
    levelId: string,
    a: Vec2,
    b: Vec2,
    typeId = "brick-300",
    height = 2.8,
  ): string => {
    const id = uid("w-");
    els.push({ id, type: "wall", levelId, typeId, start: a, end: b, height });
    return id;
  };
  const opening = (
    levelId: string,
    hostId: string,
    type: "door" | "window",
    offset: number,
    width: number,
    height: number,
    sill: number,
  ) => {
    els.push({ id: uid("o-"), type, levelId, hostId, offset, width, height, sill });
  };
  /** A named room: its name labels the region in every view and schedule. */
  const room = (levelId: string, name: string, points: Vec2[]) => {
    els.push({ id: uid("rm-"), type: "room", levelId, name, points });
  };

  // ---- Level 1: 10 x 7 m footprint
  const south = wall(l1.id, [0, 0], [10, 0]);
  const east = wall(l1.id, [10, 0], [10, 7]);
  const north = wall(l1.id, [10, 7], [0, 7]);
  const west = wall(l1.id, [0, 7], [0, 0]);
  const hall = wall(l1.id, [5, 0], [5, 4.5], "partition-100");
  const kitchen = wall(l1.id, [5, 4.5], [10, 4.5], "partition-100");

  opening(l1.id, south, "door", 2.5, 1.0, 2.1, 0);
  opening(l1.id, south, "window", 7.5, 1.8, 1.4, 0.8);
  opening(l1.id, east, "window", 2.2, 1.2, 1.2, 0.9);
  opening(l1.id, east, "window", 5.6, 1.2, 1.2, 0.9);
  opening(l1.id, north, "window", 2.5, 1.8, 1.4, 0.8);
  opening(l1.id, north, "window", 7.5, 1.8, 1.4, 0.8);
  opening(l1.id, west, "window", 3.5, 2.4, 1.5, 0.6);
  opening(l1.id, hall, "door", 2.2, 0.9, 2.1, 0);
  opening(l1.id, kitchen, "door", 2.5, 0.9, 2.1, 0);

  // rooms on level 1: living room west of the hall wall, kitchen and bedroom east of it
  room(l1.id, "Living room", [
    [0, 0],
    [5, 0],
    [5, 7],
    [0, 7],
  ]);
  room(l1.id, "Kitchen", [
    [5, 0],
    [10, 0],
    [10, 4.5],
    [5, 4.5],
  ]);
  room(l1.id, "Bedroom", [
    [5, 4.5],
    [10, 4.5],
    [10, 7],
    [5, 7],
  ]);

  els.push({
    id: uid("s-"),
    type: "slab",
    levelId: l1.id,
    points: [
      [-0.2, -0.2],
      [10.2, -0.2],
      [10.2, 7.2],
      [-0.2, 7.2],
    ],
    thickness: 0.2,
  });
  // porch
  els.push({
    id: uid("s-"),
    type: "slab",
    levelId: l1.id,
    points: [
      [0.6, -2.4],
      [4.4, -2.4],
      [4.4, -0.2],
      [0.6, -0.2],
    ],
    thickness: 0.15,
  });
  for (const x of [0.9, 4.1]) {
    els.push({
      id: uid("c-"),
      type: "column",
      levelId: l1.id,
      typeId: "pillar-concrete-300",
      position: [x, -2.1],
      width: 0.25,
      depth: 0.25,
      height: 2.8,
    });
    // base plate under each porch post
    els.push({
      id: uid("j-"),
      type: "component",
      levelId: l1.id,
      typeId: "joint-base-plate",
      position: [x, -2.1],
      rotation: 0,
      elevation: 0,
      width: 0.35,
      depth: 0.35,
      height: 0.02,
    });
  }
  // shallow arched beam across the porch, springing from the post tops
  els.push({
    id: uid("bm-"),
    type: "member",
    levelId: l1.id,
    typeId: "beam-timber-75x200",
    start: [0.9, -2.1],
    end: [4.1, -2.1],
    width: 0.075,
    depth: 0.2,
    elevation: 2.5,
    rise: 0.35,
  });

  // ---- Level 2: slab (top at 3.0 m) + a smaller upper volume
  els.push({
    id: uid("s-"),
    type: "slab",
    levelId: l2.id,
    points: [
      [-0.2, -0.2],
      [10.2, -0.2],
      [10.2, 7.2],
      [-0.2, 7.2],
    ],
    thickness: 0.2,
  });
  const s2 = wall(l2.id, [0, 0], [10, 0], "brick-300", 2.8);
  const e2 = wall(l2.id, [10, 0], [10, 5], "brick-300", 2.8);
  const n2 = wall(l2.id, [10, 5], [0, 5], "brick-300", 2.8);
  const w2 = wall(l2.id, [0, 5], [0, 0], "brick-300", 2.8);
  const m2 = wall(l2.id, [5, 0], [5, 5], "partition-100", 2.8);
  opening(l2.id, s2, "window", 2.5, 1.2, 1.2, 0.9);
  opening(l2.id, s2, "window", 7.5, 1.2, 1.2, 0.9);
  opening(l2.id, e2, "window", 2.5, 1.8, 1.4, 0.8);
  opening(l2.id, n2, "window", 2.5, 1.2, 1.2, 0.9);
  opening(l2.id, n2, "window", 7.5, 1.2, 1.2, 0.9);
  opening(l2.id, w2, "window", 2.5, 1.8, 1.4, 0.8);
  opening(l2.id, m2, "door", 2.5, 0.9, 2.1, 0);

  // rooms on level 2: a bedroom either side of the partition
  room(l2.id, "Bedroom 1", [
    [0, 0],
    [5, 0],
    [5, 5],
    [0, 5],
  ]);
  room(l2.id, "Bedroom 2", [
    [5, 0],
    [10, 0],
    [10, 5],
    [5, 5],
  ]);

  // ---- services on level 1: electrical, plumbing and sewage
  const run = (
    system: ServiceSystem,
    typeId: string,
    points: Vec2[],
    elevation: number,
    slope = 0,
  ) => {
    els.push({ id: uid("r-"), type: "run", levelId: l1.id, system, typeId, points, elevation, slope });
  };
  const device = (
    system: ServiceSystem,
    typeId: string,
    position: Vec2,
    elevation: number,
    host?: { id: string; offset: number },
  ) => {
    els.push({
      id: uid("d-"),
      type: "device",
      levelId: l1.id,
      system,
      typeId,
      position,
      elevation,
      ...(host ? { hostId: host.id, offset: host.offset } : {}),
    });
  };

  // Electrical: board + sockets + switches on walls, ceiling lights, conduits at 2.6 m
  device("electrical", "db-12", [5, 0.6], 1.4, { id: hall, offset: 0.6 });
  device("electrical", "socket-schuko", [4.2, 0], 0.3, { id: south, offset: 4.2 });
  device("electrical", "socket-schuko", [4.5, 7], 0.3, { id: north, offset: 5.5 });
  device("electrical", "socket-schuko", [10, 1.2], 0.3, { id: east, offset: 1.2 });
  device("electrical", "switch-1g", [5, 1.4], 1.1, { id: hall, offset: 1.4 });
  device("electrical", "light-panel", [2.5, 3.5], 2.6);
  device("electrical", "light-panel", [7.5, 5.75], 2.6);
  run("electrical", "cond-pvc-20", [[5, 0.75], [5, 4.5], [7.5, 4.5], [7.5, 5.75]], 2.6);
  run("electrical", "cond-pvc-20", [[5, 0.75], [2.5, 0.75], [2.5, 3.5]], 2.6);

  // Plumbing: heater + basin + shower, hot and cold lines at 2.4 m
  device("plumbing", "water-heater", [9.3, 6.4], 0);
  device("plumbing", "basin", [9, 4.5], 0.85, { id: kitchen, offset: 4.0 });
  device("plumbing", "shower", [0, 5], 1.0, { id: west, offset: 2.0 });
  run("plumbing", "pex-dn20", [[9.3, 6.4], [8.5, 6.4], [8.5, 5], [0.2, 5]], 2.4);
  run("plumbing", "pex-dn16", [[9.3, 6.4], [9, 6.4], [9, 4.5]], 2.4);

  // Sewage: WC + floor drain, waste lines falling 1.5–2 % towards the outside
  device("sewage", "wc-floor", [4.3, 6.3], 0);
  device("sewage", "floor-drain", [8.4, 6.1], 0);
  run("sewage", "pvc-dn110", [[4.3, 6.3], [4.3, -0.5]], 0.15, -0.015);
  run("sewage", "pvc-dn50", [[8.4, 6.1], [8.4, 4.9], [10.3, 4.9]], 0.15, -0.02);

  // ---- hip roof over the upper volume (0.45 m eave overhang)
  els.push({
    id: uid("r-"),
    type: "roof",
    levelId: lr.id,
    points: [
      [0, 0],
      [10, 0],
      [10, 5],
      [0, 5],
    ],
    rise: 2.6,
    overhang: 0.45,
  });

  return { levels: [l1, l2, lr], elements: els };
}
