/**
 * Drawing-set primitives.
 *
 * Sheets are authored in *paper space*: sheet millimetres, origin at the
 * top-left corner of an A3 landscape sheet (420 × 297 mm), y pointing down –
 * exactly the coordinate system SVG uses. Renderers in `svg.ts` turn these
 * primitives into SVG or DXF; nothing here knows about the DOM.
 */

export type Pt = [number, number];

/** Semantic pen: lets renderers re-colour lines (SVG palette, DXF layers). */
export type Role = "cut" | "ink" | "line" | "dim" | "tag" | "muted" | "paper";

export const INK = "#16181d";
export const PAPER = "#ffffff";
export const POCHE = "#d8d3c8";
export const SLAB_TINT = "#f3f0e9";
export const ROOF_TINT = "#e9e4d9";

export const PALETTE: Record<Role, string> = {
  cut: INK,
  ink: INK,
  line: "#2d323b",
  dim: "#3f4650",
  tag: "#1d4ed8",
  muted: "#8b93a1",
  paper: PAPER,
};

interface StrokeOptions {
  role?: Role;
  /** Explicit stroke colour; `"none"` suppresses the stroke (filled shapes). */
  color?: string;
  /** Stroke width in sheet millimetres. */
  width?: number;
  dash?: string;
}

export type Prim =
  | ({ kind: "line"; a: Pt; b: Pt } & StrokeOptions)
  | ({ kind: "polyline"; pts: Pt[]; closed?: boolean; fill?: string } & StrokeOptions)
  | ({
      kind: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      radius?: number;
    } & StrokeOptions)
  | ({ kind: "circle"; c: Pt; r: number; fill?: string } & StrokeOptions)
  | ({ kind: "path"; d: string; fill?: string } & StrokeOptions)
  | {
      kind: "text";
      p: Pt;
      text: string;
      /** Cap height in sheet millimetres (default 2.5). */
      size?: number;
      role?: Role;
      color?: string;
      anchor?: "start" | "middle" | "end";
      bold?: boolean;
      /** Degrees, clockwise on paper (SVG convention), about `p`. */
      rotate?: number;
      /** Baseline shift in the text's own (possibly rotated) frame. */
      dy?: number;
    };

export function line(a: Pt, b: Pt, o: StrokeOptions = {}): Prim {
  return { kind: "line", a, b, ...o };
}

export function polyline(
  pts: Pt[],
  o: StrokeOptions & { closed?: boolean; fill?: string } = {},
): Prim {
  return { kind: "polyline", pts, ...o };
}

export function polygon(
  pts: Pt[],
  o: StrokeOptions & { fill?: string } = {},
): Prim {
  return { kind: "polyline", pts, closed: true, ...o };
}

export function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  o: StrokeOptions & { fill?: string; radius?: number } = {},
): Prim {
  return { kind: "rect", x, y, w, h, ...o };
}

export function circle(
  c: Pt,
  r: number,
  o: StrokeOptions & { fill?: string } = {},
): Prim {
  return { kind: "circle", c, r, ...o };
}

export function path(
  d: string,
  o: StrokeOptions & { fill?: string } = {},
): Prim {
  return { kind: "path", d, ...o };
}

export function text(
  p: Pt,
  t: string,
  o: {
    size?: number;
    role?: Role;
    color?: string;
    anchor?: "start" | "middle" | "end";
    bold?: boolean;
    rotate?: number;
    dy?: number;
  } = {},
): Prim {
  return { kind: "text", p, text: t, ...o };
}

// ------------------------------------------------------------------ sheets

export type SheetKind = "cover" | "plan" | "section" | "elevation" | "schedule" | "services";

export const SHEET_W = 420;
export const SHEET_H = 297;
/** Sheet-space region left free for drawing content (title block sits on the right). */
export const DRAW_AREA = { x: 10, y: 10, w: 330, h: 277 };

export interface Sheet {
  id: string;
  /** Drawing number printed in the title block, e.g. "A-101" or "G-001". */
  number: string;
  title: string;
  kind: SheetKind;
  scale: string;
  width: number;
  height: number;
  /** Content in paper space; the title block lives at x ≥ 340. */
  prims: Prim[];
  /** Footer note printed along the bottom-left of the drawing area. */
  note?: string;
  /** Level this sheet documents (plans and service plans), for UI defaulting. */
  levelId?: string;
}

export interface SheetSet {
  meta: SheetMeta;
  sheets: Sheet[];
}

/** The issue fields printed in every title block and on the cover. */
export interface SheetMeta {
  projectName: string;
  projectNumber: string;
  revision: string;
  issueDate: string;
  status: string;
  author: string;
  revisionNote: string;
}

export const META_KEYS: (keyof SheetMeta)[] = [
  "projectName",
  "projectNumber",
  "revision",
  "issueDate",
  "status",
  "author",
  "revisionNote",
];

function isoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function defaultSheetMeta(projectName: string, today = new Date()): SheetMeta {
  return {
    projectName: projectName?.trim() || "Untitled project",
    projectNumber: "",
    revision: "A",
    issueDate: isoDate(today),
    status: "Preliminary",
    author: "",
    revisionNote: "First issue from the live model",
  };
}

/** Keep only known string fields from an untrusted object (API / database). */
export function parseSheetMeta(raw: unknown): Partial<SheetMeta> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: Partial<SheetMeta> = {};
  for (const k of META_KEYS) {
    const v = src[k];
    if (typeof v === "string") out[k] = v.trim().slice(0, 240);
  }
  return out;
}

/** Merge stored metadata over the defaults; the project name wins when given. */
export function normalizeSheetMeta(
  raw: unknown,
  projectName: string,
  today = new Date(),
): SheetMeta {
  const base = defaultSheetMeta(projectName, today);
  const stored = parseSheetMeta(raw) ?? {};
  const merged: SheetMeta = { ...base, ...stored };
  if (projectName?.trim()) merged.projectName = projectName.trim();
  if (!merged.revision.trim()) merged.revision = base.revision;
  if (!merged.issueDate.trim()) merged.issueDate = base.issueDate;
  if (!merged.status.trim()) merged.status = base.status;
  if (!merged.revisionNote.trim()) merged.revisionNote = base.revisionNote;
  if (!merged.projectName.trim()) merged.projectName = base.projectName;
  return merged;
}
