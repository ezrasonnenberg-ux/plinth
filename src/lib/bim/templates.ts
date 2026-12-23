import { uid } from "./id";
import type { BimElement, BimModel, Level, Vec2 } from "./types";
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

/** Compact authoring helper so a whole layout fits in a few lines. */
function draft() {
  const level: Level = { id: uid("lvl-"), name: "Level 1", elevation: 0 };
  const els: BimElement[] = [];

  const wall = (a: Vec2, b: Vec2, typeId = "brick-300", height = 2.8) => {
    const id = uid("w-");
    els.push({ id, type: "wall", levelId: level.id, typeId, start: a, end: b, height });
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
    els.push({ id: uid("o-"), type, levelId: level.id, hostId, offset, width, height, sill });
  };
  const slab = (points: Vec2[], thickness = 0.2) => {
    els.push({ id: uid("s-"), type: "slab", levelId: level.id, points, thickness });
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

  return { level, els, wall, opening, slab, rect, surround, build: (): BimModel => ({ levels: [level], elements: els }) };
}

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
  return d.build();
}

export const TEMPLATES: TemplateDef[] = [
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
