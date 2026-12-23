import type { BimModel } from "../types";
import { drawOrtho, elevationSpec, type OrthoDrawing, type OrthoOptions } from "./section";
import { DRAW_AREA, line, text, type Prim } from "./types";

/** Exterior elevations: the orthographic view with the cut plane pushed off the model. */

export type ElevationSide = "south" | "north" | "east" | "west";

export const ELEVATION_SIDES: { side: ElevationSide; title: string }[] = [
  { side: "south", title: "South elevation" },
  { side: "north", title: "North elevation" },
  { side: "east", title: "East elevation" },
  { side: "west", title: "West elevation" },
];

export interface ElevationDrawing extends OrthoDrawing {
  side: ElevationSide;
  title: string;
}

export function elevationTitle(side: ElevationSide): string {
  return ELEVATION_SIDES.find((s) => s.side === side)?.title ?? "Elevation";
}

export function drawElevation(
  model: BimModel,
  side: ElevationSide,
  opts: OrthoOptions = {},
): ElevationDrawing {
  const region = opts.region ?? DRAW_AREA;
  const d = drawOrtho(model, elevationSpec(model, side), opts);
  const title = elevationTitle(side);
  const prims: Prim[] = [...d.prims];

  // ground line at the lowest level, spanning the drawing region
  const elevations = model.levels.map((l) => l.elevation);
  const ground = elevations.length ? Math.min(...elevations) : 0;
  const gy = d.view.at(0, ground)[1];
  prims.push(line([region.x + 6, gy], [region.x + region.w - 6, gy], { role: "ink", width: 0.7 }));

  prims.push(
    text([region.x + region.w / 2, region.y + region.h - 5], `${title}  ·  ${d.view.label}`, {
      size: 3.2,
      role: "ink",
      anchor: "middle",
      bold: true,
    }),
  );
  return { ...d, prims, side, title };
}
