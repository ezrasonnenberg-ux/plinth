import type { BimModel, Vec2 } from "./types";
import { computeMarks, isColumn, isOpening, isRoof, isSlab, isWall, wallTypeOf } from "./types";
import {
  layoutOpenings,
  openingBox,
  openingsByHost,
  offsetPolygon,
  polygonArea,
  polygonCentroid,
  polygonPerimeter,
  wallVector,
} from "./rules";

/**
 * Quantity take-off. This is the "I" in BIM: because the model is data, we can
 * query it for schedules, costs and reports without touching any geometry.
 */

export interface ScheduleTable {
  id: string;
  title: string;
  headers: string[];
  rows: string[][];
  footer?: string[];
}

export interface ModelSummary {
  walls: number;
  wallArea: number;
  wallVolume: number;
  slabArea: number;
  slabVolume: number;
  columns: number;
  doors: number;
  windows: number;
  roofs: number;
  roofArea: number;
}

/** Sloped surface area of a hip roof over `points` with eave overhang and rise. */
export function roofSurfaceArea(points: Vec2[], overhang: number, rise: number): number {
  const poly = offsetPolygon(points, overhang);
  const c = polygonCentroid(poly);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) continue;
    const dist = Math.abs(dx * (c[1] - a[1]) - dz * (c[0] - a[0])) / len;
    area += 0.5 * len * Math.hypot(rise, dist);
  }
  return area;
}

const f = (n: number, d = 2) => n.toFixed(d);

export function wallMetrics(model: BimModel) {
  const hosted = openingsByHost(model);
  return model.elements.filter(isWall).map((w) => {
    const { len } = wallVector(w);
    const t = wallTypeOf(w).thickness;
    const gross = len * w.height;
    const ops = layoutOpenings(w, hosted.get(w.id) ?? []);
    const openingArea = ops.reduce((a, o) => a + o.width * openingBox(o, w).h, 0);
    const net = Math.max(0, gross - openingArea);
    return { wall: w, len, gross, openingArea, net, volume: net * t };
  });
}

export function summarize(model: BimModel): ModelSummary {
  const wm = wallMetrics(model);
  const slabs = model.elements.filter(isSlab);
  const roofs = model.elements.filter(isRoof);
  return {
    roofs: roofs.length,
    roofArea: roofs.reduce((a, r) => a + roofSurfaceArea(r.points, r.overhang, r.rise), 0),
    walls: wm.length,
    wallArea: wm.reduce((a, r) => a + r.net, 0),
    wallVolume: wm.reduce((a, r) => a + r.volume, 0),
    slabArea: slabs.reduce((a, s) => a + polygonArea(s.points), 0),
    slabVolume: slabs.reduce((a, s) => a + polygonArea(s.points) * s.thickness, 0),
    columns: model.elements.filter(isColumn).length,
    doors: model.elements.filter((e) => e.type === "door").length,
    windows: model.elements.filter((e) => e.type === "window").length,
  };
}

export function buildSchedules(model: BimModel): ScheduleTable[] {
  const marks = computeMarks(model);
  const levelName = new Map(model.levels.map((l) => [l.id, l.name]));
  const tables: ScheduleTable[] = [];

  const wm = wallMetrics(model);
  tables.push({
    id: "walls",
    title: "Wall schedule",
    headers: ["Mark", "Level", "Type", "Length (m)", "Height (m)", "Net area (m²)", "Volume (m³)"],
    rows: wm.map((r) => [
      marks.get(r.wall.id) ?? "",
      levelName.get(r.wall.levelId) ?? "–",
      wallTypeOf(r.wall).name,
      f(r.len),
      f(r.wall.height),
      f(r.net),
      f(r.volume, 3),
    ]),
    footer: [
      `${wm.length} walls`,
      "",
      "",
      f(wm.reduce((a, r) => a + r.len, 0)),
      "",
      f(wm.reduce((a, r) => a + r.net, 0)),
      f(wm.reduce((a, r) => a + r.volume, 0), 3),
    ],
  });

  const hosts = new Map(model.elements.filter(isWall).map((w) => [w.id, w]));
  const groups = new Map<string, { kind: string; w: number; h: number; sill: number; count: number }>();
  for (const o of model.elements.filter(isOpening)) {
    const wall = hosts.get(o.hostId);
    const h = wall ? openingBox(o, wall).h : o.height;
    const key = `${o.type}|${o.width}|${h}|${o.sill}`;
    const g = groups.get(key) ?? {
      kind: o.type === "door" ? "Door" : "Window",
      w: o.width,
      h,
      sill: o.type === "door" ? 0 : o.sill,
      count: 0,
    };
    g.count += 1;
    groups.set(key, g);
  }
  const og = [...groups.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.w - b.w);
  tables.push({
    id: "openings",
    title: "Door & window schedule",
    headers: ["Category", "Width (m)", "Height (m)", "Sill (m)", "Count"],
    rows: og.map((g) => [g.kind, f(g.w), f(g.h), f(g.sill), String(g.count)]),
    footer: ["Total", "", "", "", String(og.reduce((a, g) => a + g.count, 0))],
  });

  const cols = model.elements.filter(isColumn);
  tables.push({
    id: "columns",
    title: "Column schedule",
    headers: ["Mark", "Level", "Size (m)", "Height (m)", "Volume (m³)"],
    rows: cols.map((c) => [
      marks.get(c.id) ?? "",
      levelName.get(c.levelId) ?? "–",
      `${f(c.width)} × ${f(c.depth)}`,
      f(c.height),
      f(c.width * c.depth * c.height, 3),
    ]),
    footer: [
      `${cols.length} columns`,
      "",
      "",
      "",
      f(cols.reduce((a, c) => a + c.width * c.depth * c.height, 0), 3),
    ],
  });

  const slabs = model.elements.filter(isSlab);
  tables.push({
    id: "slabs",
    title: "Floor / slab schedule",
    headers: ["Mark", "Level", "Thickness (m)", "Perimeter (m)", "Area (m²)", "Volume (m³)"],
    rows: slabs.map((s) => [
      marks.get(s.id) ?? "",
      levelName.get(s.levelId) ?? "–",
      f(s.thickness),
      f(polygonPerimeter(s.points)),
      f(polygonArea(s.points)),
      f(polygonArea(s.points) * s.thickness, 3),
    ]),
    footer: [
      `${slabs.length} slabs`,
      "",
      "",
      "",
      f(slabs.reduce((a, s) => a + polygonArea(s.points), 0)),
      f(slabs.reduce((a, s) => a + polygonArea(s.points) * s.thickness, 0), 3),
    ],
  });

  const roofs = model.elements.filter(isRoof);
  tables.push({
    id: "roofs",
    title: "Roof schedule",
    headers: ["Mark", "Level", "Footprint (m²)", "Eaves (m)", "Surface (m²)", "Rise (m)"],
    rows: roofs.map((r) => [
      marks.get(r.id) ?? "",
      levelName.get(r.levelId) ?? "–",
      f(polygonArea(r.points)),
      f(polygonPerimeter(r.points)),
      f(roofSurfaceArea(r.points, r.overhang, r.rise)),
      f(r.rise),
    ]),
    footer: [
      `${roofs.length} roofs`,
      "",
      f(roofs.reduce((a, r) => a + polygonArea(r.points), 0)),
      "",
      f(roofs.reduce((a, r) => a + roofSurfaceArea(r.points, r.overhang, r.rise), 0)),
      "",
    ],
  });

  return tables;
}

export function schedulesToCsv(tables: ScheduleTable[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return tables
    .map((t) =>
      [
        esc(t.title),
        t.headers.map(esc).join(","),
        ...t.rows.map((r) => r.map(esc).join(",")),
        ...(t.footer ? [t.footer.map(esc).join(",")] : []),
      ].join("\n"),
    )
    .join("\n\n");
}
