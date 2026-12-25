import { briefAreaM2, briefTerms, DEFAULT_BRIEF, parseProjectBrief, type ProjectBrief } from "./brief";
import { draft, type Draft } from "./templates";
import type { BimModel, Vec2 } from "./types";

/**
 * Starter model generated from a project brief.
 *
 * The generator reads the brief the way an architect sketches a first scheme:
 * total area ÷ storeys gives a floor plate (a residential rectangle is a bit
 * deeper than wide, a commercial one longer); each floor is laid out as a
 * corridor with rooms on both sides (single-sided where the plate is too
 * narrow), bedrooms / offices and bathrooms / washrooms are spread over the
 * floors, and leftover area is taken up by small secondary rooms. Every room
 * ends up bounded by real walls with a door onto the corridor and a window in
 * the exterior wall behind it, so the result behaves like the hand-authored
 * templates: editable, schedulable and valid geometry.
 */

const STOREY_HEIGHT = 2.8;
/** Floor-to-floor: a 2.8 m wall plus a 0.2 m slab. */
const STOREY_PITCH = 3.0;
const PARTITION = "partition-100";

type P = Vec2;

interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

interface RoomSpec {
  name: string;
  /** Target floor area in m² – sets the room's share of the floor, not its exact size. */
  weight: number;
}

interface WallRef {
  id: string;
  a: P;
  b: P;
}

interface Spot {
  name: string;
  cx: number;
  cz: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clampInt = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(v)));

const rectPoints = (r: Rect): P[] => [
  [r.x0, r.z0],
  [r.x1, r.z0],
  [r.x1, r.z1],
  [r.x0, r.z1],
];

const surroundPoints = (r: Rect, pad: number): P[] => [
  [r.x0 - pad, r.z0 - pad],
  [r.x1 + pad, r.z0 - pad],
  [r.x1 + pad, r.z1 + pad],
  [r.x0 - pad, r.z1 + pad],
];

/** Plan rectangle of the floor plate: total area ÷ storeys, aspect by building use. */
export function briefFootprint(brief: ProjectBrief): { width: number; depth: number } {
  const b = parseProjectBrief(brief) ?? DEFAULT_BRIEF;
  const perStorey = Math.max(briefAreaM2(b.areaSqFt) / b.storeys, 24);
  const aspect = b.buildingUse === "commercial" ? 1.5 : 1.3;
  const width = Math.max(5, Math.round(Math.sqrt(perStorey * aspect) * 2) / 2);
  const depth = Math.max(5, round1(perStorey / width));
  return { width, depth };
}

/** Distance along a wall from its start to the projection of `p`. */
function offsetOn(w: WallRef, p: P): number {
  const dx = w.b[0] - w.a[0];
  const dz = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dz) || 1;
  return ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dz) / len;
}

/**
 * Split `total` into parts proportional to `weights`, but no part smaller than
 * `min` (short parts are pinned to `min` and the rest share what is left).
 */
function distribute(total: number, weights: number[], min: number): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (n === 1) return [total];
  if (total <= min * n) return weights.map(() => total / n);
  const fixed: boolean[] = new Array(n).fill(false);
  for (let guard = 0; guard <= n; guard++) {
    const freeCount = fixed.filter((f) => !f).length;
    if (freeCount === 0) break;
    const freeTotal = total - min * (n - freeCount);
    const freeWeight = weights.reduce((sum, w, i) => (fixed[i] ? sum : sum + w), 0);
    if (freeWeight <= 0) break;
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      if ((freeTotal * weights[i]) / freeWeight < min) {
        fixed[i] = true;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const freeCount = fixed.filter((f) => !f).length;
  const freeTotal = total - min * (n - freeCount);
  const freeWeight = weights.reduce((sum, w, i) => (fixed[i] ? sum : sum + w), 0);
  return weights.map((w, i) => {
    if (fixed[i]) return min;
    return freeWeight > 0 ? (freeTotal * w) / freeWeight : freeTotal / Math.max(1, freeCount);
  });
}

/** Hand `total` items out round-robin up to `caps`; any surplus keeps going round. */
function allocate(total: number, caps: number[]): number[] {
  const out = caps.map(() => 0);
  if (caps.length === 0) return out;
  let left = Math.max(0, Math.round(total));
  let progress = true;
  while (left > 0 && progress) {
    progress = false;
    for (let i = 0; i < caps.length && left > 0; i++) {
      if (out[i] < caps[i]) {
        out[i] += 1;
        left -= 1;
        progress = true;
      }
    }
  }
  // Rooms that did not fit the per-floor capacity still get built, just narrower.
  for (let i = 0; left > 0; i++, left--) out[i % caps.length] += 1;
  return out;
}

function uniqueName(taken: string[], base: string): string {
  if (!taken.includes(base)) return base;
  let i = 2;
  while (taken.includes(`${base} ${i}`)) i += 1;
  return `${base} ${i}`;
}

interface Layout {
  width: number;
  depth: number;
  corridorWidth: number;
  minRoomWidth: number;
  /** Room programme per storey, ground floor first. */
  floors: RoomSpec[][];
}

/** Decide what goes on each storey from the brief. */
function planFloors(brief: ProjectBrief): Layout {
  const b = parseProjectBrief(brief) ?? DEFAULT_BRIEF;
  const commercial = b.buildingUse === "commercial";
  const storeys = b.storeys;
  const { width, depth } = briefFootprint(b);
  const long = Math.max(width, depth);
  const corridorWidth = commercial ? 1.8 : 1.6;
  const minRoomWidth = commercial ? 2.6 : 2.2;
  const perFloorArea = briefAreaM2(b.areaSqFt) / storeys;
  const usable = Math.max(perFloorArea - corridorWidth * long, perFloorArea * 0.5);
  const fillerArea = commercial ? 18 : 16;
  /** How many rooms fit side by side along the corridor. */
  const cap = clampInt(Math.floor(long / minRoomWidth), 2, 10);

  const floors: RoomSpec[][] = [];
  /** Slots still free on each floor. */
  const slots: number[] = [];
  for (let i = 0; i < storeys; i++) {
    const fixed: RoomSpec[] =
      i > 0
        ? []
        : commercial
          ? [
              { name: "Reception", weight: Math.max(14, usable * 0.14) },
              { name: "Open office", weight: Math.max(22, usable * 0.3) },
            ]
          : [
              { name: "Living room", weight: Math.max(18, usable * 0.26) },
              { name: "Kitchen & dining", weight: Math.max(12, usable * 0.18) },
            ];
    floors.push(fixed);
    slots.push(Math.max(0, cap - fixed.length));
  }

  // ---- bedrooms / offices: upstairs first for a house, spread evenly for an office
  const terms = briefTerms(b.buildingUse);
  const roomOrder =
    commercial || storeys === 1
      ? [...Array(storeys).keys()]
      : [...Array(storeys - 1).keys()].map((i) => i + 1).concat(0);
  const reserve = b.bathrooms > 0 ? 1 : 0;
  const roomCounts = allocate(
    b.bedrooms,
    roomOrder.map((fi) => Math.max(0, slots[fi] - reserve)),
  );
  const roomBase = terms.room[0].toUpperCase() + terms.room.slice(1);
  const roomWeight = Math.max(11, usable * 0.13);
  let roomNo = 1;
  roomOrder.forEach((fi, k) => {
    for (let j = 0; j < roomCounts[k]; j++) {
      const name = b.bedrooms > 1 ? `${roomBase} ${roomNo++}` : roomBase;
      floors[fi].push({ name, weight: roomWeight });
      slots[fi] = Math.max(0, slots[fi] - 1);
    }
  });

  // ---- bathrooms / washrooms: the ground floor gets one first, then upwards
  const bathOrder = [...Array(storeys).keys()];
  const bathCounts = allocate(
    b.bathrooms,
    bathOrder.map((fi) => slots[fi]),
  );
  const bathWeight = Math.max(4, usable * 0.06);
  bathOrder.forEach((fi, k) => {
    const count = bathCounts[k];
    if (count === 0) return;
    const base = commercial ? "Washroom" : fi === 0 && storeys > 1 ? "WC" : "Bathroom";
    for (let j = 0; j < count; j++) {
      floors[fi].push({ name: count > 1 ? `${base} ${j + 1}` : base, weight: bathWeight });
      slots[fi] = Math.max(0, slots[fi] - 1);
    }
  });

  // ---- every floor needs at least one space, and spare area becomes small rooms
  const fillerNames = commercial
    ? ["Meeting room", "Storage", "Break room", "Focus room"]
    : ["Study", "Utility room", "Storage", "Snug"];
  for (let i = 0; i < storeys; i++) {
    if (floors[i].length === 0) {
      floors[i].push({
        name: commercial ? "Open office" : "Family room",
        weight: usable * 0.5,
      });
    }
    let leftover = usable - floors[i].reduce((sum, r) => sum + r.weight, 0);
    for (let k = 0; leftover > fillerArea * 1.35 && slots[i] > 0 && k < 12; k++) {
      const taken = floors[i].map((r) => r.name);
      floors[i].push({
        name: uniqueName(taken, fillerNames[k % fillerNames.length]),
        weight: fillerArea,
      });
      leftover -= fillerArea;
      slots[i] -= 1;
    }
  }

  return { width, depth, corridorWidth, minRoomWidth, floors };
}

/**
 * Draw one storey: exterior walls, the corridor, the rooms either side with
 * their partitions, a door from the corridor and a window to the outside.
 * Returns each room's centre so the caller can drop a light in it.
 */
function buildFloor(
  d: Draft,
  rect: Rect,
  specs: RoomSpec[],
  corridorName: string,
  opts: { corridorWidth: number; minRoomWidth: number; entry: boolean; entryWidth: number },
): Spot[] {
  const ids = d.rect(rect.x0, rect.z0, rect.x1, rect.z1);
  const ext = {
    s: { id: ids.s, a: [rect.x0, rect.z0] as P, b: [rect.x1, rect.z0] as P },
    e: { id: ids.e, a: [rect.x1, rect.z0] as P, b: [rect.x1, rect.z1] as P },
    n: { id: ids.n, a: [rect.x1, rect.z1] as P, b: [rect.x0, rect.z1] as P },
    w: { id: ids.w, a: [rect.x0, rect.z1] as P, b: [rect.x0, rect.z0] as P },
  };
  const spots: Spot[] = [];
  const W = rect.x1 - rect.x0;
  const D = rect.z1 - rect.z0;

  /** `at` is the x coordinate on the south/north walls and the z coordinate on west/east. */
  const edgePoint = (edge: "s" | "e" | "n" | "w", at: number): P =>
    edge === "s"
      ? [at, rect.z0]
      : edge === "n"
        ? [at, rect.z1]
        : edge === "w"
          ? [rect.x0, at]
          : [rect.x1, at];
  const addWindow = (edge: "s" | "e" | "n" | "w", at: number, width: number) => {
    d.opening(ext[edge].id, "window", offsetOn(ext[edge], edgePoint(edge, at)), width, 1.4, 0.8);
  };
  const addEntry = (edge: "s" | "e" | "n" | "w", at: number) => {
    d.opening(ext[edge].id, "door", offsetOn(ext[edge], edgePoint(edge, at)), opts.entryWidth, 2.1, 0);
  };
  const windowWidth = (span: number) => Math.max(0.6, Math.min(1.8, span - 1.2));

  // A floor with a single space is one open room: no corridor, no partitions.
  if (specs.length <= 1) {
    const name = specs[0]?.name ?? "Open plan";
    d.room(name, rectPoints(rect));
    spots.push({ name, cx: rect.x0 + W / 2, cz: rect.z0 + D / 2 });
    if (opts.entry) addEntry("s", rect.x0 + W / 2);
    else addWindow("s", rect.x0 + W / 2, windowWidth(W));
    addWindow("n", rect.x0 + W / 2, windowWidth(W));
    addWindow("w", rect.z0 + D / 2, windowWidth(D));
    addWindow("e", rect.z0 + D / 2, windowWidth(D));
    return spots;
  }

  // Work in (u, v): u runs along the corridor (the long side), v across it.
  const alongX = W >= D;
  const u0 = alongX ? rect.x0 : rect.z0;
  const u1 = alongX ? rect.x1 : rect.z1;
  const v0 = alongX ? rect.z0 : rect.x0;
  const v1 = alongX ? rect.z1 : rect.x1;
  const U = u1 - u0;
  const V = v1 - v0;
  const toXZ = (u: number, v: number): P => (alongX ? [u, v] : [v, u]);
  const exteriorLow: "s" | "w" = alongX ? "s" : "w";
  const exteriorHigh: "n" | "e" = alongX ? "n" : "e";

  // Two bands of rooms either side of the corridor, or one band if the plate is
  // too shallow for both (each band needs ~2.4 m of depth).
  const twoSided = V >= opts.corridorWidth + 4.8;
  const corridorV0 = twoSided ? v0 + (V - opts.corridorWidth) / 2 : v1 - opts.corridorWidth;
  const corridorV1 = corridorV0 + opts.corridorWidth;
  const bandA = { v0, v1: corridorV0 };
  const bandB = twoSided ? { v0: corridorV1, v1 } : null;

  const wallA: WallRef = {
    id: d.wall(toXZ(u0, corridorV0), toXZ(u1, corridorV0), PARTITION),
    a: toXZ(u0, corridorV0),
    b: toXZ(u1, corridorV0),
  };
  const wallB: WallRef | null = bandB
    ? {
        id: d.wall(toXZ(u0, corridorV1), toXZ(u1, corridorV1), PARTITION),
        a: toXZ(u0, corridorV1),
        b: toXZ(u1, corridorV1),
      }
    : null;

  const layBand = (
    band: { v0: number; v1: number },
    list: RoomSpec[],
    corridorWall: WallRef,
    corridorV: number,
    exteriorEdge: "s" | "w" | "n" | "e",
  ) => {
    const sizes = distribute(U, list.map((s) => s.weight), opts.minRoomWidth);
    let cursor = u0;
    list.forEach((spec, i) => {
      const a = cursor;
      const b = cursor + sizes[i];
      cursor = b;
      const mid = (a + b) / 2;
      if (i < list.length - 1) {
        // partition between this room and the next one in the band
        d.wall(toXZ(b, band.v0), toXZ(b, band.v1), PARTITION);
      }
      d.opening(corridorWall.id, "door", offsetOn(corridorWall, toXZ(mid, corridorV)), 0.9, 2.1, 0);
      addWindow(exteriorEdge, mid, windowWidth(b - a));
      const p = toXZ(a, band.v0);
      const q = toXZ(b, band.v1);
      const r: Rect = {
        x0: Math.min(p[0], q[0]),
        z0: Math.min(p[1], q[1]),
        x1: Math.max(p[0], q[0]),
        z1: Math.max(p[1], q[1]),
      };
      d.room(spec.name, rectPoints(r));
      spots.push({ name: spec.name, cx: (r.x0 + r.x1) / 2, cz: (r.z0 + r.z1) / 2 });
    });
  };

  // Rooms alternate either side of the corridor, so both bands fill evenly;
  // with a single band every room goes on the same side.
  const specsA = bandB ? specs.filter((_, i) => i % 2 === 0) : specs;
  const specsB = bandB ? specs.filter((_, i) => i % 2 === 1) : [];
  layBand(bandA, specsA, wallA, corridorV0, exteriorLow);
  if (bandB && wallB && specsB.length > 0) layBand(bandB, specsB, wallB, corridorV1, exteriorHigh);

  // The corridor is a space in its own right, entered from one end.
  const cp = toXZ(u0, corridorV0);
  const cq = toXZ(u1, corridorV1);
  const cr: Rect = {
    x0: Math.min(cp[0], cq[0]),
    z0: Math.min(cp[1], cq[1]),
    x1: Math.max(cp[0], cq[0]),
    z1: Math.max(cp[1], cq[1]),
  };
  d.room(corridorName, rectPoints(cr));
  spots.push({ name: corridorName, cx: (cr.x0 + cr.x1) / 2, cz: (cr.z0 + cr.z1) / 2 });

  const corridorMid = (corridorV0 + corridorV1) / 2;
  const lowUEdge: "w" | "s" = alongX ? "w" : "s";
  const highUEdge: "e" | "n" = alongX ? "e" : "n";
  const endWindow = Math.max(0.6, Math.min(1.4, opts.corridorWidth - 0.5));
  if (opts.entry) addEntry(lowUEdge, corridorMid);
  else addWindow(lowUEdge, corridorMid, endWindow);
  addWindow(highUEdge, corridorMid, endWindow);

  return spots;
}

/**
 * Build a complete starter model from the brief: ground slab, one level per
 * storey, and a hip roof on top.
 */
export function buildBriefModel(brief: ProjectBrief): BimModel {
  const b = parseProjectBrief(brief) ?? DEFAULT_BRIEF;
  const commercial = b.buildingUse === "commercial";
  const layout = planFloors(b);
  const rect: Rect = { x0: 0, z0: 0, x1: layout.width, z1: layout.depth };
  const d = draft();

  // Ground slab with the perimeter walls on top of it, like the templates.
  d.surround(rect.x0, rect.z0, rect.x1, rect.z1);

  layout.floors.forEach((specs, i) => {
    if (i > 0) {
      d.level(`Level ${i + 1}`, round1(i * STOREY_PITCH));
      d.slab(surroundPoints(rect, 0.2), 0.2);
    }
    const corridorName = commercial ? "Corridor" : i === 0 ? "Hall" : "Landing";
    const spots = buildFloor(d, rect, specs, corridorName, {
      corridorWidth: layout.corridorWidth,
      minRoomWidth: layout.minRoomWidth,
      entry: i === 0,
      entryWidth: commercial ? 1.8 : 1.2,
    });
    // A ceiling light per room, as in the showcase, so the plan is usable at once.
    for (const s of spots) d.device("electrical", "light-panel", [s.cx, s.cz], 2.6);
  });

  // Hip roof sitting on the top storey's walls.
  d.level("Roof", round1((b.storeys - 1) * STOREY_PITCH + STOREY_HEIGHT));
  d.roof(rectPoints(rect), commercial ? 1.2 : 2.4, commercial ? 0.3 : 0.5);

  return d.build();
}
