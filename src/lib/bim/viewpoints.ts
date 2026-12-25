import type { CameraView, Discipline, LevelMode, SectionCut } from "./types";

/**
 * A saved viewpoint: the camera plus the view state that makes the picture
 * meaningful (active level, lens, cuts, hidden elements, selection). Stored on
 * the project in `projects.meta.viewpoints`, like the drawing-set issue fields.
 */
export interface SavedViewpoint {
  id: string;
  name: string;
  createdAt: string;
  camera: CameraView;
  activeLevelId: string;
  levelMode: LevelMode;
  discipline: Discipline;
  cutEnabled: boolean;
  cutAbs: number;
  sections: SectionCut[];
  hiddenIds: string[];
  selectedId: string | null;
}

const LEVEL_MODES: LevelMode[] = ["all", "ghost", "active"];
const DISCIPLINES: Discipline[] = ["all", "architecture", "electrical", "plumbing", "sewage", "hvac"];

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function vec3(raw: unknown): [number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 3 || !raw.every(isNum)) return null;
  return [raw[0], raw[1], raw[2]];
}

function parseCamera(raw: unknown): CameraView | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const position = vec3(o.position);
  const target = vec3(o.target);
  if (!position || !target) return null;
  return {
    mode: o.mode === "plan" ? "plan" : "3d",
    position,
    target,
    zoom: isNum(o.zoom) && o.zoom > 0 ? o.zoom : 1,
  };
}

function parseSection(raw: unknown): SectionCut | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string") return null;
  if (o.axis !== "x" && o.axis !== "y" && o.axis !== "z") return null;
  if (!isNum(o.offset)) return null;
  return { id: o.id.slice(0, 80), axis: o.axis, offset: o.offset, flip: o.flip === true };
}

/**
 * Keep only well-formed saved viewpoints from an untrusted value (API /
 * database). Returns an empty list when nothing usable is found.
 */
export function parseViewpoints(raw: unknown): SavedViewpoint[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedViewpoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string") continue;
    const camera = parseCamera(o.camera);
    if (!camera) continue;
    out.push({
      id: o.id.slice(0, 80),
      name: o.name.slice(0, 80),
      createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date(0).toISOString(),
      camera,
      activeLevelId: typeof o.activeLevelId === "string" ? o.activeLevelId : "",
      levelMode: LEVEL_MODES.includes(o.levelMode as LevelMode) ? (o.levelMode as LevelMode) : "all",
      discipline: DISCIPLINES.includes(o.discipline as Discipline)
        ? (o.discipline as Discipline)
        : "all",
      cutEnabled: o.cutEnabled === true,
      cutAbs: isNum(o.cutAbs) ? o.cutAbs : 1.5,
      sections: Array.isArray(o.sections)
        ? o.sections
            .map(parseSection)
            .filter((s): s is SectionCut => s !== null)
            .slice(0, 12)
        : [],
      hiddenIds: Array.isArray(o.hiddenIds)
        ? o.hiddenIds.filter((x): x is string => typeof x === "string").slice(0, 5000)
        : [],
      selectedId: typeof o.selectedId === "string" ? o.selectedId : null,
    });
    if (out.length >= 40) break;
  }
  return out;
}
