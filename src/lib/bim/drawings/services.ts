import type {
  BimModel,
  DeviceGlyph,
  Level,
  ServiceDeviceEl,
  ServiceRunEl,
  ServiceSystem,
} from "../types";
import { devicePosition } from "../rules";
import { deviceTypeOf, isDevice, isRun, runTypeOf, systemDef } from "../types";
import { polylineMid, textWidth } from "./paper";
import { DRAW_AREA, PAPER, circle, line, polyline, rect, text, type Prim, type Pt } from "./types";
import type { Region, View } from "./view";

/**
 * Service plans (A-5xx): devices and runs drawn over the pale architectural
 * background. Symbols are paper-space glyphs so they stay legible at every
 * scale, and the colour is the system colour used in the 3D view.
 */

function deviceSymbol(glyph: DeviceGlyph, c: Pt, color: string): Prim[] {
  const o = { fill: PAPER, color, width: 0.32 };
  switch (glyph) {
    case "socket":
      return [
        circle(c, 1.5, o),
        line([c[0] - 0.55, c[1] - 0.55], [c[0] - 0.55, c[1] + 0.55], { color, width: 0.28 }),
        line([c[0] + 0.55, c[1] - 0.55], [c[0] + 0.55, c[1] + 0.55], { color, width: 0.28 }),
      ];
    case "switch":
      return [
        circle(c, 1.1, o),
        line([c[0], c[1]], [c[0] + 1.8, c[1] - 1.8], { color, width: 0.32 }),
      ];
    case "light": {
      const r = 2.2;
      const d = r * 0.62;
      return [
        circle(c, r, o),
        line([c[0] - d, c[1] - d], [c[0] + d, c[1] + d], { color, width: 0.26 }),
        line([c[0] - d, c[1] + d], [c[0] + d, c[1] - d], { color, width: 0.26 }),
      ];
    }
    case "db":
      return [
        rect(c[0] - 1.7, c[1] - 1.1, 3.4, 2.2, o),
        line([c[0] - 0.4, c[1] - 1.1], [c[0] - 0.4, c[1] + 1.1], { color, width: 0.26 }),
        line([c[0] + 0.6, c[1] - 1.1], [c[0] + 0.6, c[1] + 1.1], { color, width: 0.26 }),
      ];
    case "basin":
      return [
        rect(c[0] - 1.6, c[1] - 1.1, 3.2, 2.2, { ...o, radius: 0.7 }),
        circle(c, 0.5, { color, width: 0.26 }),
      ];
    case "shower":
      return [
        rect(c[0] - 1.5, c[1] - 1.5, 3.0, 3.0, o),
        line([c[0] - 1.5, c[1] - 1.5], [c[0] + 1.5, c[1] + 1.5], { color, width: 0.24 }),
        line([c[0] - 1.5, c[1] + 1.5], [c[0] + 1.5, c[1] - 1.5], { color, width: 0.24 }),
      ];
    case "heater":
      return [
        circle(c, 2.2, o),
        text(c, "WH", { size: 1.5, color, bold: true, anchor: "middle", dy: 0.5 }),
      ];
    case "wc":
      return [
        rect(c[0] - 1.1, c[1] - 2.0, 2.2, 1.1, o),
        circle([c[0], c[1] + 0.5], 1.35, o),
      ];
    case "drain":
      return [
        circle(c, 1.7, o),
        line([c[0] - 1.2, c[1]], [c[0] + 1.2, c[1]], { color, width: 0.26 }),
        line([c[0], c[1] - 1.2], [c[0], c[1] + 1.2], { color, width: 0.26 }),
      ];
  }
}

export interface ServicesLayer {
  prims: Prim[];
  /** Devices and runs per system on this level. */
  counts: Partial<Record<ServiceSystem, { devices: number; runs: number }>>;
}

function legend(
  items: { system: ServiceSystem; devices: number; runs: number }[],
  region: Region,
): Prim[] {
  const x = region.x + 4;
  const w = 76;
  const h = 11 + items.length * 5.2;
  const y = region.y + region.h - 6 - h;
  const out: Prim[] = [
    rect(x, y, w, h, { fill: PAPER, role: "muted", width: 0.28 }),
    text([x + 3, y + 5.4], "SERVICES LEGEND", { size: 2.1, bold: true, role: "ink" }),
  ];
  items.forEach((it, i) => {
    const sy = y + 11.4 + i * 5.2;
    const def = systemDef(it.system);
    out.push(
      line([x + 3, sy - 0.7], [x + 11, sy - 0.7], { color: def.color, width: 0.7 }),
      text([x + 13, sy], def.name, { size: 2.1, bold: true, role: "ink" }),
      text([x + w - 3, sy], `${it.devices} devices · ${it.runs} runs`, {
        size: 1.9,
        role: "dim",
        anchor: "end",
      }),
    );
  });
  return out;
}

export function drawServices(
  model: BimModel,
  level: Level,
  view: View,
  opts: { region?: Region } = {},
): ServicesLayer {
  const region = opts.region ?? DRAW_AREA;
  const prims: Prim[] = [];
  const counts: ServicesLayer["counts"] = {};

  const runs = model.elements.filter(
    (e): e is ServiceRunEl => isRun(e) && e.levelId === level.id,
  );
  const devices = model.elements.filter(
    (e): e is ServiceDeviceEl => isDevice(e) && e.levelId === level.id,
  );

  for (const run of runs) {
    const def = systemDef(run.system);
    const type = runTypeOf(run);
    const pts: Pt[] = run.points.map(([x, z]) => view.plan(x, z));
    if (pts.length < 2) continue;
    prims.push(
      polyline(pts, {
        color: def.color,
        width: type.shape === "rect" ? 0.9 : 0.5,
        dash: type.shape === "round" && run.system === "sewage" ? "3 1.2" : undefined,
        role: "tag",
      }),
    );
    for (const p of pts) {
      prims.push(
        type.shape === "round"
          ? circle(p, 0.62, { color: def.color, fill: def.color })
          : circle(p, 0.8, { color: def.color, fill: PAPER, width: 0.3 }),
      );
    }
    // short type tag at the middle of the route
    const mid = polylineMid(pts);
    const label = type.name.replace(/\s*Ø?\d+.*$/, "").trim();
    const boxW = textWidth(label, 1.7) + 2.4;
    prims.push(
      rect(mid[0] - boxW / 2, mid[1] - 3.6, boxW, 2.9, { fill: PAPER, color: "none" }),
      text([mid[0], mid[1] - 1.5], label, {
        size: 1.7,
        color: def.color,
        bold: true,
        anchor: "middle",
      }),
    );
    const c = counts[run.system] ?? { devices: 0, runs: 0 };
    c.runs += 1;
    counts[run.system] = c;
  }

  for (const dev of devices) {
    const def = systemDef(dev.system);
    const type = deviceTypeOf(dev);
    const [x, z] = devicePosition(model, dev);
    prims.push(...deviceSymbol(type.glyph, view.plan(x, z), def.color));
    const n = counts[dev.system] ?? { devices: 0, runs: 0 };
    n.devices += 1;
    counts[dev.system] = n;
  }

  const items = (Object.keys(counts) as ServiceSystem[]).map((system) => ({
    system,
    devices: counts[system]?.devices ?? 0,
    runs: counts[system]?.runs ?? 0,
  }));
  if (items.length) prims.push(...legend(items, region));
  else {
    prims.push(
      text(
        [region.x + region.w / 2, region.y + region.h / 2],
        "No services modelled on this level",
        { size: 3.2, role: "muted", anchor: "middle" },
      ),
    );
  }
  return { prims, counts };
}
