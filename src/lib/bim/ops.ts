import { uid } from "./id";
import {
  OPENING_PRESETS,
  WALL_TYPES,
  computeMarks,
  isDevice,
  isOpening,
  isWall,
  type BimElement,
  type BimModel,
  type ColumnEl,
  type Level,
  type OpeningEl,
  type RoofEl,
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

export type BimOp =
  | { op: "add_level"; key?: string; name: string; elevation: number }
  | { op: "update_level"; level: string; name?: string; elevation?: number }
  | { op: "delete_level"; level: string }
  | {
      op: "add_wall";
      key?: string;
      level?: string;
      start: Vec2;
      end: Vec2;
      height?: number;
      wallType?: string;
    }
  | {
      op: "add_column";
      key?: string;
      level?: string;
      position: Vec2;
      width?: number;
      depth?: number;
      height?: number;
    }
  | { op: "add_slab"; key?: string; level?: string; points: Vec2[]; thickness?: number }
  | {
      op: "add_roof";
      key?: string;
      level?: string;
      points: Vec2[];
      rise?: number;
      overhang?: number;
    }
  | {
      op: "add_opening";
      key?: string;
      host: string;
      kind: "door" | "window";
      preset?: string;
      offset?: number;
      width?: number;
      height?: number;
      sill?: number;
    }
  | {
      op: "add_room";
      key?: string;
      level?: string;
      x0: number;
      z0: number;
      x1: number;
      z1: number;
      height?: number;
      wallType?: string;
      slab?: boolean;
      roof?: boolean;
      pad?: number;
    }
  | { op: "update_element"; target: string; patch: Record<string, unknown> }
  | { op: "delete_elements"; targets: string[] };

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
const PATCH_NUMBER: Record<string, [number, number]> = {
  height: [0.3, 50],
  width: [0.1, 10],
  depth: [0.05, 5],
  offset: [-500, 500],
  sill: [0, 10],
  thickness: [0.05, 2],
  rise: [0.3, 20],
  overhang: [0, 5],
  elevation: [-50, 200],
  slope: [-1, 1],
};
const PATCH_VEC = new Set(["start", "end", "position"]);
const PATCH_POINTS = new Set(["points"]);
const PATCH_STRING = new Set(["level", "levelId", "typeId", "wallType"]);

// Fields each element type accepts in an update_element patch.
const UPDATE_FIELDS: Record<BimElement["type"], string[]> = {
  wall: ["height", "start", "end", "typeId", "wallType", "level", "levelId"],
  column: ["position", "width", "depth", "height", "level", "levelId"],
  slab: ["points", "thickness", "level", "levelId"],
  roof: ["points", "rise", "overhang", "level", "levelId"],
  door: ["offset", "width", "height"],
  window: ["offset", "width", "height", "sill"],
  run: ["points", "elevation", "slope", "typeId", "level", "levelId"],
  device: ["position", "elevation", "offset", "typeId", "level", "levelId"],
};

export interface RejectedOp {
  index: number;
  op: string;
  reason: string;
}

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
      return { op, key, level: levelRef, position, width, depth, height };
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
 * Apply operations in order against a copy of the model.
 * Never throws: invalid operations are reported in `skipped` with a reason.
 * Returns the input model unchanged (same identity) when nothing was applied.
 */
export function applyOps(
  input: BimModel,
  ops: BimOp[],
  opts: ApplyOpsOptions = {},
): ApplyOpsResult {
  let model: BimModel = {
    levels: input.levels.map((l) => ({ ...l })),
    elements: input.elements.map((e) => ({ ...e })),
  };
  const applied: AppliedOp[] = [];
  const skipped: SkippedOp[] = [];
  const elementRefs = new Map<string, string>();
  const levelRefs = new Map<string, string>();
  let changed = false;
  let focusLevelId: string | null = null;
  let selectId: string | null = null;

  const marks = () => computeMarks(model);
  const markOf = (id: string) => marks().get(id) ?? id;

  const record = (a: AppliedOp) => {
    applied.push(a);
    if (!focusLevelId && a.levelId) focusLevelId = a.levelId;
    if (!selectId && a.kind === "add" && a.elementIds?.length) selectId = a.elementIds[0];
  };

  const resolveLevel = (ref?: string): Level | null => {
    if (typeof ref !== "string" || !ref.trim()) {
      const active = opts.activeLevelId
        ? model.levels.find((l) => l.id === opts.activeLevelId)
        : undefined;
      return active ?? [...model.levels].sort((a, b) => a.elevation - b.elevation)[0] ?? null;
    }
    const k = ref.trim();
    const keyed = levelRefs.get(k);
    if (keyed) {
      const l = model.levels.find((x) => x.id === keyed);
      if (l) return l;
    }
    const byId = model.levels.find((l) => l.id === k);
    if (byId) return byId;
    const lower = k.toLowerCase();
    const norm = (s: string) => s.trim().toLowerCase().replace(/^level\s*/, "");
    return (
      model.levels.find((l) => l.name.trim().toLowerCase() === lower) ??
      model.levels.find((l) => norm(l.name) === norm(k)) ??
      null
    );
  };

  const resolveElement = (ref: string): BimElement | null => {
    if (typeof ref !== "string") return null;
    const k = ref.trim();
    const keyed = elementRefs.get(k);
    if (keyed) {
      const hit = model.elements.find((e) => e.id === keyed);
      if (hit) return hit;
    }
    const byId = model.elements.find((e) => e.id === k);
    if (byId) return byId;
    const upper = k.toUpperCase();
    for (const [id, mark] of marks()) {
      if (mark.toUpperCase() === upper) return model.elements.find((e) => e.id === id) ?? null;
    }
    return null;
  };

  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    const skip = (reason: string) => skipped.push({ index, op: op.op, reason });
    switch (op.op) {
      case "add_level": {
        if (typeof op.name !== "string" || !op.name.trim()) {
          skip("Level name is required");
          break;
        }
        if (!isNum(op.elevation)) {
          skip("Level elevation must be a number");
          break;
        }
        const name = op.name.trim().slice(0, 80);
        if (model.levels.some((l) => l.name.trim().toLowerCase() === name.toLowerCase())) {
          skip(`A level named "${name}" already exists`);
          break;
        }
        const id = uid("lvl-");
        const level: Level = { id, name, elevation: round3(op.elevation) };
        model = { ...model, levels: [...model.levels, level] };
        if (op.key) levelRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add level "${name}" at ${fmt(level.elevation)} m`,
          levelId: id,
        });
        changed = true;
        break;
      }
      case "update_level": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level}"`);
          break;
        }
        const next: Level = { ...level };
        if (op.name !== undefined) {
          if (typeof op.name !== "string" || !op.name.trim()) {
            skip("Level name must be a non-empty string");
            break;
          }
          const name = op.name.trim().slice(0, 80);
          const dup = model.levels.some(
            (l) => l.id !== level.id && l.name.trim().toLowerCase() === name.toLowerCase(),
          );
          if (dup) {
            skip(`Another level is already named "${name}"`);
            break;
          }
          next.name = name;
        }
        if (op.elevation !== undefined) {
          if (!isNum(op.elevation)) {
            skip("Level elevation must be a number");
            break;
          }
          next.elevation = round3(op.elevation);
        }
        const diff = changedFields(level, next);
        if (diff.length === 0) {
          skip("Level update does not change anything");
          break;
        }
        model = {
          ...model,
          levels: model.levels.map((l) => (l.id === next.id ? next : l)),
        };
        record({
          index,
          op: op.op,
          kind: "update",
          summary: `Update level "${next.name}" (${diff.join(", ")})`,
          levelId: next.id,
        });
        changed = true;
        break;
      }
      case "delete_level": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level}"`);
          break;
        }
        if (model.levels.length <= 1) {
          skip("Cannot delete the only level");
          break;
        }
        const count = model.elements.filter((e) => e.levelId === level.id).length;
        model = {
          levels: model.levels.filter((l) => l.id !== level.id),
          elements: model.elements.filter((e) => e.levelId !== level.id),
        };
        record({
          index,
          op: op.op,
          kind: "delete",
          summary: `Delete level "${level.name}"${count ? ` and its ${count} element(s)` : ""}`,
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "add_wall": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level ?? "active"}"`);
          break;
        }
        const type = resolveWallType(op.wallType);
        if (!type) {
          skip(`Unknown wall type "${op.wallType}"`);
          break;
        }
        if (!isVec(op.start) || !isVec(op.end)) {
          skip("Wall start and end must be [x, z] number pairs");
          break;
        }
        const start = normVec(op.start);
        const end = normVec(op.end);
        if (dist(start, end) < 0.1) {
          skip("Wall is too short (minimum 0.1 m)");
          break;
        }
        const id = uid("w-");
        const height = round3(clamp(numOr(op.height, OP_DEFAULTS.wallHeight), 0.3, 50));
        const el: WallEl = { id, type: "wall", levelId: level.id, typeId: type.id, start, end, height };
        model = { ...model, elements: [...model.elements, el] };
        if (op.key) elementRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add wall ${markOf(id)} (${type.name}, ${fmt(height)} m high) on ${level.name}`,
          elementIds: [id],
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "add_column": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level ?? "active"}"`);
          break;
        }
        if (!isVec(op.position)) {
          skip("Column position must be [x, z] with two numbers");
          break;
        }
        const id = uid("c-");
        const el: ColumnEl = {
          id,
          type: "column",
          levelId: level.id,
          position: normVec(op.position),
          width: round3(clamp(numOr(op.width, OP_DEFAULTS.column.width), 0.05, 5)),
          depth: round3(clamp(numOr(op.depth, OP_DEFAULTS.column.depth), 0.05, 5)),
          height: round3(clamp(numOr(op.height, OP_DEFAULTS.column.height), 0.3, 50)),
        };
        model = { ...model, elements: [...model.elements, el] };
        if (op.key) elementRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add column ${markOf(id)} (${fmt(el.width)} × ${fmt(el.depth)} × ${fmt(el.height)} m) on ${level.name}`,
          elementIds: [id],
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "add_slab": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level ?? "active"}"`);
          break;
        }
        if (!Array.isArray(op.points) || !op.points.every(isVec)) {
          skip("Slab points must be [x, z] number pairs");
          break;
        }
        const points = cleanPoints(op.points);
        if (points.length < 3 || polygonArea(points) < 0.01) {
          skip("Slab needs a non-degenerate footprint (3+ distinct corner points)");
          break;
        }
        const id = uid("s-");
        const el: SlabEl = {
          id,
          type: "slab",
          levelId: level.id,
          points,
          thickness: round3(clamp(numOr(op.thickness, OP_DEFAULTS.slabThickness), 0.05, 2)),
        };
        model = { ...model, elements: [...model.elements, el] };
        if (op.key) elementRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add slab ${markOf(id)} (${fmt(polygonArea(points))} m², ${fmt(el.thickness)} m thick) on ${level.name}`,
          elementIds: [id],
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "add_roof": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level ?? "active"}"`);
          break;
        }
        if (!Array.isArray(op.points) || !op.points.every(isVec)) {
          skip("Roof points must be [x, z] number pairs");
          break;
        }
        const points = cleanPoints(op.points);
        if (points.length < 3 || polygonArea(points) < 0.01) {
          skip("Roof needs a non-degenerate footprint (3+ distinct corner points)");
          break;
        }
        const id = uid("r-");
        const el: RoofEl = {
          id,
          type: "roof",
          levelId: level.id,
          points,
          rise: round3(clamp(numOr(op.rise, OP_DEFAULTS.roofRise), 0.3, 20)),
          overhang: round3(clamp(numOr(op.overhang, OP_DEFAULTS.roofOverhang), 0, 5)),
        };
        model = { ...model, elements: [...model.elements, el] };
        if (op.key) elementRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add roof ${markOf(id)} (${fmt(polygonArea(points))} m² footprint, rise ${fmt(el.rise)} m) on ${level.name}`,
          elementIds: [id],
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "add_opening": {
        if (op.kind !== "door" && op.kind !== "window") {
          skip("Opening kind must be 'door' or 'window'");
          break;
        }
        if (typeof op.host !== "string" || !op.host.trim()) {
          skip("Opening needs a host wall");
          break;
        }
        const host = resolveElement(op.host);
        if (!host) {
          skip(`Unknown host wall "${op.host}"`);
          break;
        }
        if (!isWall(host)) {
          skip(`"${op.host}" is not a wall — doors and windows can only be hosted on walls`);
          break;
        }
        const preset = op.preset
          ? OPENING_PRESETS[op.kind].find((p) => p.id === op.preset)
          : undefined;
        if (op.preset && !preset) {
          skip(`Unknown ${op.kind} preset "${op.preset}"`);
          break;
        }
        const fallback = op.kind === "door" ? OPENING_PRESETS.door[0] : OPENING_PRESETS.window[0];
        const width = round3(clamp(numOr(op.width, preset?.width ?? fallback.width), 0.1, 10));
        const height = round3(clamp(numOr(op.height, preset?.height ?? fallback.height), 0.2, 10));
        const sill =
          op.kind === "door"
            ? 0
            : round3(clamp(numOr(op.sill, preset?.sill ?? fallback.sill), 0.05, 10));
        const { len } = wallVector(host);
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
        const siblings = model.elements.filter(isOpening);
        const issue = openingIssue(host, siblings, candidate);
        if (issue) {
          skip(
            `${issue} (wall is ${fmt(len)} m long; opening is ${fmt(width)} m wide at offset ${fmt(offset)} m)`,
          );
          break;
        }
        model = { ...model, elements: [...model.elements, candidate] };
        if (op.key) elementRefs.set(op.key, id);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add ${op.kind} ${markOf(id)} (${fmt(width)} × ${fmt(height)} m) to wall ${markOf(host.id)}`,
          elementIds: [id],
          levelId: host.levelId,
        });
        changed = true;
        break;
      }
      case "add_room": {
        const level = resolveLevel(op.level);
        if (!level) {
          skip(`Unknown level "${op.level ?? "active"}"`);
          break;
        }
        const type = resolveWallType(op.wallType);
        if (!type) {
          skip(`Unknown wall type "${op.wallType}"`);
          break;
        }
        if (![op.x0, op.z0, op.x1, op.z1].every(isNum)) {
          skip("Room coordinates x0, z0, x1, z1 must be numbers");
          break;
        }
        const x0 = Math.min(op.x0, op.x1);
        const x1 = Math.max(op.x0, op.x1);
        const z0 = Math.min(op.z0, op.z1);
        const z1 = Math.max(op.z0, op.z1);
        const w = round3(x1 - x0);
        const d = round3(z1 - z0);
        if (w < 0.5 || d < 0.5) {
          skip("Room must be at least 0.5 × 0.5 m");
          break;
        }
        const height = round3(clamp(numOr(op.height, OP_DEFAULTS.roomHeight), 0.3, 50));
        const corners: { suffix: string; start: Vec2; end: Vec2 }[] = [
          { suffix: "s", start: [x0, z0], end: [x1, z0] },
          { suffix: "e", start: [x1, z0], end: [x1, z1] },
          { suffix: "n", start: [x1, z1], end: [x0, z1] },
          { suffix: "w", start: [x0, z1], end: [x0, z0] },
        ];
        const wallIds: string[] = [];
        for (const c of corners) {
          const id = uid("w-");
          const wall: WallEl = {
            id,
            type: "wall",
            levelId: level.id,
            typeId: type.id,
            start: c.start,
            end: c.end,
            height,
          };
          model = { ...model, elements: [...model.elements, wall] };
          if (op.key) elementRefs.set(`${op.key}:${c.suffix}`, id);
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
          model = { ...model, elements: [...model.elements, slab] };
          if (op.key) elementRefs.set(`${op.key}:slab`, slabId);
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
          model = { ...model, elements: [...model.elements, roof] };
          if (op.key) elementRefs.set(`${op.key}:roof`, roofId);
        }
        if (op.key) elementRefs.set(op.key, wallIds[0]);
        const extra = [op.slab !== false ? "slab" : "", op.roof ? "roof" : ""].filter(Boolean);
        record({
          index,
          op: op.op,
          kind: "add",
          summary: `Add room ${fmt(w)} × ${fmt(d)} m on ${level.name} (4 ${type.name.toLowerCase()} walls${extra.length ? `, ${extra.join(", ")}` : ""})`,
          elementIds: [...wallIds, ...(slabId ? [slabId] : []), ...(roofId ? [roofId] : [])],
          levelId: level.id,
        });
        changed = true;
        break;
      }
      case "update_element": {
        if (typeof op.target !== "string" || !op.target.trim()) {
          skip("update_element needs a target (mark, id or key)");
          break;
        }
        if (typeof op.patch !== "object" || op.patch === null || Array.isArray(op.patch)) {
          skip("update_element needs a patch object");
          break;
        }
        const el = resolveElement(op.target);
        if (!el) {
          skip(`Unknown element "${op.target}"`);
          break;
        }
        const patch = op.patch;
        const unsupported = Object.keys(patch).filter((k) => !UPDATE_FIELDS[el.type].includes(k));
        if (unsupported.length) {
          const hint =
            isOpening(el) && (unsupported.includes("level") || unsupported.includes("levelId"))
              ? " — openings follow their host wall's level"
              : "";
          skip(`Cannot update ${unsupported.join(", ")} on a ${el.type}${hint}`);
          break;
        }
        const levelRef =
          typeof patch.level === "string"
            ? patch.level
            : typeof patch.levelId === "string"
              ? patch.levelId
              : undefined;
        let targetLevel: Level | null = null;
        if (levelRef !== undefined) {
          targetLevel = resolveLevel(levelRef);
          if (!targetLevel) {
            skip(`Unknown level "${levelRef}"`);
            break;
          }
        }
        if (isWall(el)) {
          const next: WallEl = { ...el };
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
            const t = resolveWallType(typeRef);
            if (!t) {
              skip(`Unknown wall type "${typeRef}"`);
              break;
            }
            next.typeId = t.id;
          }
          if (targetLevel) next.levelId = targetLevel.id;
          if (dist(next.start, next.end) < 0.1) {
            skip("Wall would become too short (minimum 0.1 m)");
            break;
          }
          const diff = changedFields(el, next);
          if (diff.length === 0) {
            skip("Update does not change the wall");
            break;
          }
          model = {
            ...model,
            elements: model.elements.map((e) => {
              if (e.id === el.id) return next;
              if (targetLevel && (isOpening(e) || isDevice(e)) && e.hostId === el.id) {
                return { ...e, levelId: targetLevel.id };
              }
              return e;
            }),
          };
          record({
            index,
            op: op.op,
            kind: "update",
            summary: `Update ${markOf(el.id)} (wall: ${diff.join(", ")})`,
            elementIds: [el.id],
            levelId: next.levelId,
          });
          changed = true;
          break;
        }
        if (el.type === "column") {
          const next: ColumnEl = { ...el };
          if (isVec(patch.position)) next.position = normVec(patch.position);
          if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.05, 5));
          if (isNum(patch.depth)) next.depth = round3(clamp(patch.depth, 0.05, 5));
          if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.3, 50));
          if (targetLevel) next.levelId = targetLevel.id;
          const diff = changedFields(el, next);
          if (diff.length === 0) {
            skip("Update does not change the column");
            break;
          }
          model = {
            ...model,
            elements: model.elements.map((e) => (e.id === el.id ? next : e)),
          };
          record({
            index,
            op: op.op,
            kind: "update",
            summary: `Update ${markOf(el.id)} (column: ${diff.join(", ")})`,
            elementIds: [el.id],
            levelId: next.levelId,
          });
          changed = true;
          break;
        }
        if (el.type === "slab") {
          const next: SlabEl = { ...el };
          if (Array.isArray(patch.points) && patch.points.every(isVec)) {
            const pts = cleanPoints(patch.points as Vec2[]);
            if (pts.length < 3 || polygonArea(pts) < 0.01) {
              skip("Slab footprint would become invalid (3+ distinct corners needed)");
              break;
            }
            next.points = pts;
          }
          if (isNum(patch.thickness)) next.thickness = round3(clamp(patch.thickness, 0.05, 2));
          if (targetLevel) next.levelId = targetLevel.id;
          const diff = changedFields(el, next);
          if (diff.length === 0) {
            skip("Update does not change the slab");
            break;
          }
          model = {
            ...model,
            elements: model.elements.map((e) => (e.id === el.id ? next : e)),
          };
          record({
            index,
            op: op.op,
            kind: "update",
            summary: `Update ${markOf(el.id)} (slab: ${diff.join(", ")})`,
            elementIds: [el.id],
            levelId: next.levelId,
          });
          changed = true;
          break;
        }
        if (el.type === "roof") {
          const next: RoofEl = { ...el };
          if (Array.isArray(patch.points) && patch.points.every(isVec)) {
            const pts = cleanPoints(patch.points as Vec2[]);
            if (pts.length < 3 || polygonArea(pts) < 0.01) {
              skip("Roof footprint would become invalid (3+ distinct corners needed)");
              break;
            }
            next.points = pts;
          }
          if (isNum(patch.rise)) next.rise = round3(clamp(patch.rise, 0.3, 20));
          if (isNum(patch.overhang)) next.overhang = round3(clamp(patch.overhang, 0, 5));
          if (targetLevel) next.levelId = targetLevel.id;
          const diff = changedFields(el, next);
          if (diff.length === 0) {
            skip("Update does not change the roof");
            break;
          }
          model = {
            ...model,
            elements: model.elements.map((e) => (e.id === el.id ? next : e)),
          };
          record({
            index,
            op: op.op,
            kind: "update",
            summary: `Update ${markOf(el.id)} (roof: ${diff.join(", ")})`,
            elementIds: [el.id],
            levelId: next.levelId,
          });
          changed = true;
          break;
        }
        if (isOpening(el)) {
          const host = model.elements.find((e) => e.id === el.hostId);
          if (!host || !isWall(host)) {
            skip("Host wall is missing");
            break;
          }
          const next: OpeningEl = { ...el };
          if (isNum(patch.offset)) next.offset = round3(patch.offset);
          if (isNum(patch.width)) next.width = round3(clamp(patch.width, 0.1, 10));
          if (isNum(patch.height)) next.height = round3(clamp(patch.height, 0.2, 10));
          if (isNum(patch.sill)) {
            next.sill = el.type === "door" ? 0 : round3(clamp(patch.sill, 0.05, 10));
          }
          const diff = changedFields(el, next);
          if (diff.length === 0) {
            skip(`Update does not change the ${el.type}`);
            break;
          }
          const siblings = model.elements.filter(isOpening);
          const issue = openingIssue(host, siblings, next);
          if (issue) {
            skip(issue);
            break;
          }
          model = {
            ...model,
            elements: model.elements.map((e) => (e.id === el.id ? { ...next } : e)),
          };
          record({
            index,
            op: op.op,
            kind: "update",
            summary: `Update ${markOf(el.id)} (${el.type}: ${diff.join(", ")})`,
            elementIds: [el.id],
            levelId: next.levelId,
          });
          changed = true;
          break;
        }
        skip("Unsupported element type");
        break;
      }
      case "delete_elements": {
        if (!Array.isArray(op.targets)) {
          skip("delete_elements needs a list of targets");
          break;
        }
        const beforeModel = model;
        const marksBefore = marks();
        const labels: string[] = [];
        const missing: string[] = [];
        const firstLevelId = { value: undefined as string | undefined };
        let next: BimModel = beforeModel;
        for (const target of op.targets) {
          const el = resolveElement(target);
          if (!el) {
            missing.push(target);
            continue;
          }
          const before = next.elements.length;
          const levelId = el.levelId;
          next = removeElement(next, el.id);
          if (next.elements.length !== before) {
            labels.push(marksBefore.get(el.id) ?? el.id);
            if (!firstLevelId.value) firstLevelId.value = levelId;
          }
        }
        if (labels.length === 0) {
          skip(
            missing.length
              ? `No matching elements to delete (${missing.join(", ")})`
              : "Nothing was deleted",
          );
          break;
        }
        model = next;
        const kept = new Set(model.elements.map((e) => e.id));
        const removedIds = beforeModel.elements.filter((e) => !kept.has(e.id)).map((e) => e.id);
        const cascaded = removedIds.length - labels.length;
        record({
          index,
          op: op.op,
          kind: "delete",
          summary: `Delete ${labels.slice(0, 6).join(", ")}${labels.length > 6 ? ` and ${labels.length - 6} more` : ""}${cascaded > 0 ? ` (plus ${cascaded} hosted opening(s))` : ""}${missing.length ? ` — not found: ${missing.join(", ")}` : ""}`,
          elementIds: removedIds,
          levelId: firstLevelId.value,
        });
        changed = true;
        break;
      }
      default:
        skip("Unsupported operation");
    }
  }

  if (!changed) {
    return { model: input, applied, skipped, focusLevelId: null, selectId: null };
  }

  if (!selectId) {
    const withIds = applied.find((a) => a.elementIds && a.elementIds.length > 0);
    if (withIds?.elementIds) selectId = withIds.elementIds[0];
  }
  const selected = selectId ? model.elements.find((e) => e.id === selectId) : undefined;
  if (selected) focusLevelId = selected.levelId;
  if (!focusLevelId) focusLevelId = applied.find((a) => a.levelId)?.levelId ?? null;

  return { model, applied, skipped, focusLevelId, selectId };
}
