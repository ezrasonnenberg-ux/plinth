import type {
  BimElement,
  BimModel,
  ComponentEl,
  Level,
  MemberEl,
  RoofEl,
  SlabEl,
  Vec2,
  WallEl,
} from "../types";
import {
  isColumn,
  isComponent,
  isMember,
  isRoof,
  isSlab,
  isWall,
  wallTypeOf,
} from "../types";
import {
  layoutOpenings,
  memberArc,
  openingBox,
  openingsByHost,
  polygonCentroid,
  wallVector,
} from "../rules";
import {
  componentQuad,
  modelBounds,
  planeCrossings,
  roofEaves,
  roofHeightAt,
  verticalRange,
} from "./footprint";
import { elevLabel } from "./paper";
import {
  DRAW_AREA,
  PAPER,
  POCHE,
  ROOF_TINT,
  line,
  polygon,
  rect,
  text,
  type Prim,
  type Pt,
} from "./types";
import { fitView, type Region, type View } from "./view";

/** Section and elevation views: an orthographic projection of the model onto a vertical plane. */

export interface OrthoSpec {
  /** "x": cut plane runs along x (z = at); "z": cut plane runs along z (x = at). */
  axis: "x" | "z";
  /** 1 looks towards +axis, -1 towards -axis. */
  look: 1 | -1;
  /** Plane position on the depth axis; far outside the model the result is an elevation. */
  at: number;
}

export interface OrthoOptions {
  region?: Region;
  pad?: number;
  /** Draw level datum lines with elevation labels (default true). */
  datum?: boolean;
}

export interface OrthoDrawing {
  view: View;
  prims: Prim[];
}

export interface Projector {
  /** Horizontal screen coordinate (metres) of a world plan point. */
  u: (p: Vec2) => number;
  /** Distance along the view direction; > 0 means beyond the cut plane. */
  depth: (p: Vec2) => number;
  /** Screen coordinate of a position along the cut plane. */
  uOf: (along: number) => number;
  /** World coordinate along the cut-plane direction for a screen position. */
  alongOf: (u: number) => number;
  /** World plan point at screen position `u`, on the cut plane. */
  onPlane: (u: number) => Vec2;
}

/**
 * Orientation of an orthographic view. Looking from the south (+z) towards
 * north (-z) puts +x on the right; looking from the north puts -x on the
 * right; the east view puts -z on the right and the west view puts +z there.
 */
export function projector(axis: "x" | "z", look: 1 | -1, at: number): Projector {
  const uOf = (along: number) =>
    axis === "x" ? (look < 0 ? along : -along) : look < 0 ? -along : along;
  const alongOf = (u: number) =>
    axis === "x" ? (look < 0 ? u : -u) : look < 0 ? -u : u;
  return {
    uOf,
    alongOf,
    u: (p) => uOf(axis === "x" ? p[0] : p[1]),
    depth: (p) => look * ((axis === "x" ? p[1] : p[0]) - at),
    onPlane: (u) => (axis === "x" ? [alongOf(u), at] : [at, alongOf(u)]),
  };
}

/** Level datum lines with elevation labels, drawn behind the view content. */
export function datumLines(levels: Level[], view: View, region: Region): Prim[] {
  const out: Prim[] = [];
  const x0 = region.x + 2;
  const x1 = region.x + region.w - 2;
  for (const l of levels) {
    const y = view.at(0, l.elevation)[1];
    out.push(
      line([x0, y], [x1, y], { role: "muted", width: 0.2, dash: "3 1.4" }),
      text([x0 + 1, y - 1.2], `${l.name}  ${elevLabel(l.elevation)}`, {
        size: 2.1,
        role: "dim",
      }),
    );
  }
  return out;
}

function rectUV(
  v: View,
  u0: number,
  top: number,
  u1: number,
  bot: number,
  o: Parameters<typeof rect>[4] = {},
): Prim {
  const a = v.at(u0, top);
  const b = v.at(u1, bot);
  return rect(a[0], a[1], b[0] - a[0], b[1] - a[1], o);
}

type Drawer = (p: Prim[], v: View) => void;

export function drawOrtho(model: BimModel, spec: OrthoSpec, opts: OrthoOptions = {}): OrthoDrawing {
  const region = opts.region ?? DRAW_AREA;
  const pad = opts.pad ?? 16;
  const proj = projector(spec.axis, spec.look, spec.at);
  const hosted = openingsByHost(model);
  const elevOf = new Map(model.levels.map((l) => [l.id, l.elevation]));
  const baseOf = (el: BimElement) => elevOf.get(el.levelId) ?? 0;

  let uMin = Infinity;
  let uMax = -Infinity;
  const see = (u: number) => {
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
  };

  const beyond: { depth: number; draw: Drawer }[] = [];
  const cut: Drawer[] = [];

  // ---- walls: the plane cuts some, the rest are seen in elevation
  for (const el of model.elements) {
    if (!isWall(el)) continue;
    const wall: WallEl = el;
    const v = wallVector(wall);
    const base = baseOf(wall);
    const across = spec.axis === "x" ? v.uz : v.ux;
    const pStart = spec.axis === "x" ? wall.start[1] : wall.start[0];
    const pEnd = spec.axis === "x" ? wall.end[1] : wall.end[0];
    const d0 = pStart - spec.at;
    const d1 = pEnd - spec.at;

    if (Math.abs(across) >= 0.3 && Math.abs(d1 - d0) > 1e-6 && d0 * d1 <= 0) {
      const t = -d0 / (d1 - d0);
      const hit: Vec2 = [wall.start[0] + v.dx * t, wall.start[1] + v.dz * t];
      const uCut = proj.u(hit);
      const wCut = wallTypeOf(wall).thickness / Math.abs(across);
      const along = t * v.len;
      // openings the plane passes through become vertical gaps in the poche
      const gaps: [number, number][] = [];
      for (const o of layoutOpenings(wall, hosted.get(wall.id) ?? [])) {
        if (Math.abs(along - o.offset) > o.width / 2) continue;
        const box = openingBox(o, wall);
        gaps.push([box.sill, Math.min(box.sill + box.h, wall.height)]);
      }
      gaps.sort((a, b) => a[0] - b[0]);
      const segs: [number, number][] = [];
      let cur = 0;
      for (const [g0, g1] of gaps) {
        if (g0 > cur + 0.01) segs.push([cur, g0]);
        cur = Math.max(cur, g1);
      }
      if (cur < wall.height - 0.01) segs.push([cur, wall.height]);
      see(uCut - wCut / 2);
      see(uCut + wCut / 2);
      cut.push((p, view) => {
        for (const [lo, hi] of segs) {
          p.push(
            rectUV(view, uCut - wCut / 2, base + hi, uCut + wCut / 2, base + lo, {
              fill: POCHE,
              role: "cut",
              width: 0.55,
            }),
          );
        }
      });
      continue;
    }

    const u0 = proj.u(wall.start);
    const u1 = proj.u(wall.end);
    const a = Math.min(u0, u1);
    const b = Math.max(u0, u1);
    const mid: Vec2 = [(wall.start[0] + wall.end[0]) / 2, (wall.start[1] + wall.end[1]) / 2];
    const depth = proj.depth(mid);
    if (depth <= 0) continue;
    see(a);
    see(b);
    const ops = layoutOpenings(wall, hosted.get(wall.id) ?? []);
    beyond.push({
      depth,
      draw: (p, view) => {
        p.push(
          rectUV(view, a, base + wall.height, b, base, { fill: PAPER, role: "line", width: 0.34 }),
        );
        for (const o of ops) {
          const box = openingBox(o, wall);
          const dA = o.offset - o.width / 2;
          const dB = o.offset + o.width / 2;
          const ua = proj.u([wall.start[0] + v.ux * dA, wall.start[1] + v.uz * dA]);
          const ub = proj.u([wall.start[0] + v.ux * dB, wall.start[1] + v.uz * dB]);
          const oa = Math.min(ua, ub);
          const ob = Math.max(ua, ub);
          p.push(
            rectUV(view, oa, base + box.sill + box.h, ob, base + box.sill, {
              fill: PAPER,
              role: "line",
              width: 0.3,
            }),
          );
          if (o.type === "window") {
            const um = view.at((oa + ob) / 2, 0)[0];
            const topY = view.at((oa + ob) / 2, base + box.sill + box.h)[1];
            const botY = view.at((oa + ob) / 2, base + box.sill)[1];
            p.push(line([um, topY], [um, botY], { role: "line", width: 0.2 }));
          }
        }
      },
    });
  }

  // ---- columns
  for (const el of model.elements) {
    if (!isColumn(el)) continue;
    const col = el;
    const base = baseOf(col);
    const acrossSize = spec.axis === "x" ? col.depth : col.width;
    const screenSize = spec.axis === "x" ? col.width : col.depth;
    const dcoord = spec.axis === "x" ? col.position[1] : col.position[0];
    const uC = proj.u(col.position);
    if (Math.abs(dcoord - spec.at) <= acrossSize / 2 + 1e-6) {
      see(uC - screenSize / 2);
      see(uC + screenSize / 2);
      cut.push((p, view) =>
        p.push(
          rectUV(view, uC - screenSize / 2, base + col.height, uC + screenSize / 2, base, {
            fill: POCHE,
            role: "cut",
            width: 0.5,
          }),
        ),
      );
      continue;
    }
    const depth = proj.depth(col.position);
    if (depth <= 0) continue;
    see(uC - screenSize / 2);
    see(uC + screenSize / 2);
    beyond.push({
      depth,
      draw: (p, view) =>
        p.push(
          rectUV(view, uC - screenSize / 2, base + col.height, uC + screenSize / 2, base, {
            fill: PAPER,
            role: "line",
            width: 0.32,
          }),
        ),
    });
  }

  // ---- members: beams and arched members, poché where the plane crosses
  for (const el of model.elements) {
    if (!isMember(el)) continue;
    const m: MemberEl = el;
    const base = baseOf(m);
    const dx = m.end[0] - m.start[0];
    const dz = m.end[1] - m.start[1];
    const chord = Math.hypot(dx, dz);
    if (chord < 0.02) continue;
    const arc = memberArc(m.start, m.end, m.rise);
    // Height of the axis above the soffit datum at chord fraction t (0 at the ends).
    const lift = (t: number) => {
      if (!arc) return 0;
      const x = (t - 0.5) * chord;
      const h =
        Math.sqrt(Math.max(0, arc.radius * arc.radius - x * x)) -
        (arc.radius - Math.abs(arc.rise));
      return arc.rise < 0 ? -h : h;
    };
    const d0 = (spec.axis === "x" ? m.start[1] : m.start[0]) - spec.at;
    const d1 = (spec.axis === "x" ? m.end[1] : m.end[0]) - spec.at;
    const across = spec.axis === "x" ? dz / chord : dx / chord;
    if (Math.abs(across) >= 0.3 && d0 * d1 <= 0 && Math.abs(d1 - d0) > 1e-6) {
      const t = -d0 / (d1 - d0);
      const hit: Vec2 = [m.start[0] + dx * t, m.start[1] + dz * t];
      const uCut = proj.u(hit);
      const wCut = m.width / Math.abs(across);
      const lo = base + m.elevation + lift(t);
      see(uCut - wCut / 2);
      see(uCut + wCut / 2);
      cut.push((p, view) =>
        p.push(
          rectUV(view, uCut - wCut / 2, lo + m.depth, uCut + wCut / 2, lo, {
            fill: POCHE,
            role: "cut",
            width: 0.55,
          }),
        ),
      );
      continue;
    }
    const uA = proj.u(m.start);
    const uB = proj.u(m.end);
    const mid: Vec2 = [(m.start[0] + m.end[0]) / 2, (m.start[1] + m.end[1]) / 2];
    const depth = proj.depth(mid);
    if (depth <= 0) continue;
    see(Math.min(uA, uB));
    see(Math.max(uA, uB));
    const steps = arc ? 20 : 1;
    const bot: { u: number; y: number }[] = [];
    const top: { u: number; y: number }[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const u = proj.u([m.start[0] + dx * t, m.start[1] + dz * t]);
      const y = base + m.elevation + lift(t);
      bot.push({ u, y });
      top.push({ u, y: y + m.depth });
    }
    beyond.push({
      depth,
      draw: (p, view) => {
        const pts: Pt[] = [
          ...bot.map((q) => view.at(q.u, q.y)),
          ...[...top].reverse().map((q) => view.at(q.u, q.y)),
        ];
        p.push(polygon(pts, { fill: PAPER, role: "line", width: 0.32 }));
      },
    });
  }

  // ---- point items (plates, cleats, brackets): a box at the joint
  for (const el of model.elements) {
    if (!isComponent(el)) continue;
    const c: ComponentEl = el;
    const base = baseOf(c);
    const quad = componentQuad(c);
    const us = quad.map(proj.u);
    const a = Math.min(...us);
    const b = Math.max(...us);
    const ds = quad.map(proj.depth);
    const lo = base + c.elevation;
    const hi = lo + c.height;
    if (ds.some((d) => d > 0) && ds.some((d) => d < 0)) {
      see(a);
      see(b);
      cut.push((p, view) =>
        p.push(rectUV(view, a, hi, b, lo, { fill: POCHE, role: "cut", width: 0.5 })),
      );
      continue;
    }
    const depth = proj.depth([c.position[0], c.position[1]]);
    if (depth <= 0) continue;
    see(a);
    see(b);
    beyond.push({
      depth,
      draw: (p, view) =>
        p.push(rectUV(view, a, hi, b, lo, { fill: PAPER, role: "line", width: 0.32 })),
    });
  }

  // ---- slabs: cut bands where the plane crosses, edge bands when seen beyond
  for (const el of model.elements) {
    if (!isSlab(el)) continue;
    const slab: SlabEl = el;
    const base = baseOf(slab);
    const xs = planeCrossings(slab.points, spec.axis, spec.at);
    if (xs.length >= 2) {
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const uA = proj.uOf(xs[i]);
        const uB = proj.uOf(xs[i + 1]);
        const a = Math.min(uA, uB);
        const b = Math.max(uA, uB);
        see(a);
        see(b);
        cut.push((p, view) =>
          p.push(
            rectUV(view, a, base, b, base - slab.thickness, {
              fill: POCHE,
              role: "cut",
              width: 0.5,
            }),
          ),
        );
      }
      continue;
    }
    const depth = proj.depth(polygonCentroid(slab.points));
    if (depth <= 0) continue;
    const us = slab.points.map(proj.u);
    const a = Math.min(...us);
    const b = Math.max(...us);
    see(a);
    see(b);
    beyond.push({
      // drawn just in front of the walls of its own level so the floor edge reads
      depth: depth - 0.3,
      draw: (p, view) =>
        p.push(
          rectUV(view, a, base, b, base - slab.thickness, {
            fill: PAPER,
            role: "line",
            width: 0.32,
          }),
        ),
    });
  }

  // ---- roofs: the hip surface is sampled as a profile
  for (const el of model.elements) {
    if (!isRoof(el)) continue;
    const roof: RoofEl = el;
    const base = baseOf(roof);
    const eaves = roofEaves(roof);
    const uAll = eaves.map(proj.u);
    const ua = Math.min(...uAll);
    const ub = Math.max(...uAll);
    const xs = planeCrossings(eaves, spec.axis, spec.at);
    if (xs.length >= 2) {
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const uA = Math.min(proj.uOf(xs[i]), proj.uOf(xs[i + 1]));
        const uB = Math.max(proj.uOf(xs[i]), proj.uOf(xs[i + 1]));
        const steps = 32;
        const prof: { u: number; h: number }[] = [];
        for (let k = 0; k <= steps; k++) {
          const u = uA + ((uB - uA) * k) / steps;
          prof.push({ u, h: roofHeightAt(roof, proj.onPlane(u)) });
        }
        see(uA);
        see(uB);
        cut.push((p, view) => {
          const pts: Pt[] = [
            view.at(uA, base),
            ...prof.map((q) => view.at(q.u, base + q.h)),
            view.at(uB, base),
          ];
          p.push(polygon(pts, { fill: POCHE, role: "cut", width: 0.55 }));
        });
      }
      continue;
    }
    const depth = proj.depth(polygonCentroid(eaves));
    if (depth <= 0) continue;
    see(ua);
    see(ub);
    // silhouette: highest point of the roof over its depth at each screen position
    const crossIdx = spec.axis === "x" ? 1 : 0;
    const dVals = roof.points.map((q) => q[crossIdx]);
    const d0 = Math.min(...dVals);
    const d1 = Math.max(...dVals);
    const steps = 40;
    const prof: { u: number; h: number }[] = [];
    for (let k = 0; k <= steps; k++) {
      const u = ua + ((ub - ua) * k) / steps;
      const along = proj.alongOf(u);
      let h = 0;
      for (let j = 0; j <= 24; j++) {
        const d = d0 + ((d1 - d0) * j) / 24;
        const q: Vec2 = spec.axis === "x" ? [along, d] : [d, along];
        h = Math.max(h, roofHeightAt(roof, q));
      }
      prof.push({ u, h });
    }
    beyond.push({
      depth,
      draw: (p, view) => {
        const pts: Pt[] = [
          view.at(ua, base),
          ...prof.map((q) => view.at(q.u, base + q.h)),
          view.at(ub, base),
        ];
        p.push(polygon(pts, { fill: ROOF_TINT, role: "line", width: 0.32 }));
      },
    });
  }

  // ---- fit the view and paint far-to-near, cut work last
  if (!Number.isFinite(uMin) || !Number.isFinite(uMax)) {
    uMin = 0;
    uMax = 10;
  }
  const vr = verticalRange(model);
  const view = fitView({ u0: uMin, u1: uMax, v0: vr.min, v1: vr.max }, region, { pad });
  const prims: Prim[] = [];
  if (opts.datum ?? true) prims.push(...datumLines(model.levels, view, region));
  beyond.sort((a, b) => b.depth - a.depth);
  for (const item of beyond) item.draw(prims, view);
  for (const item of cut) item(prims, view);
  return { view, prims };
}

/** Spec for an elevation seen from one side of the model (plane pushed outside the geometry). */
export function elevationSpec(
  model: BimModel,
  side: "south" | "north" | "east" | "west",
): OrthoSpec {
  const b = modelBounds(model);
  const axis: "x" | "z" = side === "south" || side === "north" ? "x" : "z";
  const look: 1 | -1 = side === "south" || side === "east" ? -1 : 1;
  const zRange = axis === "x";
  return {
    axis,
    look,
    at: zRange
      ? look < 0
        ? b.z1 + 1
        : b.z0 - 1
      : look < 0
        ? b.x1 + 1
        : b.x0 - 1,
  };
}


