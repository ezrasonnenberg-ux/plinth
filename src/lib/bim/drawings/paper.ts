import type { Pt } from "./types";

/** Small paper-space helpers shared by every sheet builder. */

export const fmt = (n: number, d = 2) => n.toFixed(d);
export const rad = (deg: number) => (deg * Math.PI) / 180;

/** Helvetica-like average advance width per character, as a fraction of the em. */
export const CHAR_W = 0.52;
/** Text is set at `size / EM` mm (size reads as cap height), so the em is the unit to measure in. */
export const EM = 0.72;

export function textWidth(s: string, size: number): number {
  return (s.length * size * CHAR_W) / EM;
}

/** How many characters of `size` fit in `maxWidth` millimetres. */
function maxCharsFor(maxWidth: number, size: number): number {
  return Math.floor(maxWidth / ((size * CHAR_W) / EM));
}

/** Truncate to fit a width (mm) at a font size, keeping a visible ellipsis. */
export function fitText(s: string, maxWidth: number, size: number): string {
  if (textWidth(s, size) <= maxWidth) return s;
  const maxChars = Math.max(1, maxCharsFor(maxWidth, size));
  if (maxChars <= 1) return "…";
  return `${s.slice(0, maxChars - 1).trimEnd()}…`;
}

/** Greedy word wrap, capped at `maxLines` (the last line is ellipsised when capped). */
export function wrapText(s: string, maxWidth: number, size: number, maxLines = Infinity): string[] {
  const maxChars = Math.max(2, maxCharsFor(maxWidth, size));
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const cand = line ? `${line} ${word}` : word;
    if (cand.length <= maxChars) {
      line = cand;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[cut.length - 1] = fitText(`${cut[cut.length - 1]} …`, maxWidth, size);
    return cut;
  }
  return lines.length ? lines : [""];
}

/** Fold a paper rotation into (-90, 90] so labels never read upside down. */
export function normDeg(deg: number): number {
  let d = deg;
  while (d > 90) d -= 180;
  while (d <= -90) d += 180;
  return d;
}

/** Rotate an offset by a clockwise paper angle (SVG convention, y down). */
export function rotPt(c: Pt, dx: number, dy: number, deg: number): Pt {
  const r = rad(deg);
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [c[0] + dx * cos - dy * sin, c[1] + dx * sin + dy * cos];
}

/** Corners of a rectangle centred on `c`, rotated clockwise by `deg`. */
export function rotRect(c: Pt, w: number, h: number, deg: number): Pt[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    rotPt(c, -hw, -hh, deg),
    rotPt(c, hw, -hh, deg),
    rotPt(c, hw, hh, deg),
    rotPt(c, -hw, hh, deg),
  ];
}

/** Filled triangle arrowhead whose tip is at `tip`, pointing along `deg`. */
export function arrowHead(tip: Pt, deg: number, len = 2.8, half = 1.0): Pt[] {
  const r = rad(deg);
  const bx = tip[0] - Math.cos(r) * len;
  const by = tip[1] - Math.sin(r) * len;
  const nx = -Math.sin(r) * half;
  const ny = Math.cos(r) * half;
  return [tip, [bx + nx, by + ny], [bx - nx, by - ny]];
}

/** Paper angle (degrees) from a to b. */
export function angleDeg(a: Pt, b: Pt): number {
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

export function paperBounds(pts: Pt[]): { minX: number; minY: number; maxX: number; maxY: number } {
  if (!pts.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Signed elevation label: +3.00 / -0.20 / 0.00. */
export function elevLabel(elev: number): string {
  const s = Math.abs(elev).toFixed(2);
  if (elev > 1e-9) return `+${s}`;
  if (elev < -1e-9) return `-${s}`;
  return s;
}

/** Midpoint along a paper polyline (by length), used to place run tags. */
export function polylineMid(pts: Pt[]): Pt {
  if (!pts.length) return [0, 0];
  if (pts.length === 1) return pts[0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  let target = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (len >= target && len > 1e-9) {
      const t = target / len;
      return [
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
      ];
    }
    target -= len;
  }
  return pts[pts.length - 1];
}
