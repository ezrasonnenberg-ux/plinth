import { DEFAULT_REGION, isRegionCode, type RegionCode } from "@/lib/code/jurisdictions";
import { parseProjectBrief, type ProjectBrief } from "./brief";
import { parseSheetMeta, type SheetMeta } from "./drawings/types";
import { isEarthyBuildingColor } from "./types";
import { parseViewpoints, type SavedViewpoint } from "./viewpoints";

/**
 * Project metadata stored in `projects.meta` (one JSONB column).
 *
 * It holds the drawing-set issue information (`SheetMeta`) and settings that
 * belong to the project as a whole rather than to a drawing – the
 * building-regulations region, the saved viewpoints and the brief the project
 * was started from.
 */
export interface ProjectMeta extends SheetMeta {
  /** UK nation whose building regulations the project is checked against. */
  region: RegionCode;
  /** Saved viewpoints (camera + view state), edited in the Project tab. */
  viewpoints?: SavedViewpoint[];
  /** What the client asked for when the project was created. */
  brief?: ProjectBrief;
  /** Selected earthy colour hex for the default exterior walls. */
  buildingColor?: string;
}

/**
 * Keep only known fields from an untrusted object (API / database): the issue
 * fields pass through `parseSheetMeta`, `region` is kept only when it is a
 * known region code, saved viewpoints go through `parseViewpoints` and the
 * brief goes through `parseProjectBrief`.
 * Returns null when the value is not an object.
 */
export function parseProjectMeta(raw: unknown): Partial<ProjectMeta> | null {
  const sheet = parseSheetMeta(raw);
  if (!sheet) return null;
  const record = raw as Record<string, unknown>;
  const meta: Partial<ProjectMeta> = isRegionCode(record.region)
    ? { ...sheet, region: record.region }
    : sheet;
  const viewpoints = parseViewpoints(record.viewpoints);
  if (viewpoints.length > 0) meta.viewpoints = viewpoints;
  const brief = parseProjectBrief(record.brief);
  if (brief) meta.brief = brief;
  if (isEarthyBuildingColor(record.buildingColor)) meta.buildingColor = record.buildingColor;
  return meta;
}

/** Region stored on a project, falling back to the default when absent or unknown. */
export function projectRegion(meta: unknown): RegionCode {
  return parseProjectMeta(meta)?.region ?? DEFAULT_REGION;
}
