import type { BimModel, Level } from "../types";
import {
  isColumn,
  isComponent,
  isDevice,
  isMember,
  isRoof,
  isRun,
  isSlab,
  isWall,
} from "../types";
import { regionOf, type RegionCode } from "@/lib/code/jurisdictions";
import { buildSchedules } from "../quantities";
import { coverPrims, type IndexRow } from "./cover";
import { ELEVATION_SIDES, drawElevation } from "./elevation";
import { levelHasFabric, modelBounds } from "./footprint";
import { sheetFrame } from "./frame";
import { drawPlan, type SectionMarker } from "./plan";
import { scheduleTablePrims } from "./schedules";
import { drawOrtho, type OrthoSpec } from "./section";
import { drawServices } from "./services";
import { primsToSvg } from "./svg";
import {
  DRAW_AREA,
  SHEET_H,
  SHEET_W,
  normalizeSheetMeta,
  text,
  type Prim,
  type Sheet,
  type SheetKind,
  type SheetMeta,
  type SheetSet,
} from "./types";

/**
 * Assemble the issued drawing set: cover & index, floor plans, sections,
 * elevations, schedules and service plans. Every sheet is regenerated from the
 * live model, so an edit in the editor immediately changes every sheet that
 * shows it.
 */

export interface SheetSetOptions {
  /** Date used when the metadata carries no issue date. */
  today?: Date;
  /** Building-regulations region; printed on the cover as the stated basis. */
  region?: RegionCode;
}

/** Section planes: two cuts through the middle of the footprint. */
export interface SectionPlan {
  id: string;
  title: string;
  spec: OrthoSpec;
  note: string;
}

export function sectionsOf(model: BimModel): SectionPlan[] {
  const b = modelBounds(model);
  const zMid = Number(((b.z0 + b.z1) / 2).toFixed(2));
  const xMid = Number(((b.x0 + b.x1) / 2).toFixed(2));
  return [
    {
      id: "A",
      title: "Section A-A",
      spec: { axis: "x", look: -1, at: zMid },
      note: `Cut plane z = ${zMid.toFixed(2)} m, looking north.`,
    },
    {
      id: "B",
      title: "Section B-B",
      spec: { axis: "z", look: -1, at: xMid },
      note: `Cut plane x = ${xMid.toFixed(2)} m, looking west.`,
    },
  ];
}

export function sectionMarkers(sections: SectionPlan[], numbers: string[]): SectionMarker[] {
  return sections.map((s, i) => ({
    id: s.id,
    sheetNumber: numbers[i] ?? "",
    axis: s.spec.axis,
    at: s.spec.at,
    look: s.spec.look,
  }));
}

function caption(label: string, scaleLabel: string): Prim {
  return text([DRAW_AREA.x + DRAW_AREA.w / 2, DRAW_AREA.y + DRAW_AREA.h - 4.5], `${label}  ·  ${scaleLabel}`, {
    size: 3.2,
    bold: true,
    role: "ink",
    anchor: "middle",
  });
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Levels that get a plan sheet: any level carrying fabric, always at least the first. */
export function planLevels(model: BimModel): Level[] {
  const withFabric = model.levels.filter((l) => levelHasFabric(model, l.id));
  if (withFabric.length) return withFabric;
  return model.levels.slice(0, 1);
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * A level that carries nothing but roofs is a roof plan rather than a floor
 * plan, and gets its own title and note.
 */
function roofOnlyLevel(model: BimModel, level: Level): boolean {
  const onLevel = model.elements.filter((e) => e.levelId === level.id);
  return (
    onLevel.some(isRoof) &&
    !onLevel.some(
      (e) => isWall(e) || isSlab(e) || isColumn(e) || isMember(e) || isComponent(e),
    )
  );
}

/** Sheet title for a level plan: "Roof plan", or "<level> floor plan". */
function planTitle(model: BimModel, level: Level): string {
  return roofOnlyLevel(model, level) ? `${level.name} plan` : `${level.name} floor plan`;
}

/**
 * A compact preview of the model's first floor plan: the same vector linework
 * the drawing sheets use, cropped tightly around the building in a 4:3 frame
 * and scaled so it reads at thumbnail size. Used by the home-page template
 * gallery – no image assets, every thumbnail is generated from the model.
 */
export function planPreviewSvg(model: BimModel): string {
  const level = planLevels(model)[0];
  if (!level) return "";
  const drawing = drawPlan(model, level, { north: false });
  const { x0, x1, z0, z1 } = drawing.bounds;
  const corners = [
    drawing.view.plan(x0, z0),
    drawing.view.plan(x1, z0),
    drawing.view.plan(x1, z1),
    drawing.view.plan(x0, z1),
  ];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const pad = 30;
  let minX = Math.min(...xs) - pad;
  let maxX = Math.max(...xs) + pad;
  let minY = Math.min(...ys) - pad;
  let maxY = Math.max(...ys) + pad;

  // Widen the shorter side to a 4:3 crop so every thumbnail frames alike.
  const aspect = 4 / 3;
  if (maxX - minX < (maxY - minY) * aspect) {
    const w = (maxY - minY) * aspect;
    const cx = (minX + maxX) / 2;
    minX = cx - w / 2;
    maxX = cx + w / 2;
  } else {
    const h = (maxX - minX) / aspect;
    const cy = (minY + maxY) / 2;
    minY = cy - h / 2;
    maxY = cy + h / 2;
  }

  // Stay inside the drawable sheet area: clamp the crop size, then centre it.
  const w = Math.min(maxX - minX, DRAW_AREA.w);
  const h = Math.min(maxY - minY, DRAW_AREA.h);
  const cx = Math.min(
    Math.max((minX + maxX) / 2, DRAW_AREA.x + w / 2),
    DRAW_AREA.x + DRAW_AREA.w - w / 2,
  );
  const cy = Math.min(
    Math.max((minY + maxY) / 2, DRAW_AREA.y + h / 2),
    DRAW_AREA.y + DRAW_AREA.h - h / 2,
  );

  // Sheet hairlines nearly vanish at thumbnail scale, so fatten every stroke uniformly.
  const body = primsToSvg(drawing.prims).replace(
    /stroke-width="([\d.]+)"/g,
    (_, n: string) => `stroke-width="${r2(Number(n) * 2.2)}"`,
  );
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r2(cx - w / 2)} ${r2(cy - h / 2)} ${r2(w)} ${r2(h)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">` +
    `${body}</svg>`
  );
}

function makeSheet(
  number: string,
  title: string,
  kind: SheetKind,
  scale: string,
  prims: Prim[],
  extra: { note?: string; levelId?: string } = {},
): Sheet {
  return {
    id: number,
    number,
    title,
    kind,
    scale,
    width: SHEET_W,
    height: SHEET_H,
    prims,
    note: extra.note,
    levelId: extra.levelId,
  };
}

export function buildSheetSet(
  model: BimModel,
  metaIn?: Partial<SheetMeta> | null,
  opts: SheetSetOptions = {},
): SheetSet {
  const meta = normalizeSheetMeta(metaIn, metaIn?.projectName ?? "Untitled project", opts.today);
  const sheets: Sheet[] = [];

  const levels = planLevels(model);
  const sections = sectionsOf(model);
  const sectionNumbers = sections.map((_, i) => `A-${201 + i}`);
  const markers = sectionMarkers(sections, sectionNumbers);
  const hasFabric = levels.some((l) => levelHasFabric(model, l.id));

  // ---- floor plans (A-101 …); a roofs-only level becomes a roof plan
  levels.forEach((level, i) => {
    const title = planTitle(model, level);
    const drawing = drawPlan(model, level, { markers: hasFabric ? markers : undefined });
    const prims: Prim[] = [...drawing.prims, caption(title, drawing.view.label)];
    sheets.push(
      makeSheet(`A-${101 + i}`, title, "plan", drawing.view.label, prims, {
        levelId: level.id,
        note: roofOnlyLevel(model, level)
          ? "Dashed outline is the eave overhang; all dimensions in metres."
          : "Wall tags show wall type; all dimensions in metres.",
      }),
    );
  });

  // ---- sections (A-201 …)
  sections.forEach((sec, i) => {
    const d = drawOrtho(model, sec.spec);
    sheets.push(
      makeSheet(
        `A-${201 + i}`,
        sec.title,
        "section",
        d.view.label,
        [...d.prims, caption(sec.title, d.view.label)],
        { note: `${sec.note} Cut elements shown with poche fill.` },
      ),
    );
  });

  // ---- exterior elevations (A-301 …)
  ELEVATION_SIDES.forEach((e, i) => {
    const d = drawElevation(model, e.side);
    sheets.push(
      makeSheet(`A-${301 + i}`, e.title, "elevation", d.view.label, d.prims, {
        note: "Elevation from the live model; nearest fabric drawn over that behind it.",
      }),
    );
  });

  // ---- schedules (A-401 …)
  buildSchedules(model).forEach((table, i) => {
    const { prims } = scheduleTablePrims(table, DRAW_AREA);
    sheets.push(
      makeSheet(`A-${401 + i}`, table.title, "schedule", "NTS", prims, {
        note: `Take-off from ${model.levels.length} level(s); values recomputed from the model.`,
      }),
    );
  });

  // ---- service plans (A-501 …): only the levels that actually carry services
  const serviceLevels = levels.filter((level) =>
    model.elements.some((e) => e.levelId === level.id && (isDevice(e) || isRun(e))),
  );
  if (serviceLevels.length > 0) {
    serviceLevels.forEach((level, i) => {
      const bg = drawPlan(model, level, { light: true, region: DRAW_AREA, north: true, pad: 22 });
      const layer = drawServices(model, level, bg.view, { region: DRAW_AREA });
      sheets.push(
        makeSheet(
          `A-${501 + i}`,
          `${level.name} services plan`,
          "services",
          bg.view.label,
          [...bg.prims, ...layer.prims, caption(`${level.name} services`, bg.view.label)],
          {
            levelId: level.id,
            note: "Pale background is the architectural plan; runs shown at their modelled elevation.",
          },
        ),
      );
    });
  }

  // ---- cover & index (G-001), listed first
  const rows: IndexRow[] = [
    { number: "G-001", title: "Cover & drawing index", scale: "—", kind: "cover" },
    ...sheets.map((s) => ({ number: s.number, title: s.title, scale: s.scale, kind: s.kind })),
  ];
  const cover = makeSheet(
    "G-001",
    "Cover & drawing index",
    "cover",
    "—",
    coverPrims(model, meta, rows, DRAW_AREA, opts.region ? regionOf(opts.region).basis : undefined),
    { note: "Key plan, drawing index and issue information for the whole set." },
  );

  const all = [cover, ...sheets];
  all.forEach((s, i) => {
    s.prims.push(...sheetFrame(s, meta, i, all.length));
  });
  return { meta, sheets: all };
}

