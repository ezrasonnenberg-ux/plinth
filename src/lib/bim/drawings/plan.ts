import type { BimModel, ColumnEl, Level, RoofEl, SlabEl, WallEl } from "../types";
import { computeMarks, isColumn, isRoof, isSlab, isWall, wallTypeOf } from "../types";
import {
  layoutOpenings,
  openingsByHost,
  polygonArea,
  polygonCentroid,
  wallVector,
} from "../rules";
import { columnQuad, levelBounds, roofEaves, wallQuad, type Bounds } from "./footprint";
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
 * otherwise nudged inside the outline until it clears the opening tag bubbles.
 * Returns null when no candidate stays inside the slab – the label is then dropped
 * rather than printed over a wall.
 */
function areaLabelSpot(base: Pt, poly: Pt[], tags: Pt[]): Pt | null {
  const spots: [number, number][] = [
    [0, 0], [0, -6], [0, 6], [-14, 0], [14, 0],
    [-14, -6], [14, -6], [-14, 6], [14, 6],
  ];
  for (const [dx, dy] of spots) {
    const p: Pt = [base[0] + dx, base[1] + dy];
    if (!inPolygon(p, poly)) continue;
    if (tags.some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) < 11)) continue;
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

function drawFabric(prims: Prim[], model: BimModel, level: Level, view: View, light: boolean): void {
  const wallList = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id);
  const slabList = model.elements.filter((e): e is SlabEl => isSlab(e) && e.levelId === level.id);
  const colList = model.elements.filter((e): e is ColumnEl => isColumn(e) && e.levelId === level.id);
  const roofList = model.elements.filter((e): e is RoofEl => isRoof(e) && e.levelId === level.id);
  const hosted = openingsByHost(model);
  const marks = computeMarks(model);
  const plan = view.plan;

  // where the opening tag bubbles will sit, so slab areas can step out of their way
  const tagPts: Pt[] = [];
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
    prims.push(
      text([cp[0], cp[1] + 0.8], `ROOF +${r.rise.toFixed(2)} m`, {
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
      prims.push(
        polygon(columnQuad(c).map(([x, z]) => plan(x, z)), {
          fill: LIGHT_FILL,
          role: "muted",
          width: 0.25,
        }),
      );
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
      prims.push(
        polygon([P(-hw, -ht), P(hw, -ht), P(hw, ht), P(-hw, ht)], { fill: PAPER, color: "none" }),
        line(P(-hw, -ht), P(-hw, ht), { role: "ink", width: 0.4 }),
        line(P(hw, -ht), P(hw, ht), { role: "ink", width: 0.4 }),
      );
      if (o.type === "door") {
        const steps = 10;
        const arc: Pt[] = [];
        for (let i = 0; i <= steps; i++) {
          const th = (Math.PI / 2) * (i / steps);
          arc.push(P(-hw + o.width * Math.cos(th), o.width * Math.sin(th)));
        }
        prims.push(
          polyline(arc, { role: "ink", width: 0.22 }),
          line(P(-hw, 0), P(-hw, o.width), { role: "ink", width: 0.45 }),
        );
      } else {
        prims.push(
          line(P(-hw, -ht / 2), P(hw, -ht / 2), { role: "ink", width: 0.25 }),
          line(P(-hw, ht / 2), P(hw, ht / 2), { role: "ink", width: 0.25 }),
        );
      }
      // opening mark: leader from the opening centre to a bubble beyond the swing
      const mid = view.plan(w.start[0] + v.ux * o.offset, w.start[1] + v.uz * o.offset);
      const tag = rotPt(wc, (o.offset - v.len / 2) * view.k, -(ht + 1.15) * view.k, deg);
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
    prims.push(
      polygon(columnQuad(c).map(([x, z]) => plan(x, z)), {
        fill: PAPER,
        role: "ink",
        width: 0.4,
      }),
    );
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

function drawDims(prims: Prim[], walls: WallEl[], view: View): void {
  for (const w of walls) {
    const v = wallVector(w);
    if (v.len < 1.2) continue;
    const { P, deg } = wallFrame(view, w);
    const side = -(wallTypeOf(w).thickness / 2 + 0.85);
    const h = v.len / 2;
    prims.push(
      line(P(-h, side), P(h, side), { role: "dim", width: 0.18 }),
      line(P(-h, side - 0.6), P(-h, side + 0.6), { role: "dim", width: 0.25 }),
      line(P(h, side - 0.6), P(h, side + 0.6), { role: "dim", width: 0.25 }),
      dimLabel(P(0, side), v.len.toFixed(2), deg),
    );
  }
}

function drawOverallDims(
  prims: Prim[],
  b: Bounds,
  pb: { minX: number; minY: number; maxX: number; maxY: number },
): void {
  // overall width below the plan
  const y = pb.maxY + 8;
  prims.push(
    line([pb.minX, y], [pb.maxX, y], { role: "dim", width: 0.2 }),
    line([pb.minX, y - 1.1], [pb.minX, y + 1.1], { role: "dim", width: 0.3 }),
    line([pb.maxX, y - 1.1], [pb.maxX, y + 1.1], { role: "dim", width: 0.3 }),
    text([(pb.minX + pb.maxX) / 2, y - 1.2], (b.x1 - b.x0).toFixed(2), {
      size: 2.3,
      role: "dim",
      anchor: "middle",
    }),
  );
  // overall depth to the left of the plan
  const x = pb.minX - 8;
  prims.push(
    line([x, pb.minY], [x, pb.maxY], { role: "dim", width: 0.2 }),
    line([x - 1.1, pb.minY], [x + 1.1, pb.minY], { role: "dim", width: 0.3 }),
    line([x - 1.1, pb.maxY], [x + 1.1, pb.maxY], { role: "dim", width: 0.3 }),
    text([x - 1.2, (pb.minY + pb.maxY) / 2], (b.z1 - b.z0).toFixed(2), {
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

function drawMarkers(
  prims: Prim[],
  markers: SectionMarker[],
  view: View,
  b: Bounds,
  pb: { minX: number; minY: number; maxX: number; maxY: number },
): void {
  for (const m of markers) {
    if (m.axis === "x") {
      const y = view.plan(b.x0, m.at)[1];
      const x0 = pb.minX - 9;
      const x1 = pb.maxX + 9;
      const ang = m.look < 0 ? -90 : 90;
      prims.push(line([x0, y], [x1, y], { role: "ink", width: 0.45, dash: "6 1.6" }));
      prims.push(...markerBubble([x0, y], ang, m), ...markerBubble([x1, y], ang, m));
    } else {
      const x = view.plan(m.at, b.z0)[0];
      const y0 = pb.minY - 9;
      const y1 = pb.maxY + 9;
      const ang = m.look < 0 ? 180 : 0;
      prims.push(line([x, y0], [x, y1], { role: "ink", width: 0.45, dash: "6 1.6" }));
      prims.push(...markerBubble([x, y0], ang, m), ...markerBubble([x, y1], ang, m));
    }
  }
}

export function drawPlan(model: BimModel, level: Level, opts: PlanOptions = {}): PlanDrawing {
  const light = opts.light ?? false;
  const region = opts.region ?? PLAN_REGION;
  const pad = opts.pad ?? (light ? 14 : 26);
  const bounds = levelBounds(model, level.id) ?? { x0: 0, x1: 10, z0: 0, z1: 7 };
  const view = fitView(planExtent(bounds), region, { pad });
  const prims: Prim[] = [];
  drawFabric(prims, model, level, view, light);
  const walls = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id);

  if (!light) {
    // wall type tags (short type names, e.g. "Brick 300")
    for (const w of walls) {
      const v = wallVector(w);
      if (v.len < 2.2) continue;
      const type = wallTypeOf(w);
      const label = type.name.split("–").pop()?.trim() ?? type.name;
      const frame = wallFrame(view, w);
      const d = normDeg(frame.deg);
      const bw = textWidth(label, 1.9) + 3.2;
      prims.push(
        polygon(rotRect(frame.c, bw, 3.6, d), { fill: PAPER, role: "line", width: 0.22 }),
        text(frame.c, label, { size: 1.9, role: "line", anchor: "middle", rotate: d, dy: 0.66 }),
      );
    }

    const dims = opts.dims ?? true;
    if (dims) drawDims(prims, walls, view);

    const pts: Pt[] = [];
    for (const w of walls) pts.push(...wallQuad(w, walls).map(([x, z]) => view.plan(x, z)));
    for (const e of model.elements) {
      if (e.levelId !== level.id) continue;
      if (isSlab(e)) pts.push(...e.points.map(([x, z]) => view.plan(x, z)));
      else if (isColumn(e)) pts.push(...columnQuad(e).map(([x, z]) => view.plan(x, z)));
      else if (isRoof(e)) pts.push(...roofEaves(e).map(([x, z]) => view.plan(x, z)));
    }
    const pb = paperBounds(pts);
    if (pts.length && dims) drawOverallDims(prims, bounds, pb);
    if (opts.markers?.length) drawMarkers(prims, opts.markers, view, bounds, pb);
  }

  if (opts.north ?? !light) {
    prims.push(...northArrow([region.x + region.w - 13, region.y + 13]));
  }
  return { view, bounds, prims };
}
