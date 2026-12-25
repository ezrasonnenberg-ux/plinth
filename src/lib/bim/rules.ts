import type {
  OpeningEl,
  Vec2,
  WallEl,
  BimModel,
  BimElement,
  ServiceDeviceEl,
  ServiceRunEl,
} from "./types";
import { wallTypeOf, isDevice, isOpening, isWall } from "./types";

/** Pure "BIM logic": relationships and constraints between elements. No Three.js here. */

export const OPENING_MARGIN = 0.1;

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function wallVector(w: WallEl) {
  const dx = w.end[0] - w.start[0];
  const dz = w.end[1] - w.start[1];
  const len = Math.hypot(dx, dz);
  return { dx, dz, len, ux: len > 1e-9 ? dx / len : 1, uz: len > 1e-9 ? dz / len : 0 };
}

// ---- members (beams / arches)

/** Below this rise (m) a member is built straight; avoids flicker on dragged beams. */
export const MEMBER_ARC_MIN_RISE = 0.02;

/** The circular arc of an arched member: chord, radius and half sweep angle. */
export interface MemberArc {
  /** Plan length of the chord between the two ends. */
  chord: number;
  /** Circle radius in the vertical plane through the chord. */
  radius: number;
  /** Half the swept angle (radius → end), radians. */
  halfAngle: number;
  /** Signed rise of the crown above the chord, m (negative = sagging). */
  rise: number;
}

/**
 * The circle through both member ends whose crown sits `rise` above the chord
 * midpoint. Null for a straight member (no rise, or below `MEMBER_ARC_MIN_RISE`).
 *
 * A rise larger than half the chord would need more than a semicircle, which the
 * single-arc builder cannot represent; it is clamped to a semicircle here and the
 * edit layer rejects it up front with a message.
 */
export function memberArc(start: Vec2, end: Vec2, rise: number | undefined): MemberArc | null {
  const chord = dist(start, end);
  if (chord < 0.02) return null;
  const signed = typeof rise === "number" && Number.isFinite(rise) ? rise : 0;
  const magnitude = Math.min(Math.abs(signed), chord / 2);
  if (magnitude < MEMBER_ARC_MIN_RISE) return null;
  const radius = (chord * chord / 4 + magnitude * magnitude) / (2 * magnitude);
  const halfAngle = Math.asin(Math.min(1, chord / (2 * radius)));
  return { chord, radius, halfAngle, rise: signed < 0 ? -magnitude : magnitude };
}

/** True length of a member along its axis: the chord when straight, the arc when arched. */
export function memberLength(m: { start: Vec2; end: Vec2; rise?: number }): number {
  const arc = memberArc(m.start, m.end, m.rise);
  if (!arc) return dist(m.start, m.end);
  return 2 * arc.radius * arc.halfAngle;
}

/** Highest point of a member above its soffit: 0 when straight, `rise` when arched. */
export function memberCrown(m: { rise?: number }): number {
  return Math.max(0, m.rise ?? 0);
}

/**
 * Wall joins: when another wall meets this wall's end at an angle, extend the
 * wall by half of the other wall's thickness so the corner is closed.
 */
export function wallExtensions(w: WallEl, walls: WallEl[]): [number, number] {
  const v = wallVector(w);
  const out: [number, number] = [0, 0];
  [w.start, w.end].forEach((p, i) => {
    for (const o of walls) {
      if (o.id === w.id || o.levelId !== w.levelId) continue;
      const ov = wallVector(o);
      if (ov.len < 0.01) continue;
      if (dist(o.start, p) > 0.02 && dist(o.end, p) > 0.02) continue;
      const cross = Math.abs(v.ux * ov.uz - v.uz * ov.ux);
      if (cross < 0.2) continue; // collinear – nothing to join
      out[i] = Math.max(out[i], wallTypeOf(o).thickness / 2);
    }
  });
  return out;
}

/** Effective sill + height of an opening after clamping to its host wall. */
export function openingBox(o: OpeningEl, wall: WallEl): { sill: number; h: number } {
  const sill = o.type === "door" ? 0 : Math.max(0.05, o.sill);
  const h = Math.min(o.height, wall.height - sill - 0.05);
  return { sill, h };
}

function boundsIssue(wall: WallEl, o: OpeningEl): string | null {
  const { len } = wallVector(wall);
  const u0 = o.offset - o.width / 2;
  const u1 = o.offset + o.width / 2;
  if (o.width < 0.1) return "Opening is too narrow";
  if (u0 < OPENING_MARGIN - 1e-6 || u1 > len - OPENING_MARGIN + 1e-6) {
    return "Opening does not fit within the wall length";
  }
  if (openingBox(o, wall).h < 0.2) return "Opening does not fit the wall height";
  return null;
}

/** Validation used by the UI and by the placement tools. */
export function openingIssue(
  wall: WallEl,
  siblings: OpeningEl[],
  cand: OpeningEl,
): string | null {
  const b = boundsIssue(wall, cand);
  if (b) return b;
  for (const s of siblings) {
    if (s.id === cand.id || s.hostId !== wall.id) continue;
    if (Math.abs(s.offset - cand.offset) < (s.width + cand.width) / 2 + 0.05 - 1e-6) {
      return "Overlaps another opening";
    }
  }
  return null;
}

/** The openings that can actually be cut into the wall (sorted, non-overlapping). */
export function layoutOpenings(wall: WallEl, openings: OpeningEl[]): OpeningEl[] {
  const sorted = openings
    .filter((o) => o.hostId === wall.id && !boundsIssue(wall, o))
    .sort((a, b) => a.offset - b.offset);
  const out: OpeningEl[] = [];
  let lastEnd = -Infinity;
  for (const o of sorted) {
    const u0 = o.offset - o.width / 2;
    if (u0 < lastEnd + 0.05 - 1e-6) continue;
    out.push(o);
    lastEnd = o.offset + o.width / 2;
  }
  return out;
}

export function openingsByHost(model: BimModel): Map<string, OpeningEl[]> {
  const map = new Map<string, OpeningEl[]>();
  for (const e of model.elements) {
    if (!isOpening(e)) continue;
    const list = map.get(e.hostId) ?? [];
    list.push(e);
    map.set(e.hostId, list);
  }
  return map;
}

// ---- services

/** Plan length of a polyline. */
export function polylineLength(points: Vec2[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += dist(points[i - 1], points[i]);
  return len;
}

/**
 * Vertices of a run with their height above the level. The slope is applied by
 * cumulative plan distance, so every segment (including vertical risers, which
 * add no plan distance) joins up continuously.
 */
export function runVertices(run: ServiceRunEl): { point: Vec2; y: number }[] {
  const out: { point: Vec2; y: number }[] = [];
  let d = 0;
  run.points.forEach((point, i) => {
    if (i > 0) d += dist(run.points[i - 1], point);
    out.push({ point, y: run.elevation + run.slope * d });
  });
  return out;
}

export function runEndElevation(run: ServiceRunEl): number {
  return run.elevation + run.slope * polylineLength(run.points);
}

/** Where a device sits in plan + how it is oriented against its host wall. */
export interface DeviceAnchor {
  position: Vec2;
  /** rotation about Y, same convention as walls */
  angle: number;
  /** host wall thickness (0 for free-standing devices) */
  thickness: number;
}

/** Anchor of a wall-hosted device; null when the device is free-standing or its host is gone. */
export function deviceAnchor(dev: ServiceDeviceEl, wall: WallEl | undefined): DeviceAnchor | null {
  if (!dev.hostId || !wall) return null;
  const v = wallVector(wall);
  const offset = dev.offset ?? 0;
  return {
    position: [wall.start[0] + v.ux * offset, wall.start[1] + v.uz * offset],
    angle: -Math.atan2(v.uz, v.ux),
    thickness: wallTypeOf(wall).thickness,
  };
}

/** Plan position of a device, following its host wall when it has one. */
export function devicePosition(model: BimModel, dev: ServiceDeviceEl): Vec2 {
  if (!dev.hostId) return dev.position;
  const host = model.elements.find((e): e is WallEl => isWall(e) && e.id === dev.hostId);
  return deviceAnchor(dev, host)?.position ?? dev.position;
}

export function deviceIssue(model: BimModel, dev: ServiceDeviceEl): string | null {
  if (!dev.hostId) return null;
  const host = model.elements.find((e) => e.id === dev.hostId);
  if (!host || !isWall(host)) return "Host wall is missing";
  const { len } = wallVector(host);
  const offset = dev.offset ?? 0;
  if (offset < 0.05 - 1e-6 || offset > len - 0.05 + 1e-6) {
    return "Device is outside the wall length";
  }
  return null;
}

export function polygonArea(points: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[(i + 1) % points.length];
    a += x1 * z2 - x2 * z1;
  }
  return Math.abs(a) / 2;
}

export function polygonPerimeter(points: Vec2[]): number {
  let p = 0;
  for (let i = 0; i < points.length; i++) p += dist(points[i], points[(i + 1) % points.length]);
  return p;
}

/** Remove an element (and anything hosted on it). */
export function removeElement(model: BimModel, id: string): BimModel {
  const el = model.elements.find((e) => e.id === id);
  if (!el) return model;
  const gone = new Set<string>([id]);
  if (isWall(el)) {
    for (const e of model.elements) {
      if ((isOpening(e) || isDevice(e)) && e.hostId === id) gone.add(e.id);
    }
  }
  return { ...model, elements: model.elements.filter((e) => !gone.has(e.id)) };
}

/** Centroid of a polygon (vertex average) – used for roof apexes and offsets. */
export function polygonCentroid(points: Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const p of points) {
    x += p[0];
    z += p[1];
  }
  const n = Math.max(1, points.length);
  return [x / n, z / n];
}

/**
 * Offset a convex polygon outward by `h` using miter joints, so roof eaves keep
 * a constant overhang instead of scaling with the footprint.
 */
export function offsetPolygon(points: Vec2[], h: number): Vec2[] {
  const n = points.length;
  if (n < 3 || Math.abs(h) < 1e-9) return points;

  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const pts = area >= 0 ? points : [...points].reverse(); // work counter-clockwise
  const c = polygonCentroid(pts);
  const edgeNormal = (a: Vec2, b: Vec2): Vec2 => {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    return [dz / len, -dx / len]; // outward for CCW winding
  };

  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const n1 = edgeNormal(prev, cur);
    const n2 = edgeNormal(cur, next);
    let m: Vec2 = [n1[0] + n2[0], n1[1] + n2[1]];
    const ml = Math.hypot(m[0], m[1]);
    if (ml < 1e-6) {
      out.push([cur[0] + n2[0] * h, cur[1] + n2[1] * h]);
      continue;
    }
    m = [m[0] / ml, m[1] / ml];
    const cos = m[0] * n2[0] + m[1] * n2[1];
    if (cos < 0.35) {
      // sharp corner: fall back to a radial push so the offset stays sane
      const d: Vec2 = [cur[0] - c[0], cur[1] - c[1]];
      const dl = Math.hypot(d[0], d[1]) || 1;
      out.push([cur[0] + (d[0] / dl) * h * 1.41, cur[1] + (d[1] / dl) * h * 1.41]);
    } else {
      const k = h / cos;
      out.push([cur[0] + m[0] * k, cur[1] + m[1] * k]);
    }
  }
  return out;
}

export function findElement(model: BimModel, id: string | null): BimElement | undefined {
  if (!id) return undefined;
  return model.elements.find((e) => e.id === id);
}
