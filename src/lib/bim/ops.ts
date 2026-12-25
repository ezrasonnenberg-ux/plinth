import { uid } from "./id";
import type { BimOp, RejectedOp } from "./opTypes";
export type { BimOp, RejectedOp } from "./opTypes";
import {
  OPENING_PRESETS,
  WALL_TYPES,
  computeMarks,
  isDevice,
  isOpening,
  isRoom,
  isWall,
  itemTypesOf,
  nextRoomName,
  type BimElement,
  type BimModel,
  type ColumnEl,
  type ComponentEl,
  type ItemCategory,
  type ItemType,
  type Level,
  type MemberEl,
  type OpeningEl,
  type RoofEl,
  type RoomEl,
  type SlabEl,
  type Vec2,
  type WallEl,
  type WallType,
} from "./types";
import { dist, openingIssue, polygonArea, removeElement, wallVector } from "./rules";

/**
 * Declarative model edits (used by the AI assistant).
 *
 * An LLM never writes raw model JSON or Three.js code: it emits a list of small
 * operations. Every operation is sanitised, validated and clamped here, then
 * applied deterministically to a copy of the model. The editor applies the
 * result through its normal history + autosave path, so an AI edit behaves
 * exactly like a manual one (one undo step, marks re-numbered, geometry
 * regenerated, schedules updated).
 */

/** Defaults mirror the editor's tool options so AI-built elements look familiar. */
export const OP_DEFAULTS = {
  wallHeight: 3,
  wallType: "brick-300",
  column: { width: 0.3, depth: 0.3, height: 3 },
  slabThickness: 0.2,
  roofRise: 2.4,
  roofOverhang: 0.45,
  roomHeight: 3,
  roomSlabPad: 0.15,
} as const;

export const MAX_OPS = 250;
const MAX_POINTS = 64;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const numOr = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown, max = 80): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;
const isVec = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every(isNum);
const normVec = (v: Vec2): Vec2 => [round3(v[0]), round3(v[1])];

type Opt<T> = T | undefined | string;

function numField(v: unknown, field: string, min: number, max: number): Opt<number> {
  if (v === undefined || v === null) return undefined;
  if (!isNum(v)) return `${field} must be a number`;
  return round3(clamp(v, min, max));
}

interface ReadStr {
  value?: string;
  error?: string;
}

/** String fields need a separate error channel because valid values are strings too. */
function readStr(v: unknown, field: string, max = 80): ReadStr {
  if (v === undefined || v === null) return {};
  if (!isStr(v, max)) return { error: `${field} must be a non-empty string (max ${max} characters)` };
  return { value: v.trim() };
}

function vecField(v: unknown, field: string): Opt<Vec2> {
  if (!isVec(v)) return `${field} must be [x, z] with two numbers`;
  return normVec(v);
}

function pointsField(v: unknown, field: string): Opt<Vec2[]> {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_POINTS || !v.every(isVec)) {
    return `${field} must be an array of 3–${MAX_POINTS} [x, z] points`;
  }
  return v.map(normVec);
}

const boolField = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

// Fields allowed in an update_element patch, with generic numeric ranges.
// The ranges are deliberately wide: each element handler re-clamps to its own
// limits (e.g. a roof rise is positive, a member rise may be negative and is
// capped at half its span).
const PATCH_NUMBER: Record<string, [number, number]> = {
  height: [0.01, 50],
  width: [0.01, 10],
  depth: [0.01, 5],
  offset: [-500, 500],
  sill: [0, 10],
  thickness: [0.05, 2],
  rise: [-50, 50],
  overhang: [0, 5],
  elevation: [-50, 200],
  slope: [-1, 1],
  rotation: [-7, 7],
};
const PATCH_VEC = new Set(["start", "end", "position"]);
const PATCH_POINTS = new Set(["points"]);
const PATCH_STRING = new Set(["level", "levelId", "typeId", "wallType", "name"]);

// Fields each element type accepts in an update_element patch.
const UPDATE_FIELDS: Record<BimElement["type"], string[]> = {
  wall: ["height", "start", "end", "typeId", "wallType", "level", "levelId"],
  column: ["position", "width", "depth", "height", "typeId", "level", "levelId"],
  member: ["start", "end", "width", "depth", "elevation", "rise", "typeId", "level", "levelId"],
  component: ["position", "rotation", "elevation", "width", "depth", "height", "typeId", "level", "levelId"],
  slab: ["points", "thickness", "level", "levelId"],
  roof: ["points", "rise", "overhang", "level", "levelId"],
  room: ["name", "points", "level", "levelId"],
  door: ["offset", "width", "height"],
  window: ["offset", "width", "height", "sill"],
  run: ["points", "elevation", "slope", "typeId", "level", "levelId"],
  device: ["position", "elevation", "offset", "typeId", "level", "levelId"],
};

export interface SanitizeResult {
  ops: BimOp[];
  rejected: RejectedOp[];
}

/** Defensive cleaning of untrusted LLM / API output. Drops unknown fields. */
export function sanitizeOps(raw: unknown): SanitizeResult {
  const ops: BimOp[] = [];
  const rejected: RejectedOp[] = [];
  if (!Array.isArray(raw)) {
    return { ops, rejected: [{ index: -1, op: "batch", reason: "operations must be an array" }] };
  }
  for (let i = 0; i < raw.length; i++) {
    if (ops.length >= MAX_OPS) {
      rejected.push({ index: i, op: "batch", reason: `Too many operations (limit ${MAX_OPS})` });
      break;
    }
    const item = raw[i];
    const res = sanitizeOp(item);
    if (typeof res === "string") {
      rejected.push({
        index: i,
        op: isRecord(item) && typeof item.op === "string" ? item.op : "unknown",
        reason: res,
      });
    } else {
      ops.push(res);
    }
  }
  return { ops, rejected };
}

function sanitizeOp(raw: unknown): BimOp | string {
  if (!isRecord(raw)) return "operation must be an object";
  const op = raw.op;
  if (typeof op !== "string") return "missing 'op'";
  const keyRead = readStr(raw.key, "key", 60);
  const key = keyRead.value;
  const levelRead = readStr(raw.level, "level", 80);
  if (levelRead.error) return levelRead.error;
  const levelRef = levelRead.value;

  switch (op) {
    case "add_level": {
      const nameRead = readStr(raw.name, "name", 80);
      if (nameRead.error) return nameRead.error;
      if (!nameRead.value) return "add_level needs a name";
      const elevation = numField(raw.elevation, "elevation", -500, 2000);
      if (typeof elevation === "string") return elevation;
      if (elevation === undefined) return "add_level needs an elevation";
      return { op, key, name: nameRead.value, elevation };
    }
    case "update_level": {
      if (!levelRef) return "update_level needs a level (name or id)";
      const nameRead = readStr(raw.name, "name", 80);
      if (nameRead.error) return nameRead.error;
      const elevation = numField(raw.elevation, "elevation", -500, 2000);
      if (typeof elevation === "string") return elevation;
      if (nameRead.value === undefined && elevation === undefined) {
        return "update_level needs a new name and/or elevation";
      }
      return { op, level: levelRef, name: nameRead.value, elevation };
    }
    case "delete_level": {
      if (!levelRef) return "delete_level needs a level (name or id)";
      return { op, level: levelRef };
    }
    case "add_wall": {
      const wallTypeRead = readStr(raw.wallType, "wallType", 80);
      if (wallTypeRead.error) return wallTypeRead.error;
      const start = vecField(raw.start, "start");
      if (typeof start === "string") return start;
      if (!start) return "add_wall needs a start point [x, z]";
      const end = vecField(raw.end, "end");
      if (typeof end === "string") return end;
      if (!end) return "add_wall needs an end point [x, z]";
      const height = numField(raw.height, "height", 0.3, 50);
      if (typeof height === "string") return height;
      return { op, key, level: levelRef, start, end, height, wallType: wallTypeRead.value };
    }
    case "add_column": {
      const position = vecField(raw.position, "position");
      if (typeof position === "string") return position;
      if (!position) return "add_column needs a position [x, z]";
      const width = numField(raw.width, "width", 0.05, 5);
      if (typeof width === "string") return width;
      const depth = numField(raw.depth, "depth", 0.05, 5);
      if (typeof depth === "string") return depth;
      const height = numField(raw.height, "height", 0.3, 50);
      if (typeof height === "string") return height;
      const itemRead = readStr(raw.item, "item", 60);
      if (itemRead.error) return itemRead.error;
      return { op, key, level: levelRef, position, width, depth, height, item: itemRead.value };
    }
    case "add_member": {
      const start = vecField(raw.start, "start");
      if (typeof start === "string") return start;
      if (!start) return "add_member needs a start point [x, z]";
      const end = vecField(raw.end, "end");
      if (typeof end === "string") return end;
      if (!end) return "add_member needs an end point [x, z]";
      const width = numField(raw.width, "width", 0.01, 5);
      if (typeof width === "string") return width;
      const depth = numField(raw.depth, "depth", 0.01, 5);
      if (typeof depth === "string") return depth;
      const elevation = numField(raw.elevation, "elevation", -50, 200);
      if (typeof elevation === "string") return elevation;
      // Rise sign matters (arch up / sag down) and its limit depends on the span,
      // so only the magnitude bound is checked here; applyAddMember checks the span.
      const rise = numField(raw.rise, "rise", -50, 50);
      if (typeof rise === "string") return rise;
      const itemRead = readStr(raw.item, "item", 60);
      if (itemRead.error) return itemRead.error;
      return { op, key, level: levelRef, start, end, item: itemRead.value, width, depth, elevation, rise };
    }
    case "add_component": {
      const position = vecField(raw.position, "position");
      if (typeof position === "string") return position;
      if (!position) return "add_component needs a position [x, z]";
      const width = numField(raw.width, "width", 0.01, 5);
      if (typeof width === "string") return width;
      const depth = numField(raw.depth, "depth", 0.01, 5);
      if (typeof depth === "string") return depth;
      const height = numField(raw.height, "height", 0.01, 20);
      if (typeof height === "string") return height;
      const elevation = numField(raw.elevation, "elevation", -50, 200);
      if (typeof elevation === "string") return elevation;
      const rotation = numField(raw.rotation, "rotation", -7, 7);
      if (typeof rotation === "string") return rotation;
      const itemRead = readStr(raw.item, "item", 60);
      if (itemRead.error) return itemRead.error;
      return { op, key, level: levelRef, position, item: itemRead.value, rotation, elevation, width, depth, height };
    }
    case "add_slab": {
      const points = pointsField(raw.points, "points");
      if (typeof points === "string") return points;
      if (!points) return "add_slab needs 3 or more corner points";
      const thickness = numField(raw.thickness, "thickness", 0.05, 2);
      if (typeof thickness === "string") return thickness;
      return { op, key, level: levelRef, points, thickness };
    }
    case "add_roof": {
      const points = pointsField(raw.points, "points");
      if (typeof points === "string") return points;
      if (!points) return "add_roof needs 3 or more corner points";
      const rise = numField(raw.rise, "rise", 0.3, 20);
      if (typeof rise === "string") return rise;
      const overhang = numField(raw.overhang, "overhang", 0, 5);
      if (typeof overhang === "string") return overhang;
      return { op, key, level: levelRef, points, rise, overhang };
    }
    case "add_opening": {
      if (!isStr(raw.host, 120)) return "add_opening needs a host wall (mark, id or key)";
      const kind = raw.kind === "door" || raw.kind === "window" ? raw.kind : null;
      if (!kind) return "add_opening kind must be 'door' or 'window'";
      const presetRead = readStr(raw.preset, "preset", 40);
      if (presetRead.error) return presetRead.error;
      const preset = presetRead.value;
      if (preset && !OPENING_PRESETS[kind].some((p) => p.id === preset)) {
        return `Unknown ${kind} preset "${preset}"`;
      }
      const offset = numField(raw.offset, "offset", -500, 500);
      if (typeof offset === "string") return offset;
      const width = numField(raw.width, "width", 0.1, 10);
      if (typeof width === "string") return width;
      const height = numField(raw.height, "height", 0.2, 10);
      if (typeof height === "string") return height;
      const sill = numField(raw.sill, "sill", 0, 10);
      if (typeof sill === "string") return sill;
      return { op, key, host: raw.host.trim(), kind, preset, offset, width, height, sill };
    }
    case "add_room": {
      const x0 = numField(raw.x0, "x0", -1000, 1000);
      if (typeof x0 === "string") return x0;
      const z0 = numField(raw.z0, "z0", -1000, 1000);
      if (typeof z0 === "string") return z0;
      const x1 = numField(raw.x1, "x1", -1000, 1000);
      if (typeof x1 === "string") return x1;
      const z1 = numField(raw.z1, "z1", -1000, 1000);
      if (typeof z1 === "string") return z1;
      if (x0 === undefined || z0 === undefined || x1 === undefined || z1 === undefined) {
        return "add_room needs x0, z0, x1 and z1";
      }
      const height = numField(raw.height, "height", 0.3, 50);
      if (typeof height === "string") return height;
      const wallTypeRead = readStr(raw.wallType, "wallType", 80);
      if (wallTypeRead.error) return wallTypeRead.error;
      const nameRead = readStr(raw.name, "name", 80);
      if (nameRead.error) return nameRead.error;
      const pad = numField(raw.pad, "pad", 0, 5);
      if (typeof pad === "string") return pad;
      return {
        op,
        key,
        level: levelRef,
        x0,
        z0,
        x1,
        z1,
        name: nameRead.value,
        height,
        wallType: wallTypeRead.value,
        slab: boolField(raw.slab),
        roof: boolField(raw.roof),
        pad,
      };
    }
    case "update_element": {
      if (!isStr(raw.target, 120)) return "update_element needs a target (mark, id or key)";
      if (!isRecord(raw.patch)) return "update_element needs a patch object";
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw.patch)) {
        if (k in PATCH_NUMBER) {
          const n = numField(v, k, PATCH_NUMBER[k][0], PATCH_NUMBER[k][1]);
          if (typeof n === "string") return n;
          if (n !== undefined) patch[k] = n;
        } else if (PATCH_VEC.has(k)) {
          const vec = vecField(v, k);
          if (typeof vec === "string") return vec;
          if (vec) patch[k] = vec;
        } else if (PATCH_POINTS.has(k)) {
          const pts = pointsField(v, k);
          if (typeof pts === "string") return pts;
          if (pts) patch[k] = pts;
        } else if (PATCH_STRING.has(k)) {
          const read = readStr(v, k, 120);
          if (read.error) return read.error;
          if (read.value !== undefined) patch[k] = read.value;
        } else {
          // kept so applyOps can report the field as unsupported for that element type
          patch[k] = v;
        }
      }
      if (Object.keys(patch).length === 0) return "update_element patch is empty";
      return { op, target: raw.target.trim(), patch };
    }
    case "delete_elements": {
      if (!Array.isArray(raw.targets) || raw.targets.length === 0 || raw.targets.length > 200) {
        return "delete_elements needs 1–200 targets";
      }
      const targets = raw.targets.filter((t): t is string => isStr(t, 120)).map((t) => t.trim());
      if (targets.length === 0) return "delete_elements needs at least one valid target";
      return { op, targets };
    }
    default:
      return `Unknown operation "${op}"`;
  }
}

export interface AppliedOp {
  index: number;
  op: string;
  kind: "add" | "update" | "delete";
  summary: string;
  elementIds?: string[];
  levelId?: string;
}

export interface SkippedOp {
  index: number;
  op: string;
  reason: string;
}

export interface ApplyOpsResult {
  model: BimModel;
  applied: AppliedOp[];
  skipped: SkippedOp[];
  focusLevelId: string | null;
  selectId: string | null;
}

export interface ApplyOpsOptions {
  activeLevelId?: string;
}

const fmt = (n: number) => String(Number(n.toFixed(2)));
const recordOf = (x: unknown) => x as Record<string, unknown>;

function changedFields(before: unknown, after: unknown): string[] {
  const a = recordOf(before);
  const b = recordOf(after);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: string[] = [];
  for (const k of keys) {
    if (k === "id" || k === "type") continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(k);
  }
  return out;
}

/** Drop consecutive duplicate corners (and duplicates of the first/last). */
function cleanPoints(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const q = normVec(p);
    if (!out.length || dist(out[out.length - 1], q) > 0.001) out.push(q);
  }
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= 0.001) out.pop();
  return out;
}

/**
 * Resolve a wall type from an id, exact name or keyword.
 * Returns null for an unknown reference so the caller can report it.
 */
function resolveWallType(ref?: string): WallType | null {
  if (typeof ref !== "string" || !ref.trim()) {
    return WALL_TYPES.find((t) => t.id === OP_DEFAULTS.wallType) ?? WALL_TYPES[0];
  }
  const r = ref.trim().toLowerCase();
  const exact = WALL_TYPES.find((t) => t.id.toLowerCase() === r || t.name.toLowerCase() === r);
  if (exact) return exact;
  if (/(brick|exterior)/.test(r)) return WALL_TYPES[0];
  if (/(concrete|structural)/.test(r)) return WALL_TYPES[1];
  if (/(block|masonry)/.test(r)) return WALL_TYPES[2];
  if (/(partition|interior|plaster|gypsum|drywall|stud)/.test(r)) return WALL_TYPES[3];
  return WALL_TYPES.find((t) => t.name.toLowerCase().includes(r)) ?? null;
}

/**
 * Resolve a construction item from an id, exact name or keyword, within a
 * category. With no reference the category's first item is used, which is what
 * makes `add_column` / `add_member` / `add_component` work without an `item`.
 * Returns null for an unknown reference so the caller can report it.
 */
function resolveItem(ref: string | undefined, category: ItemCategory): ItemType | null {
  const list = itemTypesOf(category);
  const fallback = list[0] ?? null;
  if (typeof ref !== "string" || !ref.trim()) return fallback;
  const r = ref.trim().toLowerCase();
  const exact = list.find((t) => t.id.toLowerCase() === r || t.name.toLowerCase() === r);
  if (exact) return exact;
  const keyword = list.filter((t) => t.id.toLowerCase().includes(r) || t.name.toLowerCase().includes(r));
  if (keyword.length) return keyword[0];
  // Material / trade keywords: "steel beam", "timber joist", "concrete pillar" …
  if (category === "beam") {
    if (/(steel|i-?beam|i section|ub|universal)/.test(r)) return list.find((t) => t.material === "steel") ?? null;
    if (/(timber|wood|joist|sawn|rafter|lintel)/.test(r)) return list.find((t) => t.material === "timber") ?? null;
    if (/(concrete|rc|reinforced)/.test(r)) return list.find((t) => t.material === "concrete") ?? null;
  }
  if (category === "pillar") {
    if (/(round|circular|cylinder|pile|\bø|diameter)/.test(r)) return list.find((t) => t.shape === "round") ?? null;
    if (/(steel|post|h-?column|i-?beam)/.test(r)) return list.find((t) => t.material === "steel") ?? null;
    if (/(timber|wood|post)/.test(r)) return list.find((t) => t.material === "timber") ?? null;
    if (/concrete/.test(r)) return list.find((t) => t.material === "concrete") ?? null;
  }
  if (category === "joint") {
    if (/(plate|base)/.test(r)) return list.find((t) => t.id === "joint-base-plate") ?? null;
    if (/(bracket|timber|wood)/.test(r)) return list.find((t) => t.material === "timber") ?? null;
    if (/(cleat|steel|connection|connector)/.test(r)) return list.find((t) => t.id === "joint-steel-cleat") ?? null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Apply side: a typed context shared by the per-operation handlers below.
// ---------------------------------------------------------------------------

/**
 * Mutable working state for one `applyOps` call.
 *
 * Handlers read and replace `model`, record summaries, resolve references and
 * report skips through this object, so no handler needs to know about the loop
 * or the input/output plumbing.
 */
interface OpContext {
  model: BimModel;
  readonly applied: AppliedOp[];
  readonly skipped: SkippedOp[];
  readonly elementRefs: Map<string, string>;
  readonly levelRefs: Map<string, string>;
  readonly opts: ApplyOpsOptions;
  changed: boolean;
  focusLevelId: string | null;
  selectId: string | null;
  /** Index of the operation currently being applied (used by `skip`). */
  index: number;
  /** Name of the operation currently being applied (used by `skip`). */
  opName: string;
  marks(): Map<string, string>;
  markOf(id: string): string;
  record(entry: AppliedOp): void;
  skip(reason: string): void;
  resolveLevel(ref?: string): Level | null;
  resolveElement(ref: string): BimElement | null;
}

/** Build the mutable context for one `applyOps` run. */
function createOpContext(input: BimModel, opts: ApplyOpsOptions): OpContext {
  const context: OpContext = {
    // Shallow copy so a rejected edit never mutates the caller's model.
    model: {
      levels: input.levels.map((level) => ({ ...level })),
      elements: input.elements.map((element) => ({ ...element })),
    },
    applied: [],
    skipped: [],
    elementRefs: new Map(),
    levelRefs: new Map(),
    opts,
    changed: false,
    focusLevelId: null,
    selectId: null,
    index: 0,
    opName: "",
    marks: () => computeMarks(context.model),
    markOf: (id) => context.marks().get(id) ?? id,
    record: (entry) => {
      context.applied.push(entry);
      if (!context.focusLevelId && entry.levelId) context.focusLevelId = entry.levelId;
      if (!context.selectId && entry.kind === "add" && entry.elementIds?.length) {
        context.selectId = entry.elementIds[0];
      }
    },
    skip: (reason) => {
      context.skipped.push({ index: context.index, op: context.opName, reason });
    },
    resolveLevel: (ref) => {
      if (typeof ref !== "string" || !ref.trim()) {
        const active = context.opts.activeLevelId
          ? context.model.levels.find((level) => level.id === context.opts.activeLevelId)
          : undefined;
        return active ?? [...context.model.levels].sort((a, b) => a.elevation - b.elevation)[0] ?? null;
      }
      const key = ref.trim();
      const keyed = context.levelRefs.get(key);
      if (keyed) {
        const level = context.model.levels.find((candidate) => candidate.id === keyed);
        if (level) return level;
      }
      const byId = context.model.levels.find((level) => level.id === key);
      if (byId) return byId;
      const lower = key.toLowerCase();
      const normalize = (name: string) => name.trim().toLowerCase().replace(/^level\s*/, "");
      return (
        context.model.levels.find((level) => level.name.trim().toLowerCase() === lower) ??
        context.model.levels.find((level) => normalize(level.name) === normalize(key)) ??
        null
      );
    },
    resolveElement: (ref) => {
      if (typeof ref !== "string") return null;
      const key = ref.trim();
      const keyed = context.elementRefs.get(key);
      if (keyed) {
        const hit = context.model.elements.find((element) => element.id === keyed);
        if (hit) return hit;
      }
      const byId = context.model.elements.find((element) => element.id === key);
      if (byId) return byId;
      const upper = key.toUpperCase();
      for (const [id, mark] of context.marks()) {
        if (mark.toUpperCase() === upper) {
          return context.model.elements.find((element) => element.id === id) ?? null;
        }
      }
      return null;
    },
  };
  return context;
}


// ---------------------------------------------------------------------------
// Level handlers
// ---------------------------------------------------------------------------

type AddLevelOp = Extract<BimOp, { op: "add_level" }>;
type UpdateLevelOp = Extract<BimOp, { op: "update_level" }>;
type DeleteLevelOp = Extract<BimOp, { op: "delete_level" }>;
type AddWallOp = Extract<BimOp, { op: "add_wall" }>;
type AddColumnOp = Extract<BimOp, { op: "add_column" }>;
type AddMemberOp = Extract<BimOp, { op: "add_member" }>;
type AddComponentOp = Extract<BimOp, { op: "add_component" }>;
type AddSlabOp = Extract<BimOp, { op: "add_slab" }>;
type AddRoofOp = Extract<BimOp, { op: "add_roof" }>;
type AddOpeningOp = Extract<BimOp, { op: "add_opening" }>;
type AddRoomOp = Extract<BimOp, { op: "add_room" }>;
type UpdateElementOp = Extract<BimOp, { op: "update_element" }>;
type DeleteElementsOp = Extract<BimOp, { op: "delete_elements" }>;

/** `add_level`: append a new named level. */
function applyAddLevel(op: AddLevelOp, ctx: OpContext) {
  if (typeof op.name !== "string" || !op.name.trim()) {
    ctx.skip("Level name is required");
    return;
  }
  if (!isNum(op.elevation)) {
    ctx.skip("Level elevation must be a number");
    return;
  }
  const name = op.name.trim().slice(0, 80);
  if (ctx.model.levels.some((level) => level.name.trim().toLowerCase() === name.toLowerCase())) {
    ctx.skip(`A level named "${name}" already exists`);
    return;
  }
  const id = uid("lvl-");
  const level: Level = { id, name, elevation: round3(op.elevation) };
  ctx.model = { ...ctx.model, levels: [...ctx.model.levels, level] };
  if (op.key) ctx.levelRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add level "${name}" at ${fmt(level.elevation)} m`,
    levelId: id,
  });
  ctx.changed = true;
}

/** `update_level`: rename and/or re-elevate an existing level. */
function applyUpdateLevel(op: UpdateLevelOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level}"`);
    return;
  }
  const next: Level = { ...level };
  if (op.name !== undefined) {
    if (typeof op.name !== "string" || !op.name.trim()) {
      ctx.skip("Level name must be a non-empty string");
      return;
    }
    const name = op.name.trim().slice(0, 80);
    const duplicate = ctx.model.levels.some(
      (candidate) => candidate.id !== level.id && candidate.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      ctx.skip(`Another level is already named "${name}"`);
      return;
    }
    next.name = name;
  }
  if (op.elevation !== undefined) {
    if (!isNum(op.elevation)) {
      ctx.skip("Level elevation must be a number");
      return;
    }
    next.elevation = round3(op.elevation);
  }
  const diff = changedFields(level, next);
  if (diff.length === 0) {
    ctx.skip("Level update does not change anything");
    return;
  }
  ctx.model = {
    ...ctx.model,
    levels: ctx.model.levels.map((candidate) => (candidate.id === next.id ? next : candidate)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update level "${next.name}" (${diff.join(", ")})`,
    levelId: next.id,
  });
  ctx.changed = true;
}

/** `delete_level`: remove a level together with every element that lives on it. */
function applyDeleteLevel(op: DeleteLevelOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level}"`);
    return;
  }
  if (ctx.model.levels.length <= 1) {
    ctx.skip("Cannot delete the only level");
    return;
  }
  const count = ctx.model.elements.filter((element) => element.levelId === level.id).length;
  ctx.model = {
    levels: ctx.model.levels.filter((candidate) => candidate.id !== level.id),
    elements: ctx.model.elements.filter((element) => element.levelId !== level.id),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "delete",
    summary: `Delete level "${level.name}"${count ? ` and its ${count} element(s)` : ""}`,
    levelId: level.id,
  });
  ctx.changed = true;
}


// ---------------------------------------------------------------------------
// Add-element handlers
// ---------------------------------------------------------------------------

/** `add_wall`: place a straight wall on a level. */
function applyAddWall(op: AddWallOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  const wallType = resolveWallType(op.wallType);
  if (!wallType) {
    ctx.skip(`Unknown wall type "${op.wallType}"`);
    return;
  }
  if (!isVec(op.start) || !isVec(op.end)) {
    ctx.skip("Wall start and end must be [x, z] number pairs");
    return;
  }
  const start = normVec(op.start);
  const end = normVec(op.end);
  if (dist(start, end) < 0.1) {
    ctx.skip("Wall is too short (minimum 0.1 m)");
    return;
  }
  const id = uid("w-");
  const height = round3(clamp(numOr(op.height, OP_DEFAULTS.wallHeight), 0.3, 50));
  const wall: WallEl = { id, type: "wall", levelId: level.id, typeId: wallType.id, start, end, height };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, wall] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add wall ${ctx.markOf(id)} (${wallType.name}, ${fmt(height)} m high) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}

/**
 * `add_column`: place a pillar on a level. The catalogue item picks the section
 * shape and material; width / depth / height fall back to the item's own sizes.
 */
function applyAddColumn(op: AddColumnOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  if (!isVec(op.position)) {
    ctx.skip("Column position must be [x, z] with two numbers");
    return;
  }
  const item = resolveItem(op.item, "pillar");
  if (!item) {
    ctx.skip(`Unknown pillar item "${op.item}"`);
    return;
  }
  const id = uid("c-");
  const column: ColumnEl = {
    id,
    type: "column",
    levelId: level.id,
    typeId: item.id,
    position: normVec(op.position),
    width: round3(clamp(numOr(op.width, item.width), 0.05, 5)),
    depth: round3(clamp(numOr(op.depth, item.depth), 0.05, 5)),
    height: round3(clamp(numOr(op.height, item.defaultHeight || OP_DEFAULTS.column.height), 0.3, 50)),
  };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, column] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add ${item.name} ${ctx.markOf(id)} (${fmt(column.width)} × ${fmt(column.depth)} × ${fmt(column.height)} m) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}

/**
 * `add_member`: place a beam / arch between two plan points. The rise limit
 * depends on the span, so it is checked here rather than in the sanitiser.
 */
function applyAddMember(op: AddMemberOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  const item = resolveItem(op.item, "beam");
  if (!item) {
    ctx.skip(`Unknown beam item "${op.item}"`);
    return;
  }
  if (!isVec(op.start) || !isVec(op.end)) {
    ctx.skip("Member start and end must be [x, z] number pairs");
    return;
  }
  const start = normVec(op.start);
  const end = normVec(op.end);
  const span = dist(start, end);
  if (span < 0.1) {
    ctx.skip("Member is too short (minimum 0.1 m)");
    return;
  }
  const rise = round3(numOr(op.rise, 0));
  if (Math.abs(rise) > span / 2 + 1e-9) {
    ctx.skip(
      `Member rise ${fmt(Math.abs(rise))} m exceeds half the span (${fmt(span / 2)} m) — the arc would close past a semicircle`,
    );
    return;
  }
  const id = uid("bm-");
  const member: MemberEl = {
    id,
    type: "member",
    levelId: level.id,
    typeId: item.id,
    start,
    end,
    width: round3(clamp(numOr(op.width, item.width), 0.01, 5)),
    depth: round3(clamp(numOr(op.depth, item.depth), 0.01, 5)),
    elevation: round3(clamp(numOr(op.elevation, item.defaultElevation), -50, 200)),
  };
  if (Math.abs(rise) >= 0.005) member.rise = rise;
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, member] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add ${item.name} ${ctx.markOf(id)} (${fmt(span)} m span${member.rise ? `, rise ${fmt(member.rise)} m` : ""}, soffit ${fmt(member.elevation)} m) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}

/** `add_component`: place a point item (plate, cleat, bracket) on a level. */
function applyAddComponent(op: AddComponentOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  if (!isVec(op.position)) {
    ctx.skip("Component position must be [x, z] with two numbers");
    return;
  }
  const item = resolveItem(op.item, "joint");
  if (!item) {
    ctx.skip(`Unknown joint item "${op.item}"`);
    return;
  }
  const id = uid("j-");
  const component: ComponentEl = {
    id,
    type: "component",
    levelId: level.id,
    typeId: item.id,
    position: normVec(op.position),
    rotation: round3(numOr(op.rotation, 0)),
    elevation: round3(clamp(numOr(op.elevation, item.defaultElevation), -50, 200)),
    width: round3(clamp(numOr(op.width, item.width), 0.01, 5)),
    depth: round3(clamp(numOr(op.depth, item.depth), 0.01, 5)),
    height: round3(clamp(numOr(op.height, item.defaultHeight || 0.15), 0.01, 20)),
  };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, component] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add ${item.name} ${ctx.markOf(id)} (${fmt(component.width)} × ${fmt(component.depth)} × ${fmt(component.height)} m at ${fmt(component.elevation)} m) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}

/** `add_slab`: place a horizontal slab from its footprint. */
function applyAddSlab(op: AddSlabOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  if (!Array.isArray(op.points) || !op.points.every(isVec)) {
    ctx.skip("Slab points must be [x, z] number pairs");
    return;
  }
  const points = cleanPoints(op.points);
  if (points.length < 3 || polygonArea(points) < 0.01) {
    ctx.skip("Slab needs a non-degenerate footprint (3+ distinct corner points)");
    return;
  }
  const id = uid("s-");
  const slab: SlabEl = {
    id,
    type: "slab",
    levelId: level.id,
    points,
    thickness: round3(clamp(numOr(op.thickness, OP_DEFAULTS.slabThickness), 0.05, 2)),
  };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, slab] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add slab ${ctx.markOf(id)} (${fmt(polygonArea(points))} m², ${fmt(slab.thickness)} m thick) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}

/** `add_roof`: place a hipped roof from its footprint. */
function applyAddRoof(op: AddRoofOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  if (!Array.isArray(op.points) || !op.points.every(isVec)) {
    ctx.skip("Roof points must be [x, z] number pairs");
    return;
  }
  const points = cleanPoints(op.points);
  if (points.length < 3 || polygonArea(points) < 0.01) {
    ctx.skip("Roof needs a non-degenerate footprint (3+ distinct corner points)");
    return;
  }
  const id = uid("r-");
  const roof: RoofEl = {
    id,
    type: "roof",
    levelId: level.id,
    points,
    rise: round3(clamp(numOr(op.rise, OP_DEFAULTS.roofRise), 0.3, 20)),
    overhang: round3(clamp(numOr(op.overhang, OP_DEFAULTS.roofOverhang), 0, 5)),
  };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, roof] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add roof ${ctx.markOf(id)} (${fmt(polygonArea(points))} m² footprint, rise ${fmt(roof.rise)} m) on ${level.name}`,
    elementIds: [id],
    levelId: level.id,
  });
  ctx.changed = true;
}


/** `add_opening`: host a door or window on an existing wall. */
function applyAddOpening(op: AddOpeningOp, ctx: OpContext) {
  if (op.kind !== "door" && op.kind !== "window") {
    ctx.skip("Opening kind must be 'door' or 'window'");
    return;
  }
  if (typeof op.host !== "string" || !op.host.trim()) {
    ctx.skip("Opening needs a host wall");
    return;
  }
  const host = ctx.resolveElement(op.host);
  if (!host) {
    ctx.skip(`Unknown host wall "${op.host}"`);
    return;
  }
  if (!isWall(host)) {
    ctx.skip(`"${op.host}" is not a wall — doors and windows can only be hosted on walls`);
    return;
  }
  const preset = op.preset
    ? OPENING_PRESETS[op.kind].find((candidate) => candidate.id === op.preset)
    : undefined;
  if (op.preset && !preset) {
    ctx.skip(`Unknown ${op.kind} preset "${op.preset}"`);
    return;
  }
  const fallback = op.kind === "door" ? OPENING_PRESETS.door[0] : OPENING_PRESETS.window[0];
  const width = round3(clamp(numOr(op.width, preset?.width ?? fallback.width), 0.1, 10));
  const height = round3(clamp(numOr(op.height, preset?.height ?? fallback.height), 0.2, 10));
  const sill =
    op.kind === "door"
      ? 0
      : round3(clamp(numOr(op.sill, preset?.sill ?? fallback.sill), 0.05, 10));
  const { len } = wallVector(host);
  // Default to the middle of the wall when no offset is given.
  const offset = isNum(op.offset) ? round3(op.offset) : round3(len / 2);
  const id = uid("o-");
  const candidate: OpeningEl = {
    id,
    type: op.kind,
    levelId: host.levelId,
    hostId: host.id,
    offset,
    width,
    height,
    sill,
  };
  const siblings = ctx.model.elements.filter(isOpening);
  const issue = openingIssue(host, siblings, candidate);
  if (issue) {
    ctx.skip(
      `${issue} (wall is ${fmt(len)} m long; opening is ${fmt(width)} m wide at offset ${fmt(offset)} m)`,
    );
    return;
  }
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, candidate] };
  if (op.key) ctx.elementRefs.set(op.key, id);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add ${op.kind} ${ctx.markOf(id)} (${fmt(width)} × ${fmt(height)} m) to wall ${ctx.markOf(host.id)}`,
    elementIds: [id],
    levelId: host.levelId,
  });
  ctx.changed = true;
}


/** `add_room`: four walls around an axis-aligned rectangle, plus optional slab/roof. */
function applyAddRoom(op: AddRoomOp, ctx: OpContext) {
  const level = ctx.resolveLevel(op.level);
  if (!level) {
    ctx.skip(`Unknown level "${op.level ?? "active"}"`);
    return;
  }
  const wallType = resolveWallType(op.wallType);
  if (!wallType) {
    ctx.skip(`Unknown wall type "${op.wallType}"`);
    return;
  }
  if (![op.x0, op.z0, op.x1, op.z1].every(isNum)) {
    ctx.skip("Room coordinates x0, z0, x1, z1 must be numbers");
    return;
  }
  // Normalise the corner order so x0/z0 is always the minimum corner.
  const x0 = Math.min(op.x0, op.x1);
  const x1 = Math.max(op.x0, op.x1);
  const z0 = Math.min(op.z0, op.z1);
  const z1 = Math.max(op.z0, op.z1);
  const roomWidth = round3(x1 - x0);
  const roomDepth = round3(z1 - z0);
  if (roomWidth < 0.5 || roomDepth < 0.5) {
    ctx.skip("Room must be at least 0.5 × 0.5 m");
    return;
  }
  const height = round3(clamp(numOr(op.height, OP_DEFAULTS.roomHeight), 0.3, 50));
  const corners: { suffix: string; start: Vec2; end: Vec2 }[] = [
    { suffix: "s", start: [x0, z0], end: [x1, z0] },
    { suffix: "e", start: [x1, z0], end: [x1, z1] },
    { suffix: "n", start: [x1, z1], end: [x0, z1] },
    { suffix: "w", start: [x0, z1], end: [x0, z0] },
  ];
  const wallIds: string[] = [];
  for (const corner of corners) {
    const id = uid("w-");
    const wall: WallEl = {
      id,
      type: "wall",
      levelId: level.id,
      typeId: wallType.id,
      start: corner.start,
      end: corner.end,
      height,
    };
    ctx.model = { ...ctx.model, elements: [...ctx.model.elements, wall] };
    if (op.key) ctx.elementRefs.set(`${op.key}:${corner.suffix}`, id);
    wallIds.push(id);
  }
  let slabId: string | null = null;
  if (op.slab !== false) {
    const pad = numOr(op.pad, OP_DEFAULTS.roomSlabPad);
    slabId = uid("s-");
    const slab: SlabEl = {
      id: slabId,
      type: "slab",
      levelId: level.id,
      points: [
        [x0 - pad, z0 - pad],
        [x1 + pad, z0 - pad],
        [x1 + pad, z1 + pad],
        [x0 + pad, z1 + pad],
      ],
      thickness: OP_DEFAULTS.slabThickness,
    };
    ctx.model = { ...ctx.model, elements: [...ctx.model.elements, slab] };
    if (op.key) ctx.elementRefs.set(`${op.key}:slab`, slabId);
  }
  let roofId: string | null = null;
  if (op.roof) {
    const pad = numOr(op.pad, OP_DEFAULTS.roomSlabPad);
    roofId = uid("r-");
    const roof: RoofEl = {
      id: roofId,
      type: "roof",
      levelId: level.id,
      points: [
        [x0 - pad, z0 - pad],
        [x1 + pad, z0 - pad],
        [x1 + pad, z1 + pad],
        [x0 + pad, z1 + pad],
      ],
      rise: OP_DEFAULTS.roofRise,
      overhang: OP_DEFAULTS.roofOverhang,
    };
    ctx.model = { ...ctx.model, elements: [...ctx.model.elements, roof] };
    if (op.key) ctx.elementRefs.set(`${op.key}:roof`, roofId);
  }
  if (op.key) ctx.elementRefs.set(op.key, wallIds[0]);
  // The named region itself: it carries the room name that labels, plans and
  // schedules print, and stays addressable as "<key>:room".
  const roomId = uid("rm-");
  const room: RoomEl = {
    id: roomId,
    type: "room",
    levelId: level.id,
    name: op.name ?? nextRoomName(ctx.model),
    points: [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ],
  };
  ctx.model = { ...ctx.model, elements: [...ctx.model.elements, room] };
  if (op.key) ctx.elementRefs.set(`${op.key}:room`, roomId);
  const extras = [op.slab !== false ? "slab" : "", op.roof ? "roof" : ""].filter(Boolean);
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "add",
    summary: `Add room “${room.name}” ${fmt(roomWidth)} × ${fmt(roomDepth)} m on ${level.name} (4 ${wallType.name.toLowerCase()} walls${extras.length ? `, ${extras.join(", ")}` : ""})`,
    elementIds: [...wallIds, ...(slabId ? [slabId] : []), ...(roofId ? [roofId] : []), roomId],
    levelId: level.id,
  });
  ctx.changed = true;
}


// ---------------------------------------------------------------------------
// update_element type handlers
// ---------------------------------------------------------------------------

/** Patch a wall; a level change cascades to openings and devices hosted on it. */
function updateWall(wall: WallEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: WallEl = { ...wall };
  if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.3, 50));
  if (isVec(patch.start)) next.start = normVec(patch.start);
  if (isVec(patch.end)) next.end = normVec(patch.end);
  const typeRef =
    typeof patch.wallType === "string"
      ? patch.wallType
      : typeof patch.typeId === "string"
        ? patch.typeId
        : undefined;
  if (typeRef !== undefined) {
    const wallType = resolveWallType(typeRef);
    if (!wallType) {
      ctx.skip(`Unknown wall type "${typeRef}"`);
      return;
    }
    next.typeId = wallType.id;
  }
  if (targetLevel) next.levelId = targetLevel.id;
  if (dist(next.start, next.end) < 0.1) {
    ctx.skip("Wall would become too short (minimum 0.1 m)");
    return;
  }
  const diff = changedFields(wall, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the wall");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => {
      if (element.id === wall.id) return next;
      if (targetLevel && (isOpening(element) || isDevice(element)) && element.hostId === wall.id) {
        return { ...element, levelId: targetLevel.id };
      }
      return element;
    }),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(wall.id)} (wall: ${diff.join(", ")})`,
    elementIds: [wall.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/** Patch a column's position, section, pillar type or height. */
function updateColumn(column: ColumnEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: ColumnEl = { ...column };
  if (isVec(patch.position)) next.position = normVec(patch.position);
  if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.05, 5));
  if (isNum(patch.depth)) next.depth = round3(clamp(patch.depth, 0.05, 5));
  if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.3, 50));
  if (typeof patch.typeId === "string") {
    const item = resolveItem(patch.typeId, "pillar");
    if (!item) {
      ctx.skip(`Unknown pillar item "${patch.typeId}"`);
      return;
    }
    next.typeId = item.id;
  }
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(column, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the column");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === column.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(column.id)} (column: ${diff.join(", ")})`,
    elementIds: [column.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/**
 * Patch a member's ends, section, soffit, rise or type. The rise is re-checked
 * against the span on every patch: an existing arch must also fit the new span
 * when only the ends move.
 */
function updateMember(member: MemberEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: MemberEl = { ...member };
  if (isVec(patch.start)) next.start = normVec(patch.start);
  if (isVec(patch.end)) next.end = normVec(patch.end);
  if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.01, 5));
  if (isNum(patch.depth)) next.depth = round3(clamp(patch.depth, 0.01, 5));
  if (isNum(patch.elevation)) next.elevation = round3(clamp(patch.elevation, -50, 200));
  if (typeof patch.typeId === "string") {
    const item = resolveItem(patch.typeId, "beam");
    if (!item) {
      ctx.skip(`Unknown beam item "${patch.typeId}"`);
      return;
    }
    next.typeId = item.id;
  }
  const span = dist(next.start, next.end);
  if (span < 0.1) {
    ctx.skip("Member would become too short (minimum 0.1 m)");
    return;
  }
  if (isNum(patch.rise)) {
    const rise = round3(patch.rise);
    if (Math.abs(rise) > span / 2 + 1e-9) {
      ctx.skip(
        `Rise ${fmt(Math.abs(rise))} m exceeds half the span (${fmt(span / 2)} m) — the arc would close past a semicircle`,
      );
      return;
    }
    if (Math.abs(rise) < 0.005) delete next.rise;
    else next.rise = rise;
  } else if (next.rise !== undefined && Math.abs(next.rise) > span / 2 + 1e-9) {
    ctx.skip(
      `Existing rise ${fmt(Math.abs(next.rise))} m no longer fits the new span (max ${fmt(span / 2)} m) — lower the rise first`,
    );
    return;
  }
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(member, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the member");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === member.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(member.id)} (member: ${diff.join(", ")})`,
    elementIds: [member.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/** Patch a point item's position, rotation, size, base height or type. */
function updateComponent(
  component: ComponentEl,
  patch: Record<string, unknown>,
  targetLevel: Level | null,
  ctx: OpContext,
) {
  const next: ComponentEl = { ...component };
  if (isVec(patch.position)) next.position = normVec(patch.position);
  if (isNum(patch.rotation)) next.rotation = round3(patch.rotation);
  if (isNum(patch.elevation)) next.elevation = round3(clamp(patch.elevation, -50, 200));
  if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.01, 5));
  if (isNum(patch.depth)) next.depth = round3(clamp(patch.depth, 0.01, 5));
  if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.01, 20));
  if (typeof patch.typeId === "string") {
    const item = resolveItem(patch.typeId, "joint");
    if (!item) {
      ctx.skip(`Unknown joint item "${patch.typeId}"`);
      return;
    }
    next.typeId = item.id;
  }
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(component, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the component");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === component.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(component.id)} (component: ${diff.join(", ")})`,
    elementIds: [component.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}


/** Patch a slab's footprint or thickness. */
function updateSlab(slab: SlabEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: SlabEl = { ...slab };
  if (Array.isArray(patch.points) && patch.points.every(isVec)) {
    const points = cleanPoints(patch.points as Vec2[]);
    if (points.length < 3 || polygonArea(points) < 0.01) {
      ctx.skip("Slab footprint would become invalid (3+ distinct corners needed)");
      return;
    }
    next.points = points;
  }
  if (isNum(patch.thickness)) next.thickness = round3(clamp(patch.thickness, 0.05, 2));
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(slab, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the slab");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === slab.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(slab.id)} (slab: ${diff.join(", ")})`,
    elementIds: [slab.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/** Patch a roof's footprint, rise or overhang. */
function updateRoof(roof: RoofEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: RoofEl = { ...roof };
  if (Array.isArray(patch.points) && patch.points.every(isVec)) {
    const points = cleanPoints(patch.points as Vec2[]);
    if (points.length < 3 || polygonArea(points) < 0.01) {
      ctx.skip("Roof footprint would become invalid (3+ distinct corners needed)");
      return;
    }
    next.points = points;
  }
  if (isNum(patch.rise)) next.rise = round3(clamp(patch.rise, 0.3, 20));
  if (isNum(patch.overhang)) next.overhang = round3(clamp(patch.overhang, 0, 5));
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(roof, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the roof");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === roof.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(roof.id)} (roof: ${diff.join(", ")})`,
    elementIds: [roof.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/** Rename a room, move its footprint or put it on another level. */
function updateRoom(room: RoomEl, patch: Record<string, unknown>, targetLevel: Level | null, ctx: OpContext) {
  const next: RoomEl = { ...room };
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name || name.length > 120) {
      ctx.skip("Room name must be a non-empty string (max 120 characters)");
      return;
    }
    next.name = name;
  }
  if (Array.isArray(patch.points) && patch.points.every(isVec)) {
    const points = cleanPoints(patch.points as Vec2[]);
    if (points.length < 3 || polygonArea(points) < 0.01) {
      ctx.skip("Room footprint would become invalid (3+ distinct corners needed)");
      return;
    }
    next.points = points;
  }
  if (targetLevel) next.levelId = targetLevel.id;
  const diff = changedFields(room, next);
  if (diff.length === 0) {
    ctx.skip("Update does not change the room");
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === room.id ? next : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(room.id)} “${next.name}” (room: ${diff.join(", ")})`,
    elementIds: [room.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}

/** Patch a door or window, re-checking it still fits inside its host wall. */
function updateOpening(opening: OpeningEl, patch: Record<string, unknown>, ctx: OpContext) {
  const host = ctx.model.elements.find((element) => element.id === opening.hostId);
  if (!host || !isWall(host)) {
    ctx.skip("Host wall is missing");
    return;
  }
  const next: OpeningEl = { ...opening };
  if (isNum(patch.offset)) next.offset = round3(patch.offset);
  if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.1, 10));
  if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.2, 10));
  if (isNum(patch.sill)) {
    // Doors always sit on the floor; only windows have a sill height.
    next.sill = opening.type === "door" ? 0 : round3(clamp(patch.sill, 0.05, 10));
  }
  const diff = changedFields(opening, next);
  if (diff.length === 0) {
    ctx.skip(`Update does not change the ${opening.type}`);
    return;
  }
  const siblings = ctx.model.elements.filter(isOpening);
  const issue = openingIssue(host, siblings, next);
  if (issue) {
    ctx.skip(issue);
    return;
  }
  ctx.model = {
    ...ctx.model,
    elements: ctx.model.elements.map((element) => (element.id === opening.id ? { ...next } : element)),
  };
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "update",
    summary: `Update ${ctx.markOf(opening.id)} (${opening.type}: ${diff.join(", ")})`,
    elementIds: [opening.id],
    levelId: next.levelId,
  });
  ctx.changed = true;
}


/** `update_element`: resolve the target, check the patch fields, then delegate. */
function applyUpdateElement(op: UpdateElementOp, ctx: OpContext) {
  if (typeof op.target !== "string" || !op.target.trim()) {
    ctx.skip("update_element needs a target (mark, id or key)");
    return;
  }
  if (typeof op.patch !== "object" || op.patch === null || Array.isArray(op.patch)) {
    ctx.skip("update_element needs a patch object");
    return;
  }
  const element = ctx.resolveElement(op.target);
  if (!element) {
    ctx.skip(`Unknown element "${op.target}"`);
    return;
  }
  const patch = op.patch;
  const unsupported = Object.keys(patch).filter((field) => !UPDATE_FIELDS[element.type].includes(field));
  if (unsupported.length) {
    const hint =
      isOpening(element) && (unsupported.includes("level") || unsupported.includes("levelId"))
        ? " — openings follow their host wall's level"
        : "";
    ctx.skip(`Cannot update ${unsupported.join(", ")} on a ${element.type}${hint}`);
    return;
  }
  const levelRef =
    typeof patch.level === "string"
      ? patch.level
      : typeof patch.levelId === "string"
        ? patch.levelId
        : undefined;
  let targetLevel: Level | null = null;
  if (levelRef !== undefined) {
    targetLevel = ctx.resolveLevel(levelRef);
    if (!targetLevel) {
      ctx.skip(`Unknown level "${levelRef}"`);
      return;
    }
  }
  if (isWall(element)) {
    updateWall(element, patch, targetLevel, ctx);
    return;
  }
  if (element.type === "column") {
    updateColumn(element, patch, targetLevel, ctx);
    return;
  }
  if (element.type === "member") {
    updateMember(element, patch, targetLevel, ctx);
    return;
  }
  if (element.type === "component") {
    updateComponent(element, patch, targetLevel, ctx);
    return;
  }
  if (element.type === "slab") {
    updateSlab(element, patch, targetLevel, ctx);
    return;
  }
  if (element.type === "roof") {
    updateRoof(element, patch, targetLevel, ctx);
    return;
  }
  if (isRoom(element)) {
    updateRoom(element, patch, targetLevel, ctx);
    return;
  }
  if (isOpening(element)) {
    updateOpening(element, patch, ctx);
    return;
  }
  ctx.skip("Unsupported element type");
}


/** `delete_elements`: remove every resolvable target, reporting missing ones. */
function applyDeleteElements(op: DeleteElementsOp, ctx: OpContext) {
  if (!Array.isArray(op.targets)) {
    ctx.skip("delete_elements needs a list of targets");
    return;
  }
  const beforeModel = ctx.model;
  const marksBefore = ctx.marks();
  const labels: string[] = [];
  const missing: string[] = [];
  const firstLevelId = { value: undefined as string | undefined };
  let next: BimModel = beforeModel;
  for (const target of op.targets) {
    const element = ctx.resolveElement(target);
    if (!element) {
      missing.push(target);
      continue;
    }
    const before = next.elements.length;
    const levelId = element.levelId;
    next = removeElement(next, element.id);
    if (next.elements.length !== before) {
      labels.push(marksBefore.get(element.id) ?? element.id);
      if (!firstLevelId.value) firstLevelId.value = levelId;
    }
  }
  if (labels.length === 0) {
    ctx.skip(
      missing.length
        ? `No matching elements to delete (${missing.join(", ")})`
        : "Nothing was deleted",
    );
    return;
  }
  ctx.model = next;
  const kept = new Set(ctx.model.elements.map((element) => element.id));
  const removedIds = beforeModel.elements.filter((element) => !kept.has(element.id)).map((element) => element.id);
  const cascaded = removedIds.length - labels.length;
  ctx.record({
    index: ctx.index,
    op: ctx.opName,
    kind: "delete",
    summary: `Delete ${labels.slice(0, 6).join(", ")}${labels.length > 6 ? ` and ${labels.length - 6} more` : ""}${cascaded > 0 ? ` (plus ${cascaded} hosted opening(s))` : ""}${missing.length ? ` — not found: ${missing.join(", ")}` : ""}`,
    elementIds: removedIds,
    levelId: firstLevelId.value,
  });
  ctx.changed = true;
}


// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Apply operations in order against a copy of the model.
 * Never throws: invalid operations are reported in `skipped` with a reason.
 * Returns the input model unchanged (same identity) when nothing was applied.
 */
export function applyOps(
  input: BimModel,
  ops: BimOp[],
  opts: ApplyOpsOptions = {},
): ApplyOpsResult {
  const context = createOpContext(input, opts);

  for (context.index = 0; context.index < ops.length; context.index++) {
    const op = ops[context.index];
    context.opName = op.op;
    switch (op.op) {
      case "add_level":
        applyAddLevel(op, context);
        break;
      case "update_level":
        applyUpdateLevel(op, context);
        break;
      case "delete_level":
        applyDeleteLevel(op, context);
        break;
      case "add_wall":
        applyAddWall(op, context);
        break;
      case "add_column":
        applyAddColumn(op, context);
        break;
      case "add_member":
        applyAddMember(op, context);
        break;
      case "add_component":
        applyAddComponent(op, context);
        break;
      case "add_slab":
        applyAddSlab(op, context);
        break;
      case "add_roof":
        applyAddRoof(op, context);
        break;
      case "add_opening":
        applyAddOpening(op, context);
        break;
      case "add_room":
        applyAddRoom(op, context);
        break;
      case "update_element":
        applyUpdateElement(op, context);
        break;
      case "delete_elements":
        applyDeleteElements(op, context);
        break;
      default:
        context.skip("Unsupported operation");
    }
  }

  if (!context.changed) {
    return {
      model: input,
      applied: context.applied,
      skipped: context.skipped,
      focusLevelId: null,
      selectId: null,
    };
  }

  // Selection falls back to the first added element; the focus level follows
  // the selected element, or the first touched level when nothing is selected.
  let selectId = context.selectId;
  if (!selectId) {
    const withIds = context.applied.find((entry) => entry.elementIds && entry.elementIds.length > 0);
    if (withIds?.elementIds) selectId = withIds.elementIds[0];
  }
  let focusLevelId = context.focusLevelId;
  const selected = selectId
    ? context.model.elements.find((element) => element.id === selectId)
    : undefined;
  if (selected) focusLevelId = selected.levelId;
  if (!focusLevelId) focusLevelId = context.applied.find((entry) => entry.levelId)?.levelId ?? null;

  return {
    model: context.model,
    applied: context.applied,
    skipped: context.skipped,
    focusLevelId,
    selectId,
  };
}

