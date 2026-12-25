import type {
  BimModel,
  ColumnEl,
  ComponentEl,
  Level,
  MemberEl,
  OpeningEl,
  RoofEl,
  RoomEl,
  SlabEl,
  WallEl,
} from "../types";
import {
  computeMarks,
  isColumn,
  isComponent,
  isMember,
  isRoof,
  isRoom,
  isSlab,
  isWall,
  itemTypeOf,
  wallTypeOf,
} from "../types";
import {
  layoutOpenings,
  openingsByHost,
  polygonArea,
  polygonCentroid,
  wallVector,
} from "../rules";
import {
  columnQuad,
  componentQuad,
  levelBounds,
  memberQuad,
  roofEaves,
  wallQuad,
  type Bounds,
} from "./footprint";
import { northArrow } from "./frame";
import { angleDeg, arrowHead, normDeg, paperBounds, rotPt, rotRect, textWidth } from "./paper";
import {
  INK,
  PAPER,
  SLAB_TINT,
  circle,
  line,
  polygon,
  polyline,
  text,
  type Prim,
  type Pt,
  type Role,
} from "./types";
import { PLAN_REGION, fitView, planExtent, type Region, type View } from "./view";

/** Plan views: floor plans, service backgrounds and the cover key plan. */

export interface SectionMarker {
  id: string;
  sheetNumber: string;
  axis: "x" | "z";
  /** World coordinate of the cut plane (z for an "x" section, x for a "z" section). */
  at: number;
  look: 1 | -1;
}

export interface PlanOptions {
  /** Pale service-plan background: no fills, tags, dimensions or section markers. */
  light?: boolean;
  tags?: boolean;
  dims?: boolean;
  markers?: SectionMarker[];
  region?: Region;
  pad?: number;
  /** Draw the north arrow (default true unless light). */
  north?: boolean;
  /** Print room names and areas (default true unless light). */
  labels?: boolean;
}

export interface PlanDrawing {
  view: View;
  bounds: Bounds;
  prims: Prim[];
}

const LIGHT_FILL = "#e8e5df";

/** Even-odd point-in-polygon test in paper space. */
function inPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Where a slab's area label can sit: at the centroid when nothing is in the way,
 * otherwise nudged inside the outline until it clears the opening tag bubbles and
 * the lines (`clear` is the radius to keep free, about half the label's width).
 * Returns null when no candidate stays inside the slab – the label is then dropped
 * rather than printed over a wall.
 */
function areaLabelSpot(base: Pt, poly: Pt[], tags: Pt[], clear = 11): Pt | null {
  const spots: [number, number][] = [
    [0, 0], [0, -6], [0, 6], [-14, 0], [14, 0],
    [-14, -6], [14, -6], [-14, 6], [14, 6],
    [0, -18], [0, 18], [-24, 0], [24, 0],
    [-24, -12], [24, -12], [-24, 12], [24, 12],
  ];
  for (const [dx, dy] of spots) {
    const p: Pt = [base[0] + dx, base[1] + dy];
    if (!inPolygon(p, poly)) continue;
    if (tags.some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) < clear)) continue;
    return p;
  }
  return null;
}

/** Local paper frame of a wall: P(along, side) in sheet mm around its midpoint. */
interface WallFrame {
  c: Pt;
  deg: number;
  P: (along: number, side: number) => Pt;
}

function wallFrame(view: View, w: WallEl): WallFrame {
  const v = wallVector(w);
  const c = view.plan((w.start[0] + w.end[0]) / 2, (w.start[1] + w.end[1]) / 2);
  const pu: Pt = [v.ux, v.uz];
  const pn: Pt = [v.uz, -v.ux];
  const deg = angleDeg([0, 0], pu);
  const P = (along: number, side: number): Pt => [
    c[0] + (pu[0] * along + pn[0] * side) * view.k,
    c[1] + (pu[1] * along + pn[1] * side) * view.k,
  ];
  return { c, deg, P };
}

/**
 * Centre of the widest stretch of wall that no opening occupies, measured from
 * the wall start. Returns null when nothing on the wall is wide enough, so the
 * type tag is dropped rather than printed over a door or window.
 */
function clearSpan(w: WallEl, openings: OpeningEl[], need: number): number | null {
  const span = wallVector(w).len;
  const ops = layoutOpenings(w, openings)
    .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const [s, e] of ops) {
    gaps.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  gaps.push([cursor, span]);
  let best: [number, number] | null = null;
  for (const g of gaps) {
    if (g[1] - g[0] >= need && (!best || g[1] - g[0] > best[1] - best[0])) best = g;
  }
  return best ? (best[0] + best[1]) / 2 : null;
}

function drawFabric(
  prims: Prim[],
  model: BimModel,
  level: Level,
  view: View,
  light: boolean,
  avoid: Pt[] = [],
  labels = true,
): void {
  const wallList = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id);
  const slabList = model.elements.filter((e): e is SlabEl => isSlab(e) && e.levelId === level.id);
  const colList = model.elements.filter((e): e is ColumnEl => isColumn(e) && e.levelId === level.id);
  const memList = model.elements.filter((e): e is MemberEl => isMember(e) && e.levelId === level.id);
  const jointList = model.elements.filter(
    (e): e is ComponentEl => isComponent(e) && e.levelId === level.id,
  );
  const roofList = model.elements.filter((e): e is RoofEl => isRoof(e) && e.levelId === level.id);
  const hosted = openingsByHost(model);
  const marks = computeMarks(model);
  const plan = view.plan;
  /** Pillar footprint on paper: a round pillar is a circle, every other one its quad. */
  const columnShape = (
    c: ColumnEl,
    style: { fill: string; role: Role; width: number },
  ): Prim =>
    itemTypeOf(c, "pillar").shape === "round"
      ? circle(plan(c.position[0], c.position[1]), (c.width / 2) * view.k, style)
      : polygon(columnQuad(c).map(([x, z]) => plan(x, z)), style);

  // where the opening tag bubbles and section lines will sit, so slab areas can
  // step out of their way
  const tagPts: Pt[] = [...avoid];
  for (const w of wallList) {
    const v = wallVector(w);
    const ht = wallTypeOf(w).thickness / 2;
    const frame = wallFrame(view, w);
    for (const o of layoutOpenings(w, hosted.get(w.id) ?? [])) {
      tagPts.push(rotPt(frame.c, (o.offset - v.len / 2) * view.k, -(ht + 1.15) * view.k, frame.deg));
    }
  }

  // slabs
  for (const s of slabList) {
    const pts = s.points.map(([x, z]) => plan(x, z));
    if (light) {
      prims.push(polygon(pts, { role: "muted", width: 0.2, dash: "1.5 1" }));
      continue;
    }
    prims.push(polygon(pts, { fill: SLAB_TINT, role: "ink", width: 0.24, dash: "2 1.2" }));
    const c = polygonCentroid(s.points);
    const p = areaLabelSpot(plan(c[0], c[1]), pts, tagPts);
    if (p) {
      prims.push(
        text([p[0], p[1] + 0.8], `${polygonArea(s.points).toFixed(1)} m²`, {
          size: 2.2,
          role: "dim",
          anchor: "middle",
        }),
      );
    }
  }

  // roofs: eave outline (offset footprint) + hip lines to the apex projection
  for (const r of roofList) {
    const eaves = roofEaves(r);
    const c = polygonCentroid(r.points);
    const cp = plan(c[0], c[1]);
    const pts = eaves.map(([x, z]) => plan(x, z));
    if (light) {
      prims.push(polygon(pts, { role: "muted", width: 0.22, dash: "1.5 1" }));
      continue;
    }
    prims.push(polygon(pts, { role: "dim", width: 0.26, dash: "2.5 1.2" }));
    for (const p of pts) prims.push(line(p, cp, { role: "dim", width: 0.18, dash: "2.5 1.2" }));
    const rl = `ROOF +${r.rise.toFixed(2)} m`;
    const rp = areaLabelSpot([cp[0], cp[1] + 0.8], pts, tagPts, textWidth(rl, 2.2) / 2 + 4) ?? cp;
    prims.push(
      text([rp[0], rp[1] + 0.8], rl, {
        size: 2.2,
        role: "dim",
        anchor: "middle",
      }),
    );
  }

  // walls: outline including corner join extensions
  const quads = wallList.map((w) => wallQuad(w, wallList).map(([x, z]) => plan(x, z)));
  if (light) {
    for (const q of quads) prims.push(polygon(q, { fill: LIGHT_FILL, role: "muted", width: 0.25 }));
    for (const c of colList) {
      prims.push(columnShape(c, { fill: LIGHT_FILL, role: "muted", width: 0.25 }));
    }
    for (const m of memList) {
      prims.push(
        polygon(memberQuad(m).map(([x, z]) => plan(x, z)), {
          fill: LIGHT_FILL,
          role: "muted",
          width: 0.22,
          dash: "1.5 1",
        }),
      );
    }
    for (const j of jointList) {
      prims.push(
        polygon(componentQuad(j).map(([x, z]) => plan(x, z)), {
          fill: LIGHT_FILL,
          role: "muted",
          width: 0.22,
        }),
      );
    }
    // Leave the door and window openings open so service runs can be read
    // passing through them instead of crossing a solid band.
    for (const w of wallList) {
      const v = wallVector(w);
      const ht = wallTypeOf(w).thickness / 2;
      const { P } = wallFrame(view, w);
      for (const o of layoutOpenings(w, hosted.get(w.id) ?? [])) {
        const hw = o.width / 2;
        const u = o.offset - v.len / 2;
        prims.push(
          polygon([P(u - hw, -ht), P(u + hw, -ht), P(u + hw, ht), P(u - hw, ht)], {
            fill: PAPER,
            color: "none",
          }),
        );
      }
    }
    return;
  }

  // two-pass: ink silhouette, then paper fill – merges walls at corners
  for (const q of quads) prims.push(polygon(q, { fill: INK, role: "ink", width: 0.55 }));
  for (const q of quads) prims.push(polygon(q, { fill: PAPER, color: "none" }));

  // openings: punch the wall, draw the symbol, then tag it on the free face
  for (const w of wallList) {
    const v = wallVector(w);
    const t = wallTypeOf(w).thickness;
    const ht = t / 2;
    const frame = wallFrame(view, w);
    const { P, deg, c: wc } = frame;
    for (const o of layoutOpenings(w, hosted.get(w.id) ?? [])) {
      const hw = o.width / 2;
      // P() measures along the wall from its midpoint, so shift the opening by
      // its offset from the wall start.
      const u = o.offset - v.len / 2;
      prims.push(
        polygon([P(u - hw, -ht), P(u + hw, -ht), P(u + hw, ht), P(u - hw, ht)], {
          fill: PAPER,
          color: "none",
        }),
        line(P(u - hw, -ht), P(u - hw, ht), { role: "ink", width: 0.4 }),
        line(P(u + hw, -ht), P(u + hw, ht), { role: "ink", width: 0.4 }),
      );
      if (o.type === "door") {
        const steps = 10;
        const arc: Pt[] = [];
        for (let i = 0; i <= steps; i++) {
          const th = (Math.PI / 2) * (i / steps);
          arc.push(P(u - hw + o.width * Math.cos(th), o.width * Math.sin(th)));
        }
        prims.push(
          polyline(arc, { role: "ink", width: 0.22 }),
          line(P(u - hw, 0), P(u - hw, o.width), { role: "ink", width: 0.45 }),
        );
      } else {
        prims.push(
          line(P(u - hw, -ht / 2), P(u + hw, -ht / 2), { role: "ink", width: 0.25 }),
          line(P(u - hw, ht / 2), P(u + hw, ht / 2), { role: "ink", width: 0.25 }),
        );
      }
      // Opening mark: leader from the opening centre to a bubble just clear of the
      // outer wall face, so it stays inside the dimension lines.
      const mid = view.plan(w.start[0] + v.ux * o.offset, w.start[1] + v.uz * o.offset);
      const tag = rotPt(wc, (o.offset - v.len / 2) * view.k, -ht * view.k - 5.5, deg);
      prims.push(
        line(mid, tag, { role: "tag", width: 0.22 }),
        circle(tag, 2.8, { fill: PAPER, role: "tag", width: 0.32 }),
        text(tag, marks.get(o.id) ?? "", {
          size: 1.85,
          bold: true,
          role: "tag",
          anchor: "middle",
          dy: 0.66,
        }),
      );
    }
  }

  // columns (after walls so they cut through wall fills)
  for (const c of colList) {
    prims.push(columnShape(c, { fill: PAPER, role: "ink", width: 0.4 }));
  }

  // beams: dashed outline – the member is overhead, above the cut plane
  for (const m of memList) {
    prims.push(
      polygon(memberQuad(m).map(([x, z]) => plan(x, z)), {
        role: "ink",
        width: 0.3,
        dash: "2 1.2",
      }),
    );
  }

  // point items (plates, cleats, brackets): solid outline like the columns
  for (const j of jointList) {
    prims.push(
      polygon(componentQuad(j).map(([x, z]) => plan(x, z)), {
        fill: PAPER,
        role: "ink",
        width: 0.35,
      }),
    );
  }

  // room names: the label the user typed over the floor area, stepped off the
  // opening tags and the section / dimension lines like the slab area labels.
  if (labels) {
    const roomList = model.elements.filter(
      (e): e is RoomEl => isRoom(e) && e.levelId === level.id,
    );
    for (const r of roomList) {
      const c = polygonCentroid(r.points);
      const pts = r.points.map(([x, z]) => plan(x, z));
      const area = `${polygonArea(r.points).toFixed(1)} m²`;
      const clear = Math.max(11, textWidth(r.name, 2.6) / 2 + 3);
      const base = plan(c[0], c[1]);
      // Prefer a spot clear of the opening tags and the section / dimension
      // lines; a room too tight to step aside keeps its label on the centroid
      // (like a roof) rather than losing the name the user typed.
      const p =
        areaLabelSpot(base, pts, tagPts, clear) ??
        areaLabelSpot(base, pts, [], clear) ??
        (inPolygon(base, pts) ? base : null);
      if (!p) continue;
      prims.push(
        text([p[0], p[1] - 0.6], r.name, {
          size: 2.6,
          bold: true,
          role: "ink",
          anchor: "middle",
        }),
        text([p[0], p[1] + 2.5], area, { size: 2.0, role: "dim", anchor: "middle" }),
      );
    }
  }
}

/** Dimension text that sits just outside the line it labels (never upside down). */
function dimLabel(p: Pt, s: string, deg: number): Prim {
  const d = normDeg(deg);
  const flipped = Math.abs(d - deg) > 1;
  return text(p, s, {
    size: 2.15,
    role: "dim",
    anchor: "middle",
    rotate: d,
    dy: flipped ? -2.45 : 2.45,
  });
}

interface DimPlan {
  centre: Pt;
  /** Wall envelope in model space: work beyond it is a porch, balcony or canopy. */
  env: Bounds;
  /** Outlines of slabs, columns and roofs on the level, in model space. */
  built: [number, number][][];
}

/** One wall's dimension line: which side of the wall it runs on, in model space. */
interface WallDim {
  w: WallEl;
  side: number;
  a: [number, number];
  b: [number, number];
}

/**
 * Decide where every wall's dimension line runs. Planned before anything is
 * printed so slab and roof labels can step around the lines as well.
 */
function planDims(walls: WallEl[], view: View, plan: DimPlan): WallDim[] {
  const { centre, env, built } = plan;
  const out: WallDim[] = [];
  for (const w of walls) {
    const v = wallVector(w);
    if (v.len < 1.2) continue;
    const { P } = wallFrame(view, w);
    // Dimension line 16 mm of paper outside the wall face (kept in paper space so
    // every scale looks the same): far enough out to clear the section bubbles,
    // which sit inside it. On whichever side stands further from the plan centre —
    // exterior walls are dimensioned outside, not across the rooms.
    const th = wallTypeOf(w).thickness / 2;
    const off = th + 16 / view.k;
    const away = (s: number) => Math.hypot(P(0, s)[0] - centre[0], P(0, s)[1] - centre[1]);
    const side = away(-off) >= away(off) ? -off : off;
    const h = v.len / 2;
    // `P` measures along the wall from its midpoint, so the line ends are the same
    // points carried into model space.
    const mx = (w.start[0] + w.end[0]) / 2;
    const mz = (w.start[1] + w.end[1]) / 2;
    const a: [number, number] = [mx - v.ux * h + v.uz * side, mz - v.uz * h - v.ux * side];
    const b: [number, number] = [mx + v.ux * h + v.uz * side, mz + v.uz * h - v.ux * side];
    // A porch slab, balcony or canopy standing against the outside face would be
    // printed over by the line, so those walls keep their dimension out of the
    // drawing. Only work clear of the wall envelope counts — the floor slab of the
    // same level lies inside it and must never hide a dimension.
    const steps = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
    const blocked = built.some((poly) => {
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const inside =
          p[0] > env.x0 - 0.35 && p[0] < env.x1 + 0.35 && p[1] > env.z0 - 0.35 && p[1] < env.z1 + 0.35;
        if (!inside && inPolygon(p, poly)) return true;
      }
      return false;
    });
    if (!blocked) out.push({ w, side, a, b });
  }
  return out;
}

/** Points along the planned dimension lines, so labels can step out of their way. */
function dimLinePoints(lines: WallDim[], view: View): Pt[] {
  const out: Pt[] = [];
  for (const d of lines) {
    const a = view.plan(d.a[0], d.a[1]);
    const b = view.plan(d.b[0], d.b[1]);
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function drawDims(
  prims: Prim[],
  view: View,
  lines: WallDim[],
  ctx: { avoid: Pt[]; hosted: Map<string, OpeningEl[]> },
): void {
  for (const { w, side } of lines) {
    const v = wallVector(w);
    const { P, deg } = wallFrame(view, w);
    const tick = 1.1 / view.k;
    const h = v.len / 2;
    // Print the number in the widest clear stretch of wall, so no opening tag
    // leader drops onto it, then nudge it again if a section bubble is in the way.
    const label = v.len.toFixed(2);
    const need = textWidth(label, 2.15) / view.k + 0.4;
    let at = (clearSpan(w, ctx.hosted.get(w.id) ?? [], need) ?? h) - h;
    const mid = P(at, side);
    if (ctx.avoid.some((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]) < 9)) {
      at = Math.max(-h + need / 2, Math.min(h - need / 2, at + need / 2 + 6 / view.k));
    }
    prims.push(
      line(P(-h, side), P(h, side), { role: "dim", width: 0.18 }),
      line(P(-h, side - tick), P(-h, side + tick), { role: "dim", width: 0.25 }),
      line(P(h, side - tick), P(h, side + tick), { role: "dim", width: 0.25 }),
      dimLabel(P(at, side), label, deg),
    );
  }
}

/**
 * Distance a section bubble sits outside the plan: close to the walls and inside
 * the band the dimension lines run in, so the line ends stay on the sheet.
 */
const MARKER_OFFSET = 9;

/**
 * Position for a dimension number along its line, stepped off the points where a
 * section line crosses it so the two never print on top of each other.
 */
function dimTextAt(
  mid: number,
  lo: number,
  hi: number,
  half: number,
  blocked: number[],
): number {
  const step = half * 2 + 3;
  for (const k of [0, -1, 1, -2, 2]) {
    const c = mid + k * step;
    if (c - half < lo || c + half > hi) continue;
    if (blocked.some((x) => Math.abs(x - c) < half + 2)) continue;
    return c;
  }
  return mid;
}

function drawOverallDims(
  prims: Prim[],
  b: Bounds,
  pb: { minX: number; minY: number; maxX: number; maxY: number },
  secX: number[],
  secY: number[],
): void {
  // overall width below the plan, clear of the wall dimension lines
  const y = pb.maxY + 22;
  const wLabel = (b.x1 - b.x0).toFixed(2);
  const wx = dimTextAt(
    (pb.minX + pb.maxX) / 2,
    pb.minX,
    pb.maxX,
    textWidth(wLabel, 2.3) / 2,
    secX,
  );
  prims.push(
    line([pb.minX, y], [pb.maxX, y], { role: "dim", width: 0.2 }),
    line([pb.minX, y - 1.1], [pb.minX, y + 1.1], { role: "dim", width: 0.3 }),
    line([pb.maxX, y - 1.1], [pb.maxX, y + 1.1], { role: "dim", width: 0.3 }),
    text([wx, y - 1.2], wLabel, { size: 2.3, role: "dim", anchor: "middle" }),
  );
  // overall depth to the left of the plan, clear of the wall dimension lines
  const x = pb.minX - 22;
  const dLabel = (b.z1 - b.z0).toFixed(2);
  const dy = dimTextAt(
    (pb.minY + pb.maxY) / 2,
    pb.minY,
    pb.maxY,
    textWidth(dLabel, 2.3) / 2,
    secY,
  );
  prims.push(
    line([x, pb.minY], [x, pb.maxY], { role: "dim", width: 0.2 }),
    line([x - 1.1, pb.minY], [x + 1.1, pb.minY], { role: "dim", width: 0.3 }),
    line([x - 1.1, pb.maxY], [x + 1.1, pb.maxY], { role: "dim", width: 0.3 }),
    text([x - 1.2, dy], dLabel, {
      size: 2.3,
      role: "dim",
      anchor: "middle",
      rotate: -90,
    }),
  );
}

function markerBubble(c: Pt, ang: number, m: SectionMarker): Prim[] {
  const r = (ang * Math.PI) / 180;
  const dx = Math.cos(r);
  const dy = Math.sin(r);
  const tip: Pt = [c[0] + dx * 13, c[1] + dy * 13];
  return [
    circle(c, 5.2, { fill: PAPER, role: "ink", width: 0.4 }),
    text(c, m.id, { size: 3.4, bold: true, anchor: "middle", dy: 1.2 }),
    line([c[0] + dx * 5.8, c[1] + dy * 5.8], [c[0] + dx * 11, c[1] + dy * 11], {
      role: "ink",
      width: 0.45,
    }),
    polygon(arrowHead(tip, ang, 3, 1.15), { fill: INK, color: "none" }),
  ];
}

interface MarkerEnd {
  c: Pt;
  ang: number;
  m: SectionMarker;
  /** The other end of the same section line. */
  other: Pt;
}

/** Both ends (bubble centres) of every section marker line. */
function markerEnds(
  markers: SectionMarker[],
  view: View,
  b: Bounds,
  pb: { minX: number; minY: number; maxX: number; maxY: number },
): MarkerEnd[] {
  const out: MarkerEnd[] = [];
  for (const m of markers) {
    if (m.axis === "x") {
      const y = view.plan(b.x0, m.at)[1];
      const x0 = pb.minX - MARKER_OFFSET;
      const x1 = pb.maxX + MARKER_OFFSET;
      const ang = m.look < 0 ? -90 : 90;
      out.push({ c: [x0, y], ang, m, other: [x1, y] }, { c: [x1, y], ang, m, other: [x0, y] });
    } else {
      const x = view.plan(m.at, b.z0)[0];
      const y0 = pb.minY - MARKER_OFFSET;
      const y1 = pb.maxY + MARKER_OFFSET;
      const ang = m.look < 0 ? 180 : 0;
      out.push({ c: [x, y0], ang, m, other: [x, y1] }, { c: [x, y1], ang, m, other: [x, y0] });
    }
  }
  return out;
}

function drawMarkers(prims: Prim[], ends: MarkerEnd[]): void {
  const drawn = new Set<string>();
  for (const e of ends) {
    if (!drawn.has(e.m.id)) {
      drawn.add(e.m.id);
      prims.push(line(e.other, e.c, { role: "ink", width: 0.45, dash: "6 1.6" }));
    }
    prims.push(...markerBubble(e.c, e.ang, e.m));
  }
}

export function drawPlan(model: BimModel, level: Level, opts: PlanOptions = {}): PlanDrawing {
  const light = opts.light ?? false;
  const markers = opts.markers ?? [];
  const region = opts.region ?? PLAN_REGION;
  const pad = opts.pad ?? (light ? 14 : 28);
  const bounds = levelBounds(model, level.id) ?? { x0: 0, x1: 10, z0: 0, z1: 7 };
  const view = fitView(planExtent(bounds), region, { pad });
  const prims: Prim[] = [];
  const walls = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id);
  const quads = walls.map((w) => wallQuad(w, walls));
  const built: [number, number][][] = [];
  for (const e of model.elements) {
    if (e.levelId !== level.id) continue;
    if (isSlab(e)) built.push(e.points);
    else if (isColumn(e)) built.push(columnQuad(e));
    else if (isMember(e)) built.push(memberQuad(e));
    else if (isComponent(e)) built.push(componentQuad(e));
    else if (isRoof(e)) built.push(roofEaves(e));
  }
  // Envelope of the walls: slab or column work inside it is the floor or a small
  // overhang, anything standing well outside it is a porch, balcony or canopy.
  const env: Bounds = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const q of quads) {
    for (const [x, z] of q) {
      env.x0 = Math.min(env.x0, x);
      env.x1 = Math.max(env.x1, x);
      env.z0 = Math.min(env.z0, z);
      env.z1 = Math.max(env.z1, z);
    }
  }
  const wantDims = (opts.dims ?? true) && !light;
  const dimLines = wantDims
    ? planDims(walls, view, {
        centre: view.plan((bounds.x0 + bounds.x1) / 2, (bounds.z0 + bounds.z1) / 2),
        env,
        built,
      })
    : [];
  // Points along the section and dimension lines, so slab and roof labels step
  // out of the way of both.
  const linePts: Pt[] = [...dimLinePoints(dimLines, view)];
  for (const m of markers) {
    if (m.axis === "x") {
      const y = view.plan(bounds.x0, m.at)[1];
      for (let x = region.x; x <= region.x + region.w; x += 8) linePts.push([x, y]);
    } else {
      const x = view.plan(m.at, bounds.z0)[0];
      for (let y = region.y; y <= region.y + region.h; y += 8) linePts.push([x, y]);
    }
  }
  drawFabric(prims, model, level, view, light, light ? [] : linePts, opts.labels ?? !light);

  if (!light) {
    // wall type tags (short type names, e.g. "Brick 300")
    const hosted = openingsByHost(model);
    for (const w of walls) {
      const v = wallVector(w);
      if (v.len < 2.2) continue;
      const type = wallTypeOf(w);
      const label = type.name.split("–").pop()?.trim() ?? type.name;
      const frame = wallFrame(view, w);
      const d = normDeg(frame.deg);
      const bw = textWidth(label, 1.9) + 3.2;
      // Sit the tag on the widest clear stretch of wall so it never covers an opening.
      const at = clearSpan(w, hosted.get(w.id) ?? [], bw / view.k + 0.3);
      if (at === null) continue;
      const c = frame.P(at - v.len / 2, 0);
      prims.push(
        polygon(rotRect(c, bw, 3.6, d), { fill: PAPER, role: "line", width: 0.22 }),
        text(c, label, { size: 1.9, role: "line", anchor: "middle", rotate: d, dy: 0.66 }),
      );
    }

    const pts: Pt[] = [];
    for (const q of quads) for (const [x, z] of q) pts.push(view.plan(x, z));
    for (const poly of built) for (const [x, z] of poly) pts.push(view.plan(x, z));
    const pb = paperBounds(pts);
    const ends = markers.length ? markerEnds(markers, view, bounds, pb) : [];
    if (wantDims) drawDims(prims, view, dimLines, { avoid: ends.map((e) => e.c), hosted });
    if (pts.length && wantDims) {
      const secX = markers
        .filter((m) => m.axis === "z")
        .map((m) => view.plan(m.at, bounds.z0)[0]);
      const secY = markers
        .filter((m) => m.axis === "x")
        .map((m) => view.plan(bounds.x0, m.at)[1]);
      drawOverallDims(prims, bounds, pb, secX, secY);
    }
    drawMarkers(prims, ends);
  }

  if (opts.north ?? !light) {
    prims.push(...northArrow([region.x + region.w - 13, region.y + 13]));
  }
  return { view, bounds, prims };
}
