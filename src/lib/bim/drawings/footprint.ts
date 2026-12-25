import type { BimModel, ColumnEl, ComponentEl, MemberEl, RoofEl, Vec2, WallEl } from "../types";
import {
  isColumn,
  isComponent,
  isDevice,
  isMember,
  isOpening,
  isRoof,
  isRoom,
  isRun,
  isSlab,
  isWall,
  wallTypeOf,
} from "../types";
import {
  devicePosition,
  memberCrown,
  offsetPolygon,
  polygonCentroid,
  wallExtensions,
  wallVector,
} from "../rules";

/** Footprint geometry shared by plans, sections and elevations. */

export interface Bounds {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Plan outline of a wall including its corner join extensions and thickness. */
export function wallQuad(w: WallEl, walls: WallEl[]): Vec2[] {
  const { ux, uz } = wallVector(w);
  const [e0, e1] = wallExtensions(w, walls);
  const t = wallTypeOf(w).thickness / 2;
  const sx = w.start[0] - ux * e0;
  const sz = w.start[1] - uz * e0;
  const ex = w.end[0] + ux * e1;
  const ez = w.end[1] + uz * e1;
  const nx = uz * t;
  const nz = -ux * t;
  return [
    [sx + nx, sz + nz],
    [ex + nx, ez + nz],
    [ex - nx, ez - nz],
    [sx - nx, sz - nz],
  ];
}

export function columnQuad(c: ColumnEl): Vec2[] {
  const { width: w, depth: d } = c;
  const [x, z] = c.position;
  return [
    [x - w / 2, z - d / 2],
    [x + w / 2, z - d / 2],
    [x + w / 2, z + d / 2],
    [x - w / 2, z + d / 2],
  ];
}

/**
 * Plan outline of a beam / member: the straight chord rectangle, `width` across.
 * An arched member still projects to its chord in plan – the curve lives in the
 * vertical plane through the chord.
 */
export function memberQuad(m: MemberEl): Vec2[] {
  const dx = m.end[0] - m.start[0];
  const dz = m.end[1] - m.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) {
    const t = m.width / 2;
    const [x, z] = m.start;
    return [
      [x - t, z - t],
      [x + t, z - t],
      [x + t, z + t],
      [x - t, z + t],
    ];
  }
  const ux = dx / len;
  const uz = dz / len;
  const t = m.width / 2;
  const nx = uz * t;
  const nz = -ux * t;
  return [
    [m.start[0] + nx, m.start[1] + nz],
    [m.end[0] + nx, m.end[1] + nz],
    [m.end[0] - nx, m.end[1] - nz],
    [m.start[0] - nx, m.start[1] - nz],
  ];
}

/**
 * Plan outline of a point component: its width × depth rectangle rotated by
 * `rotation` (three.js rotation.y maps local +X to plan (cos, -sin) and local +Z
 * to plan (sin, cos), i.e. a clockwise turn in the plan's x-right / z-down axes).
 */
export function componentQuad(c: ComponentEl): Vec2[] {
  const cos = Math.cos(c.rotation);
  const sin = Math.sin(c.rotation);
  const hw = c.width / 2;
  const hd = c.depth / 2;
  const [x, z] = c.position;
  const corner = (sx: number, sz: number): Vec2 => [
    x + sx * hw * cos + sz * hd * sin,
    z - sx * hw * sin + sz * hd * cos,
  ];
  return [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
}

/** Eave polygon of a roof (footprint offset by the overhang). */
export function roofEaves(r: RoofEl): Vec2[] {
  return offsetPolygon(r.points, r.overhang);
}

function boundsOf(points: Vec2[]): Bounds | null {
  if (!points.length) return null;
  const b: Bounds = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const [x, z] of points) {
    if (x < b.x0) b.x0 = x;
    if (x > b.x1) b.x1 = x;
    if (z < b.z0) b.z0 = z;
    if (z > b.z1) b.z1 = z;
  }
  return b;
}

/** Plan bounds of everything on one level; services can be included for their sheets. */
export function levelBounds(
  model: BimModel,
  levelId: string,
  opts: { includeServices?: boolean } = {},
): Bounds | null {
  const walls = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === levelId);
  const pts: Vec2[] = [];
  for (const w of walls) pts.push(...wallQuad(w, walls));
  for (const e of model.elements) {
    if (e.levelId !== levelId) continue;
    if (isColumn(e)) pts.push(...columnQuad(e));
    else if (isMember(e)) pts.push(...memberQuad(e));
    else if (isComponent(e)) pts.push(...componentQuad(e));
    else if (isSlab(e)) pts.push(...e.points);
    else if (isRoof(e)) pts.push(...roofEaves(e));
    else if (isRoom(e)) pts.push(...e.points);
    else if (opts.includeServices && isRun(e)) pts.push(...e.points);
    else if (opts.includeServices && isDevice(e)) pts.push(devicePosition(model, e));
  }
  return boundsOf(pts);
}

export function modelBounds(model: BimModel): Bounds {
  let b: Bounds | null = null;
  for (const level of model.levels) {
    const lb = levelBounds(model, level.id);
    if (!lb) continue;
    b = b
      ? {
          x0: Math.min(b.x0, lb.x0),
          x1: Math.max(b.x1, lb.x1),
          z0: Math.min(b.z0, lb.z0),
          z1: Math.max(b.z1, lb.z1),
        }
      : lb;
  }
  return b ?? { x0: 0, x1: 10, z0: 0, z1: 7 };
}

/** Lowest and highest absolute elevation in the model, for section/elevation views. */
export function verticalRange(model: BimModel): { min: number; max: number } {
  const elevations = model.levels.map((l) => l.elevation);
  let min = elevations.length ? Math.min(...elevations) : 0;
  let max = elevations.length ? Math.max(...elevations) : 3;
  const levelElev = new Map(model.levels.map((l) => [l.id, l.elevation]));
  const at = (levelId: string) => levelElev.get(levelId) ?? 0;

  for (const e of model.elements) {
    const base = at(e.levelId);
    let lo = base;
    let hi = base;
    if (isWall(e) || isColumn(e)) hi = base + e.height;
    else if (isMember(e)) {
      const crown = memberCrown(e);
      const sag = Math.min(0, e.rise ?? 0);
      lo = base + e.elevation + sag;
      hi = base + e.elevation + crown + e.depth;
    } else if (isComponent(e)) {
      lo = base + e.elevation;
      hi = base + e.elevation + e.height;
    } else if (isSlab(e)) lo = base - e.thickness;
    else if (isRoof(e)) hi = base + e.rise;
    else continue;
    if (lo < min) min = lo;
    if (hi > max) max = hi;
  }
  return { min: min - 0.4, max: max + 0.4 };
}

/** All footprint points in the model (used to fit elevations horizontally). */
export function allFootprintPoints(model: BimModel): Vec2[] {
  const pts: Vec2[] = [];
  for (const level of model.levels) {
    const walls = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id);
    for (const w of walls) pts.push(...wallQuad(w, walls));
    for (const e of model.elements) {
      if (e.levelId !== level.id) continue;
      if (isColumn(e)) pts.push(...columnQuad(e));
      else if (isMember(e)) pts.push(...memberQuad(e));
      else if (isComponent(e)) pts.push(...componentQuad(e));
      else if (isSlab(e)) pts.push(...e.points);
      else if (isRoof(e)) pts.push(...roofEaves(e));
      else if (isOpening(e)) {
        // openings only matter through their host wall outline
      }
    }
  }
  return pts;
}

/** Anything that gives the level a plan to print: fabric, or a named room region. */
export function levelHasFabric(model: BimModel, levelId: string): boolean {
  return model.elements.some(
    (e) =>
      e.levelId === levelId &&
      (isWall(e) ||
        isColumn(e) ||
        isMember(e) ||
        isComponent(e) ||
        isSlab(e) ||
        isRoof(e) ||
        isRoom(e)),
  );
}

function inTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const side = (u: Vec2, v: Vec2) =>
    (v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0]);
  const d1 = side(a, b);
  const d2 = side(b, c);
  const d3 = side(c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/**
 * Height of the hip-roof surface above its level at a plan point (0 outside
 * the eaves). The roof is the fan of triangles from the eave edge to the apex,
 * so each facet height is a linear ramp from the edge to the apex.
 */
export function roofHeightAt(r: RoofEl, p: Vec2): number {
  if (r.points.length < 3 || r.rise <= 0) return 0;
  const poly = roofEaves(r);
  const c = polygonCentroid(poly);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!inTriangle(p, c, a, b)) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) continue;
    const dP = Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len;
    const dC = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / len;
    if (dC < 1e-9) return 0;
    return Math.max(0, Math.min(1, dP / dC)) * r.rise;
  }
  return 0;
}

/** Offset where a polygon crosses the line `coord = at` (x for axis "z", z for axis "x"). */
export function planeCrossings(points: Vec2[], axis: "x" | "z", at: number): number[] {
  const crossIdx = axis === "x" ? 1 : 0;
  const alongIdx = axis === "x" ? 0 : 1;
  const out: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const da = a[crossIdx] - at;
    const db = b[crossIdx] - at;
    if (da === 0 && db === 0) continue;
    if (da * db > 0) continue;
    if (Math.abs(db - da) < 1e-9) continue;
    const t = -da / (db - da);
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    out.push(a[alongIdx] + (b[alongIdx] - a[alongIdx]) * t);
  }
  return out.sort((p, q) => p - q);
}
