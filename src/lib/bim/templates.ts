import { uid } from "./id";
import type { BimElement, BimModel, Level, ServiceSystem, Vec2 } from "./types";
import { isDevice, isMember, isOpening, isRoof, isRun, itemTypeById } from "./types";
import { sampleModel } from "./sample";

/**
 * Layout templates: ready-made first designs.
 *
 * The biggest usability gap in a blank modeller is the blank canvas. These are
 * complete, editable models – not images – so a new user starts from a real
 * building and learns the tools by changing it instead of drawing from zero.
 */

export interface TemplateDef {
  id: string;
  name: string;
  area: string;
  blurb: string;
  build: () => BimModel;
}

/**
 * Compact authoring helper so a whole layout fits in a few lines.
 *
 * Starts on "Level 1" at elevation 0. `level(name, elevation)` adds another
 * storey and makes it the target of every helper from then on, so a
 * multi-storey building is written one floor at a time, top to bottom.
 */
export function draft() {
  const levels: Level[] = [];
  const els: BimElement[] = [];
  let active: Level = { id: uid("lvl-"), name: "Level 1", elevation: 0 };
  levels.push(active);

  /** Add a storey above the current one and switch authoring to it. */
  const level = (name: string, elevation: number) => {
    active = { id: uid("lvl-"), name, elevation };
    levels.push(active);
    return active.id;
  };
  const wall = (a: Vec2, b: Vec2, typeId = "brick-300", height = 2.8) => {
    const id = uid("w-");
    els.push({ id, type: "wall", levelId: active.id, typeId, start: a, end: b, height });
    return id;
  };
  const opening = (
    hostId: string,
    type: "door" | "window",
    offset: number,
    width: number,
    height: number,
    sill: number,
  ) => {
    els.push({ id: uid("o-"), type, levelId: active.id, hostId, offset, width, height, sill });
  };
  const slab = (points: Vec2[], thickness = 0.2) => {
    els.push({ id: uid("s-"), type: "slab", levelId: active.id, points, thickness });
  };
  /** A named room: its name labels the region in every view and schedule. */
  const room = (name: string, points: Vec2[]) => {
    els.push({ id: uid("rm-"), type: "room", levelId: active.id, name, points });
  };
  /** Four exterior walls of a rectangle; returns their ids in S, E, N, W order. */
  const rect = (x0: number, z0: number, x1: number, z1: number) => ({
    s: wall([x0, z0], [x1, z0]),
    e: wall([x1, z0], [x1, z1]),
    n: wall([x1, z1], [x0, z1]),
    w: wall([x0, z1], [x0, z0]),
  });
  const surround = (x0: number, z0: number, x1: number, z1: number, pad = 0.15) =>
    slab([
      [x0 - pad, z0 - pad],
      [x1 + pad, z0 - pad],
      [x1 + pad, z1 + pad],
      [x0 - pad, z1 + pad],
    ]);
  const column = (position: Vec2, height = 2.8, size = 0.25, typeId?: string) => {
    els.push({
      id: uid("c-"),
      type: "column",
      levelId: active.id,
      position,
      width: size,
      depth: size,
      height,
      ...(typeId ? { typeId } : {}),
    });
  };
  /** Catalogue beam / member between two plan points; `rise` arches it off the soffit. */
  const member = (
    a: Vec2,
    b: Vec2,
    typeId = "beam-timber-75x200",
    elevation = 2.5,
    rise = 0,
  ) => {
    const t = itemTypeById(typeId);
    els.push({
      id: uid("bm-"),
      type: "member",
      levelId: active.id,
      typeId,
      start: a,
      end: b,
      width: t.width,
      depth: t.depth,
      elevation,
      rise,
    });
  };
  /** Catalogue point item – plate, cleat, bracket – standing on `elevation`. */
  const joint = (
    position: Vec2,
    typeId = "joint-base-plate",
    elevation = 0,
    rotation = 0,
  ) => {
    const t = itemTypeById(typeId);
    els.push({
      id: uid("j-"),
      type: "component",
      levelId: active.id,
      typeId,
      position,
      rotation,
      elevation,
      width: t.width,
      depth: t.depth,
      height: t.defaultHeight,
    });
  };
  /** Hipped roof: the eaves grow by `overhang` around `points`, rising to an apex. */
  const roof = (points: Vec2[], rise: number, overhang = 0.4) => {
    els.push({ id: uid("rf-"), type: "roof", levelId: active.id, points, rise, overhang });
  };
  const run = (
    system: ServiceSystem,
    typeId: string,
    points: Vec2[],
    elevation: number,
    slope = 0,
  ) => {
    els.push({ id: uid("sr-"), type: "run", levelId: active.id, system, typeId, points, elevation, slope });
  };
  /** Wall-hosted devices pass `host` so they follow the wall face they sit on. */
  const device = (
    system: ServiceSystem,
    typeId: string,
    position: Vec2,
    elevation: number,
    host?: { id: string; offset: number },
  ) => {
    els.push({
      id: uid("sd-"),
      type: "device",
      levelId: active.id,
      system,
      typeId,
      position,
      elevation,
      ...(host ? { hostId: host.id, offset: host.offset } : {}),
    });
  };

  return {
    level,
    wall,
    opening,
    slab,
    room,
    rect,
    surround,
    column,
    member,
    joint,
    roof,
    run,
    device,
    build: (): BimModel => ({ levels, elements: els }),
  };
}

/** The authoring helper above, for generators that build a model outside this file. */
export type Draft = ReturnType<typeof draft>;

function studio() {
  const d = draft();
  const r = d.rect(0, 0, 6, 5);
  d.surround(0, 0, 6, 5);
  d.opening(r.s, "door", 1.2, 0.9, 2.1, 0); // entry
  d.opening(r.s, "window", 4.4, 1.8, 1.4, 0.8);
  d.opening(r.n, "window", 3, 1.8, 1.4, 0.8);
  d.opening(r.e, "window", 2.5, 1.2, 1.2, 0.9);
  const bathA = d.wall([3.6, 2.6], [6, 2.6], "partition-100"); // bathroom
  const bathB = d.wall([3.6, 2.6], [3.6, 5], "partition-100");
  d.opening(bathA, "door", 1.2, 0.8, 2.1, 0);
  void bathB;
  // the studio is the L-shaped remainder west and north of the bathroom
  d.room("Studio", [
    [0, 0],
    [6, 0],
    [6, 2.6],
    [3.6, 2.6],
    [3.6, 5],
    [0, 5],
  ]);
  d.room("Bathroom", [
    [3.6, 2.6],
    [6, 2.6],
    [6, 5],
    [3.6, 5],
  ]);
  return d.build();
}

function apartment() {
  const d = draft();
  const r = d.rect(0, 0, 9, 7);
  d.surround(0, 0, 9, 7);
  d.opening(r.s, "door", 1.2, 0.9, 2.1, 0); // entry
  d.opening(r.s, "window", 6.5, 1.8, 1.4, 0.8); // living
  d.opening(r.n, "window", 3, 1.8, 1.4, 0.8); // kitchen
  d.opening(r.e, "window", 1.8, 1.2, 1.2, 0.9); // bedroom 1
  d.opening(r.e, "window", 5.4, 1.2, 1.2, 0.9); // bedroom 2
  d.opening(r.w, "window", 3.5, 1.8, 1.4, 0.8);
  const spine = d.wall([4.5, 0], [4.5, 7], "partition-100");
  d.wall([4.5, 3.5], [9, 3.5], "partition-100");
  d.opening(spine, "door", 1.5, 0.9, 2.1, 0); // bedroom 1
  d.opening(spine, "door", 5.5, 0.9, 2.1, 0); // bedroom 2
  d.room("Living room", [
    [0, 0],
    [4.5, 0],
    [4.5, 7],
    [0, 7],
  ]);
  d.room("Bedroom 1", [
    [4.5, 0],
    [9, 0],
    [9, 3.5],
    [4.5, 3.5],
  ]);
  d.room("Bedroom 2", [
    [4.5, 3.5],
    [9, 3.5],
    [9, 7],
    [4.5, 7],
  ]);
  return d.build();
}

function office() {
  const d = draft();
  const r = d.rect(0, 0, 12, 8);
  d.surround(0, 0, 12, 8);
  d.opening(r.s, "door", 6, 1.2, 2.1, 0); // entrance
  d.opening(r.s, "window", 2.5, 1.8, 1.4, 0.9);
  d.opening(r.s, "window", 9.5, 1.8, 1.4, 0.9);
  d.opening(r.n, "window", 3, 1.8, 1.4, 0.9);
  d.opening(r.n, "window", 9, 1.8, 1.4, 0.9);
  d.opening(r.e, "window", 4, 1.8, 1.4, 0.9);
  const meeting = d.wall([6, 0], [6, 5], "partition-100"); // meeting room
  d.opening(meeting, "door", 2.5, 0.9, 2.1, 0);
  d.room("Meeting room", [
    [6, 0],
    [12, 0],
    [12, 5],
    [6, 5],
  ]);
  d.room("Open office", [
    [0, 0],
    [6, 0],
    [6, 5],
    [12, 5],
    [12, 8],
    [0, 8],
  ]);
  return d.build();
}

function garage() {
  const d = draft();
  const r = d.rect(0, 0, 6, 5);
  d.surround(0, 0, 6, 5, 0.1);
  d.slab(
    [
      [0.2, 5.2],
      [5.8, 5.2],
      [5.8, 7],
      [0.2, 7],
    ],
    0.15,
  ); // apron
  d.opening(r.s, "door", 3, 1.8, 2.2, 0); // vehicle door
  d.opening(r.n, "window", 3, 0.6, 0.6, 1.5);
  d.room("Garage", [
    [0, 0],
    [6, 0],
    [6, 5],
    [0, 5],
  ]);
  return d.build();
}

/**
 * The showcase house: one building that exercises the whole product.
 *
 * Two full storeys plus a roof level, brick perimeter with openings on all four
 * elevations, partitions and doors on both floors, a covered porch carried on
 * columns, a hipped roof with eaves, and electrical, plumbing and sewage
 * services on both levels. It is the model behind the home-page render and a
 * complete drawing set falls out of it. Metres; north is -z, so the porch and
 * the entrance door are on the north side (top of the plan), level 2 sits at
 * 3.0 m and the roof level at 5.8 m.
 */
function showcase() {
  const d = draft();

  // ---- Level 1: 12 × 8 m ground floor with a covered porch on the north side
  const r1 = d.rect(0, 0, 12, 8);
  d.surround(0, 0, 12, 8);
  d.opening(r1.s, "door", 6, 1.2, 2.1, 0); // entrance under the porch
  d.opening(r1.s, "window", 2.2, 1.8, 1.4, 0.8); // living room
  d.opening(r1.s, "window", 9.8, 1.8, 1.4, 0.8); // dining
  d.opening(r1.e, "window", 2, 1.2, 1.2, 0.9); // kitchen
  d.opening(r1.e, "door", 4.6, 0.9, 2.1, 0); // garden door
  d.opening(r1.e, "window", 6.8, 1.2, 1.2, 0.9); // utility
  d.opening(r1.n, "window", 3, 1.8, 1.4, 0.8);
  d.opening(r1.n, "window", 9, 1.8, 1.4, 0.8);
  d.opening(r1.w, "window", 4, 2.4, 1.5, 0.6); // picture window

  // porch slab + two catalogue pillars carrying the upper floor; each pillar
  // stands on a base plate and the pair is tied by a shallow arched timber beam
  d.slab(
    [
      [3.6, -2.4],
      [8.4, -2.4],
      [8.4, -0.2],
      [3.6, -0.2],
    ],
    0.15,
  );
  for (const x of [4.1, 7.9]) {
    d.column([x, -2.1], 2.8, 0.3, "pillar-concrete-300");
    d.joint([x, -2.1], "joint-base-plate");
  }
  d.member([4.1, -2.1], [7.9, -2.1], "beam-timber-75x200", 2.5, 0.3);

  // interior: entrance hall wall + utility / bathroom behind it
  const hall = d.wall([7, 0], [7, 5.5], "partition-100");
  const utility = d.wall([7, 5.5], [12, 5.5], "partition-100");
  d.opening(hall, "door", 2, 0.9, 2.1, 0);
  d.opening(utility, "door", 2.5, 0.9, 2.1, 0);

  // ---- Level 1 services
  // Electrical: board and switch in the hall, sockets round the perimeter,
  // ceiling lights in each room and conduits at 2.6 m.
  d.device("electrical", "db-12", [7, 0.4], 1.4, { id: hall, offset: 0.4 });
  d.device("electrical", "switch-1g", [7, 1.2], 1.1, { id: hall, offset: 1.2 });
  d.device("electrical", "socket-schuko", [4.2, 0], 0.3, { id: r1.s, offset: 4.2 });
  d.device("electrical", "socket-schuko", [8, 0], 0.3, { id: r1.s, offset: 8 });
  d.device("electrical", "socket-schuko", [3, 8], 0.3, { id: r1.n, offset: 9 });
  d.device("electrical", "socket-schuko", [0, 6.5], 0.3, { id: r1.w, offset: 1.5 });
  d.device("electrical", "light-panel", [3.5, 2.5], 2.6);
  d.device("electrical", "light-panel", [3.5, 5.5], 2.6);
  d.device("electrical", "light-panel", [9.5, 2.5], 2.6);
  d.device("electrical", "light-panel", [9.5, 6.8], 2.6);
  // Conduits run just clear of the hall wall and cross it at the centre of the
  // doorway, then carry on across the utility door to the far lights.
  d.run("electrical", "cond-pvc-20", [[6.85, 0.5], [6.85, 2.0], [9.5, 2.0], [9.5, 6.8]], 2.6);
  d.run("electrical", "cond-pvc-20", [[6.75, 0.5], [6.75, 2.5], [3.5, 2.5], [3.5, 5.5]], 2.6);

  // Plumbing: heater, basin and shower in the bathroom, supply lines at 2.4 m.
  // The main runs down the west wall to the living area, clear of the partitions.
  d.device("plumbing", "water-heater", [11.4, 7.4], 0);
  d.device("plumbing", "basin", [11, 5.5], 0.85, { id: utility, offset: 4 });
  d.device("plumbing", "shower", [10.5, 8], 1.0, { id: r1.n, offset: 1.5 });
  d.run(
    "plumbing",
    "pex-dn20",
    [[11.4, 7.4], [9.5, 7.4], [9.5, 5.85], [0.35, 5.85], [0.35, 2.5]],
    2.4,
  );
  d.run("plumbing", "pex-dn16", [[11.4, 7.4], [11, 7.4], [11, 5.56]], 2.4);
  d.run("plumbing", "pex-dn16", [[11.4, 7.4], [10.5, 7.4], [10.5, 7.85]], 2.4);

  // Sewage: WC + floor drain in the bathroom. Both wastes leave the bathroom
  // through the utility doorway, run down the kitchen side of the utility wall
  // and fall out through the garden door — the only opening at drain level.
  d.device("sewage", "wc-floor", [9.2, 7.2], 0);
  d.device("sewage", "floor-drain", [8.2, 6.4], 0);
  d.run("sewage", "pvc-dn110", [[9.2, 7.2], [9.2, 4.35], [12.6, 4.35]], 0.15, -0.015);
  d.run(
    "sewage",
    "pvc-dn50",
    [[8.2, 6.4], [8.2, 5.9], [9.7, 5.9], [9.7, 4.75], [12.6, 4.75]],
    0.15,
    -0.02,
  );

  // rooms on level 1: living room west of the hall wall, kitchen & dining and
  // bathroom east of it
  d.room("Living room", [
    [0, 0],
    [7, 0],
    [7, 8],
    [0, 8],
  ]);
  d.room("Kitchen & dining", [
    [7, 0],
    [12, 0],
    [12, 5.5],
    [7, 5.5],
  ]);
  d.room("Bathroom", [
    [7, 5.5],
    [12, 5.5],
    [12, 8],
    [7, 8],
  ]);

  // ---- Level 2: upper slab (with a balcony tab over the porch) + walls
  d.level("Level 2", 3);
  d.slab(
    [
      [-0.2, -0.2],
      [3.4, -0.2],
      [3.4, -2.6],
      [8.6, -2.6],
      [8.6, -0.2],
      [12.2, -0.2],
      [12.2, 8.2],
      [-0.2, 8.2],
    ],
    0.2,
  );
  const r2 = d.rect(0, 0, 12, 8);
  d.opening(r2.s, "window", 2.5, 1.2, 1.2, 0.9);
  d.opening(r2.s, "window", 9.5, 1.2, 1.2, 0.9);
  d.opening(r2.e, "window", 4, 1.8, 1.4, 0.8);
  d.opening(r2.n, "window", 3, 1.2, 1.2, 0.9);
  d.opening(r2.n, "window", 9, 1.2, 1.2, 0.9);
  d.opening(r2.w, "window", 4, 1.8, 1.4, 0.8);
  const spine = d.wall([6, 0], [6, 8], "partition-100");
  const landing = d.wall([6, 4.5], [12, 4.5], "partition-100");
  d.opening(spine, "door", 2, 0.9, 2.1, 0);
  d.opening(spine, "door", 7, 0.9, 2.1, 0);
  d.opening(landing, "door", 3, 0.9, 2.1, 0);

  // rooms on level 2: a bedroom west of the spine, a bedroom and the bathroom
  // east of it
  d.room("Bedroom 1", [
    [0, 0],
    [6, 0],
    [6, 8],
    [0, 8],
  ]);
  d.room("Bedroom 2", [
    [6, 0],
    [12, 0],
    [12, 4.5],
    [6, 4.5],
  ]);
  d.room("Bathroom", [
    [6, 4.5],
    [12, 4.5],
    [12, 8],
    [6, 8],
  ]);

  // ---- Level 2 services: lighting + tray, and the stack continuing upstairs
  d.device("electrical", "light-panel", [3, 2.4], 2.6);
  d.device("electrical", "light-panel", [3, 6], 2.6);
  d.device("electrical", "light-panel", [9, 2.2], 2.6);
  d.device("electrical", "light-panel", [9, 6.2], 2.6);
  d.device("electrical", "socket-schuko", [6, 3.2], 0.3, { id: spine, offset: 3.2 });
  d.device("electrical", "socket-schuko", [6, 5.4], 0.3, { id: spine, offset: 5.4 });
  d.device("electrical", "socket-schuko", [12, 2], 0.3, { id: r2.e, offset: 2 });
  // Tray and conduit rise beside the spine wall, then pass through the doorways.
  d.run("electrical", "tray-100", [[6.25, 0.8], [6.25, 2.2], [9, 2.2], [9, 6.2]], 2.5);
  d.run("electrical", "cond-pvc-20", [[6.1, 0.8], [6.1, 2.0], [3, 2.0], [3, 2.4], [3, 6]], 2.5);
  // Plumbing: the supply rises at the level 1 heater then drops to the upper basin.
  d.device("plumbing", "basin", [10.5, 4.5], 0.85, { id: landing, offset: 4.5 });
  d.run("plumbing", "pex-dn20", [[11.4, 7.4], [11.4, 4.8], [10.5, 4.8], [10.5, 4.56]], 2.4);
  d.device("sewage", "wc-floor", [10.2, 7.2], 0);
  // Upper waste drops down the stack onto the level 1 collector at (9.2, 7.2);
  // level 2 has no opening at drain level on the perimeter, so it stays inside.
  d.run("sewage", "pvc-dn110", [[10.2, 7.2], [10.2, 7.6], [9.2, 7.6], [9.2, 7.2]], 0.15, -0.015);

  // ---- Roof level: hip roof sitting on top of the level 2 walls
  d.level("Roof", 5.8);
  d.roof(
    [
      [0, 0],
      [12, 0],
      [12, 8],
      [0, 8],
    ],
    2.4,
    0.5,
  );

  return d.build();
}

export const TEMPLATES: TemplateDef[] = [
  {
    id: "showcase",
    name: "Showcase house",
    area: "192 m²",
    blurb:
      "The flagship: two storeys under a hip roof, a columned porch, 20 openings and complete electrical, plumbing and sewage services.",
    build: showcase,
  },
  {
    id: "sample",
    name: "Sample house",
    area: "2 storeys",
    blurb: "A complete two-storey house: 16 openings, columns and a hipped roof.",
    build: sampleModel,
  },
  {
    id: "studio",
    name: "Studio flat",
    area: "30 m²",
    blurb: "One open room with a bathroom partition, entry door and three windows.",
    build: studio,
  },
  {
    id: "apartment",
    name: "Two-bed apartment",
    area: "63 m²",
    blurb: "Living space plus two bedrooms split by a partition spine with doors.",
    build: apartment,
  },
  {
    id: "office",
    name: "Office floor",
    area: "96 m²",
    blurb: "Open plan with a glazed meeting room and a run of perimeter windows.",
    build: office,
  },
  {
    id: "garage",
    name: "Single garage",
    area: "30 m²",
    blurb: "Wide vehicle door, one high window and a concrete apron outside.",
    build: garage,
  },
];

/** Returns a built template model, or null for unknown ids (caller falls back). */
export function buildTemplate(id: string): BimModel | null {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  try {
    const model = t.build();
    return model.levels.length > 0 && model.elements.length > 0 ? model : null;
  } catch {
    return null;
  }
}

/**
 * What is actually in the model, counted – used on the template gallery so the
 * caption under a card is read from the building rather than written by hand.
 */
export function templateFacts(model: BimModel): string[] {
  const facts: string[] = [];
  if (model.levels.length > 1) facts.push(`${model.levels.length} levels`);
  const openings = model.elements.filter(isOpening).length;
  if (openings) facts.push(`${openings} openings`);
  const systems = new Set(
    model.elements.flatMap((e) => (isRun(e) || isDevice(e) ? [e.system] : [])),
  );
  if (systems.size) facts.push(`${systems.size} service systems`);
  const beams = model.elements.filter(isMember).length;
  if (beams) facts.push(`${beams} beam${beams === 1 ? "" : "s"}`);
  if (model.elements.some(isRoof)) facts.push("hip roof");
  return facts;
}
