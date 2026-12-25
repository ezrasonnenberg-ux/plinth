import type { BimModel } from "../types";
import { summarize } from "../quantities";
import { drawPlan } from "./plan";
import { fitText, wrapText } from "./paper";
import { DRAW_AREA, line, rect, text, type Prim, type SheetKind, type SheetMeta } from "./types";
import type { Region } from "./view";

/** Cover sheet (G-001): issued-set title, key plan and the drawing index. */

export interface IndexRow {
  number: string;
  title: string;
  scale: string;
  kind: SheetKind;
}

export const KIND_LABEL: Record<SheetKind, string> = {
  cover: "Cover & index",
  plan: "Floor plan",
  section: "Section",
  elevation: "Elevation",
  schedule: "Schedule",
  services: "Service plan",
};

export function sheetMix(rows: IndexRow[]): string {
  const order: SheetKind[] = ["cover", "plan", "section", "elevation", "schedule", "services"];
  const parts: string[] = [];
  for (const k of order) {
    const n = rows.filter((r) => r.kind === k).length;
    if (!n) continue;
    parts.push(`${n} ${KIND_LABEL[k].toLowerCase()}${n === 1 ? "" : "s"}`);
  }
  return `${rows.length} sheets: ${parts.join(", ")}`;
}

function summaryOne(s: ReturnType<typeof summarize>): string {
  const parts = [`${s.walls} walls`, `${s.columns} columns`];
  if (s.members) parts.push(`${s.members} beams`);
  if (s.components) parts.push(`${s.components} joints`);
  parts.push(`${s.doors} doors`, `${s.windows} windows`);
  return parts.join(" · ");
}

function summaryTwo(s: ReturnType<typeof summarize>): string {
  return `${s.wallArea.toFixed(1)} m² net wall area · ${s.slabArea.toFixed(1)} m² floor · ${s.roofs} roofs`;
}

function indexTable(rows: IndexRow[], x: number, y: number, w: number, region: Region): Prim[] {
  const out: Prim[] = [];
  out.push(
    text([x, y], "DRAWING INDEX", { size: 3.6, bold: true, role: "ink" }),
    line([x, y + 2.6], [x + w, y + 2.6], { role: "ink", width: 0.45 }),
  );
  const top = y + 6;
  const noW = 22;
  const scaleW = 22;
  const titleW = w - noW - scaleW;
  const avail = region.y + region.h - 8 - top;
  const headH = 6.4;
  let rowH = 5.6;
  let shown = rows.length;
  if (headH + shown * rowH > avail) {
    rowH = Math.max(3.8, (avail - headH) / shown);
    shown = Math.min(shown, Math.max(0, Math.floor((avail - headH) / rowH)));
  }

  out.push(rect(x, top, w, headH, { fill: "#f1eee7", role: "muted", width: 0.25 }));
  out.push(
    text([x + 2, top + 4.3], "NO.", { size: 1.9, bold: true, role: "dim" }),
    text([x + noW + 2, top + 4.3], "SHEET TITLE", { size: 1.9, bold: true, role: "dim" }),
    text([x + noW + titleW + 2, top + 4.3], "SCALE", { size: 1.9, bold: true, role: "dim" }),
  );

  const size = Math.min(2.4, Math.max(1.9, rowH * 0.46));
  let ry = top + headH;
  for (let i = 0; i < shown; i++) {
    const r = rows[i];
    const base = ry + rowH * 0.72;
    out.push(
      text([x + 2, base], r.number, { size, bold: true, role: "ink" }),
      text([x + noW + 2, base], fitText(r.title, titleW - 4, size), { size, role: "ink" }),
      text([x + w - 2, base], r.scale, { size: size - 0.2, role: "dim", anchor: "end" }),
      line([x, ry + rowH], [x + w, ry + rowH], { role: "muted", width: 0.16 }),
    );
    ry += rowH;
  }
  out.push(
    rect(x, top, w, ry - top, { role: "muted", width: 0.28 }),
    line([x + noW, top], [x + noW, ry], { role: "muted", width: 0.16 }),
    line([x + noW + titleW, top], [x + noW + titleW, ry], { role: "muted", width: 0.16 }),
  );
  if (shown < rows.length) {
    out.push(
      text([x, ry + 4], `+ ${rows.length - shown} further sheets not listed here`, {
        size: 1.9,
        role: "dim",
      }),
    );
  }
  return out;
}

export function coverPrims(
  model: BimModel,
  meta: SheetMeta,
  rows: IndexRow[],
  region: Region = DRAW_AREA,
  /** Stated building-regulations basis, printed under the issue information. */
  basis?: string,
): Prim[] {
  const out: Prim[] = [];
  const x0 = region.x + 6;
  const colW = 126;
  const rightX = x0 + colW + 10;
  const rightW = region.x + region.w - 4 - rightX;
  const bottom = region.y + region.h - 4;

  // ---- set title
  out.push(
    text([x0, region.y + 6], `ISSUED DRAWING SET · REVISION ${meta.revision || "—"}`, {
      size: 2.3,
      bold: true,
      role: "tag",
    }),
  );
  let y = region.y + 17;
  for (const l of wrapText(meta.projectName || "Untitled project", colW, 6.6, 2)) {
    out.push(text([x0, y], l, { size: 6.6, bold: true, role: "ink" }));
    y += 7.8;
  }
  out.push(line([x0, y - 2.4], [x0 + colW, y - 2.4], { role: "ink", width: 0.5 }));
  y += 2.6;
  const metaLine = [
    meta.projectNumber ? `No. ${meta.projectNumber}` : null,
    meta.status,
    `issued ${meta.issueDate}`,
    meta.author ? `by ${meta.author}` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  out.push(text([x0, y], fitText(metaLine, colW, 2.5), { size: 2.5, role: "dim" }));
  y += 4.6;
  const noteLines = wrapText(meta.revisionNote || "", colW, 2.2, 2);
  for (const l of noteLines) {
    out.push(text([x0, y], l, { size: 2.2, role: "dim" }));
    y += 3.4;
  }
  if (basis) {
    for (const l of wrapText(`Building regulations · ${basis}`, colW, 2, 2)) {
      out.push(text([x0, y], l, { size: 2, role: "muted" }));
      y += 3.2;
    }
  }

  // ---- key plan (pale ground-floor plan)
  const ground = model.levels[0];
  if (ground) {
    const kpY = y + 4.5;
    // space reserved below the plan for its caption plus the two summary lines
    const kpH = Math.min(160, Math.max(48, bottom - 34 - kpY));
    const kp: Region = { x: x0, y: kpY, w: colW, h: kpH };
    const plan = drawPlan(model, ground, { light: true, region: kp, north: true, pad: 13 });
    out.push(rect(kp.x - 2, kp.y - 2, kp.w + 4, kp.h + 4, { role: "muted", width: 0.25 }));
    out.push(...plan.prims);
    out.push(
      text([x0, kpY + kpH + 5], `KEY PLAN — ${ground.name} · ${plan.view.label}`, {
        size: 2.4,
        bold: true,
        role: "ink",
      }),
      text([x0, kpY + kpH + 9], "Ground floor outline, for orientation only.", {
        size: 2,
        role: "muted",
      }),
    );
  }

  // ---- set contents + model summary (kept clear of the key plan caption)
  const s = summarize(model);
  out.push(
    text([x0, bottom - 12], fitText(summaryOne(s), colW, 2.2), { size: 2.2, role: "muted" }),
    text([x0, bottom - 8], fitText(summaryTwo(s), colW, 2.2), { size: 2.2, role: "muted" }),
    text([x0, bottom - 4], sheetMix(rows), { size: 2.2, role: "dim" }),
  );

  // ---- drawing index
  out.push(...indexTable(rows, rightX, region.y + 6, rightW, region));
  return out;
}
