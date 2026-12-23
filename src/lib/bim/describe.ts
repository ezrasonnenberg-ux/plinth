import type { BimModel, Vec2 } from "./types";
import {
  OPENING_PRESETS,
  WALL_TYPES,
  computeMarks,
  deviceTypeOf,
  runTypeOf,
  wallTypeOf,
} from "./types";
import { devicePosition, polygonArea, polylineLength, wallVector } from "./rules";

/**
 * Compact, token-friendly snapshot of the model that is sent to the LLM as
 * context. It lists levels, available types/presets and every element with its
 * mark (W-01, D-02, …) so the assistant can reference existing elements.
 */

export interface DescribeOptions {
  projectName?: string;
  activeLevelId?: string;
  selectedId?: string | null;
  /** Full element listing up to this count; beyond it only a grouped summary is added. */
  maxElements?: number;
}

const f = (n: number) => String(Number(n.toFixed(2)));
const vec = (p: Vec2) => `[${f(p[0])}, ${f(p[1])}]`;
const pts = (points: Vec2[]) => `[${points.map(vec).join(", ")}]`;

export function describeModel(model: BimModel, opts: DescribeOptions = {}): string {
  const marks = computeMarks(model);
  const maxElements = opts.maxElements ?? 250;
  const levelsById = new Map(model.levels.map((l) => [l.id, l]));
  const levelName = (id: string) => levelsById.get(id)?.name ?? "unknown level";
  const activeLevel = opts.activeLevelId
    ? levelsById.get(opts.activeLevelId)
    : [...model.levels].sort((a, b) => a.elevation - b.elevation)[0];

  const lines: string[] = [];
  lines.push(`PROJECT: ${opts.projectName ?? "Untitled"}`);
  lines.push(
    "UNITS: metres. Plan coordinates are [x, z]; vertical position comes from the element's level elevation.",
  );
  if (activeLevel) {
    lines.push(`ACTIVE LEVEL: "${activeLevel.name}" (view + default target for new elements)`);
  }
  if (opts.selectedId) {
    const sel = marks.get(opts.selectedId) ?? opts.selectedId;
    lines.push(`SELECTED ELEMENT: ${sel}`);
  }

  lines.push("");
  lines.push("LEVELS (sorted by elevation — use the name or id as \"level\"):");
  for (const l of [...model.levels].sort((a, b) => a.elevation - b.elevation)) {
    lines.push(`- "${l.name}" (id ${l.id}, elevation ${f(l.elevation)} m)`);
  }

  lines.push("");
  lines.push("WALL TYPES (use id or keyword as \"wallType\"):");
  for (const t of WALL_TYPES) {
    lines.push(`- ${t.id}: ${t.name} (${f(t.thickness)} m thick)`);
  }

  lines.push("");
  lines.push("OPENING PRESETS (optional \"preset\" on add_opening):");
  for (const kind of ["door", "window"] as const) {
    const list = OPENING_PRESETS[kind]
      .map((p) => `${p.id} (${f(p.width)} × ${f(p.height)} m, sill ${f(p.sill)})`)
      .join(", ");
    lines.push(`- ${kind}: ${list}`);
  }

  lines.push("");
  const total = model.elements.length;
  lines.push(
    total <= maxElements
      ? `ELEMENTS (${total}) — mark, type, level and parameters:`
      : `ELEMENTS (${total} total, first ${maxElements} listed; grouped summary below):`,
  );
  const shown = model.elements.slice(0, maxElements);
  for (const e of shown) {
    const mark = marks.get(e.id) ?? e.id;
    const lvl = levelName(e.levelId);
    if (e.type === "wall") {
      const { len } = wallVector(e);
      lines.push(
        `- ${mark} wall | ${lvl} | start ${vec(e.start)} → end ${vec(e.end)} | length ${f(len)} m | height ${f(e.height)} m | type ${wallTypeOf(e).id}`,
      );
    } else if (e.type === "column") {
      lines.push(
        `- ${mark} column | ${lvl} | position ${vec(e.position)} | ${f(e.width)} × ${f(e.depth)} × ${f(e.height)} m (w × d × h)`,
      );
    } else if (e.type === "slab") {
      lines.push(
        `- ${mark} slab | ${lvl} | points ${pts(e.points)} | thickness ${f(e.thickness)} m | area ${f(polygonArea(e.points))} m²`,
      );
    } else if (e.type === "roof") {
      lines.push(
        `- ${mark} roof | ${lvl} | points ${pts(e.points)} | rise ${f(e.rise)} m | overhang ${f(e.overhang)} m | footprint ${f(polygonArea(e.points))} m²`,
      );
    } else if (e.type === "run") {
      lines.push(
        `- ${mark} run | ${lvl} | ${e.system} | ${runTypeOf(e).id} | points ${pts(e.points)} | elevation ${f(e.elevation)} m | slope ${f(e.slope)} | length ${f(polylineLength(e.points))} m`,
      );
    } else if (e.type === "device") {
      const host = e.hostId
        ? ` | host ${marks.get(e.hostId) ?? e.hostId} @ ${f(e.offset ?? 0)} m`
        : "";
      lines.push(
        `- ${mark} device | ${lvl} | ${e.system} | ${deviceTypeOf(e).id} | position ${vec(devicePosition(model, e))} | elevation ${f(e.elevation)} m${host}`,
      );
    } else {
      const host = marks.get(e.hostId) ?? e.hostId;
      lines.push(
        `- ${mark} ${e.type} | ${lvl} | host ${host} | offset ${f(e.offset)} m from wall start | ${f(e.width)} × ${f(e.height)} m | sill ${f(e.sill)} m`,
      );
    }
  }

  if (total > shown.length) {
    const groups = new Map<string, number>();
    for (const e of model.elements.slice(shown.length)) {
      const key = `${levelName(e.levelId)} / ${e.type}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    lines.push(`... ${total - shown.length} more elements not listed in detail:`);
    for (const [key, count] of groups) lines.push(`  ${count} × ${key}`);
  }

  return lines.join("\n");
}
