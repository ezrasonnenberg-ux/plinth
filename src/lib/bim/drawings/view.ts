import { DRAW_AREA, type Pt } from "./types";

/** Paper space: sheet millimetres, origin top-left of the A3 sheet, y down. */

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const PLAN_REGION: Region = DRAW_AREA;

export interface View {
  /** Sheet millimetres per metre. */
  k: number;
  /** Scale denominator (1:denom). */
  denom: number;
  label: string;
  /** World (u, v) → sheet (x, y). v points up the sheet (sections, elevations). */
  at: (u: number, v: number) => Pt;
  /** Plan mapping: world (x, z) → sheet, with +z down the sheet (north up). */
  plan: (x: number, z: number) => Pt;
}

/** Standard architectural scales, used pick-first-that-fits from the largest drawing. */
export const PLAN_SCALES = [20, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000];

export interface Extent {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/**
 * Fit a world extent into a sheet region at the largest standard scale that
 * fits, centred in the region. Content is never stretched: plans, sections and
 * elevations all share true scale in both directions.
 */
export function fitView(
  ext: Extent,
  region: Region = PLAN_REGION,
  opts: { pad?: number; scales?: number[] } = {},
): View {
  const pad = opts.pad ?? 20;
  const scales = opts.scales ?? PLAN_SCALES;
  const du = Math.max(0.5, ext.u1 - ext.u0);
  const dv = Math.max(0.5, ext.v1 - ext.v0);
  const availW = Math.max(10, region.w - 2 * pad);
  const availH = Math.max(10, region.h - 2 * pad);
  let denom = scales[scales.length - 1];
  for (const s of scales) {
    const k = 1000 / s;
    if (du * k <= availW && dv * k <= availH) {
      denom = s;
      break;
    }
  }
  const k = 1000 / denom;
  const cu = (ext.u0 + ext.u1) / 2;
  const cv = (ext.v0 + ext.v1) / 2;
  const cx = region.x + region.w / 2;
  const cy = region.y + region.h / 2;
  const at = (u: number, v: number): Pt => [cx + (u - cu) * k, cy - (v - cv) * k];
  return {
    k,
    denom,
    label: `1:${denom}`,
    at,
    plan: (x, z) => at(x, -z),
  };
}

/** Plan extent for `fitView` given world plan bounds (z flipped so north is up). */
export function planExtent(b: { x0: number; x1: number; z0: number; z1: number }): Extent {
  return { u0: b.x0, u1: b.x1, v0: -b.z1, v1: -b.z0 };
}

/** Effective paper scale denominator parsed from a sheet's scale label ("1:100" → 100). */
export function scaleDenominator(label: string): number | null {
  const m = /^1:(\d+(?:\.\d+)?)$/.exec(label.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}
