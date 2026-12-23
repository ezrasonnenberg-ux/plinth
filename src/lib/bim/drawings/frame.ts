import type { Pt, Prim, Sheet, SheetMeta } from "./types";
import { INK, PAPER, SHEET_H, SHEET_W, line, polygon, rect, text } from "./types";
import { fitText, wrapText } from "./paper";
import { scaleDenominator } from "./view";

/**
 * Paper frame and title block. Every sheet shares the same A3 sheet, border
 * and 70 mm title block, so a multi-page print reads as one drawing set.
 */

export const TB_X = SHEET_W - 10 - 70; // 340
export const TB_W = 70;
const TB_R = TB_X + TB_W; // 410

function tbRow(
  y: number,
  label: string,
  value: string,
  opts: { size?: number; bold?: boolean; right?: boolean } = {},
): Prim[] {
  const out: Prim[] = [];
  const x = opts.right ? TB_X + 38 : TB_X + 4;
  // bold Helvetica runs ~8% wider than the average advance – keep it clear of the column rule
  const w = (opts.right ? 28 : 32) * (opts.bold ? 0.85 : 1);
  out.push(text([x, y], label, { size: 1.6, role: "muted" }));
  if (value) {
    const size = opts.size ?? 3;
    // long values wrap onto a second line rather than running into the column rule
    wrapText(value, w, size, 2).forEach((line, i) => {
      out.push(
        text([x, y + 6 + i * size * 1.5], fitText(line, w, size), {
          size,
          bold: opts.bold ?? false,
          role: "ink",
        }),
      );
    });
  }
  return out;
}

/** Small north arrow for plan sheets. */
export function northArrow(c: Pt): Prim[] {
  return [
    { kind: "circle", c, r: 5.2, fill: PAPER, role: "muted", width: 0.25 },
    polygon([c, [c[0] + 1.5, c[1] + 2.6], [c[0], c[1] + 1.4], [c[0] - 1.5, c[1] + 2.6]], {
      fill: INK,
      color: "none",
    }),
    line([c[0], c[1] - 3.6], [c[0], c[1] + 1.4], { role: "ink", width: 0.35 }),
    text([c[0], c[1] - 6.2], "N", { size: 2.3, bold: true, anchor: "middle" }),
  ];
}

function scaleBarPrims(denom: number | null): Prim[] {
  if (!denom) {
    return [text([TB_X + 4, 260], "Not to scale", { size: 2.3, role: "dim" })];
  }
  let barM = 0;
  for (const m of [10, 5, 2, 1, 0.5]) {
    if ((m * 1000) / denom <= 56) {
      barM = m;
      break;
    }
  }
  if (!barM) {
    return [text([TB_X + 4, 260], `1:${denom}`, { size: 2.3, role: "dim" })];
  }
  const w = (barM * 1000) / denom;
  const x = TB_X + 4;
  const y = 253;
  const h = 1.7;
  const out: Prim[] = [
    text([x, 250.5], "SCALE BAR", { size: 1.6, role: "muted" }),
    rect(x, y, w / 2, h, { fill: INK, role: "ink", width: 0.2 }),
    rect(x + w / 2, y, w / 2, h, { fill: PAPER, role: "ink", width: 0.2 }),
    text([x, y + h + 3], "0", { size: 1.8, role: "muted" }),
    text([x + w, y + h + 3], `${barM} m`, { size: 1.8, role: "muted", anchor: "end" }),
  ];
  if (w >= 30) {
    out.push(
      line([x + w / 2, y], [x + w / 2, y + h], { role: "ink", width: 0.2 }),
      text([x + w / 2, y + h + 3], `${barM / 2}`, { size: 1.8, role: "muted", anchor: "middle" }),
    );
  }
  return out;
}

/** Border + title block + drawing-area footer note. Content prims are added by the sheet builder. */
export function sheetFrame(sheet: Sheet, meta: SheetMeta, index: number, total: number): Prim[] {
  const out: Prim[] = [];
  const W = sheet.width || SHEET_W;
  const H = sheet.height || SHEET_H;

  // page border
  out.push(rect(10, 10, W - 20, H - 20, { width: 0.5, role: "ink" }));

  // title block shell
  out.push(rect(TB_X, 10, TB_W, H - 20, { fill: PAPER, role: "ink", width: 0.4 }));
  for (const y of [28, 58, 80, 104, 122, 140, 158, 196, 246, 268]) {
    out.push(line([TB_X, y], [TB_R, y], { role: "line", width: 0.25 }));
  }
  out.push(line([TB_X + 35, 104], [TB_X + 35, 140], { role: "line", width: 0.25 }));

  // brand
  out.push(
    rect(TB_X + 4, 14.5, 7, 7, { fill: INK, color: "none", radius: 1.2 }),
    text([TB_X + 7.5, 19.6], "P", { size: 4.4, bold: true, color: PAPER, anchor: "middle" }),
    text([TB_X + 13.5, 18.8], "PLINTH", { size: 3.4, bold: true }),
    text([TB_X + 13.5, 22.8], "Architectural drawing set", { size: 1.8, role: "muted" }),
  );

  // project
  out.push(text([TB_X + 4, 33], "PROJECT", { size: 1.6, role: "muted" }));
  wrapText(meta.projectName || "Untitled project", 62, 3.2, 2).forEach((l, i) => {
    out.push(text([TB_X + 4, 38.6 + i * 4.4], l, { size: 3.2, bold: true }));
  });
  out.push(
    text([TB_X + 4, 53.5], `No. ${meta.projectNumber || "—"}`, { size: 2.2, role: "dim" }),
    text([TB_R - 4, 53.5], `Rev ${meta.revision || "—"}`, {
      size: 2.5,
      bold: true,
      role: "tag",
      anchor: "end",
    }),
  );

  // sheet title
  out.push(text([TB_X + 4, 63], "SHEET TITLE", { size: 1.6, role: "muted" }));
  wrapText(sheet.title, 62, 3.8, 2).forEach((l, i) => {
    out.push(text([TB_X + 4, 69.4 + i * 5.4], l, { size: 3.8, bold: true }));
  });

  // sheet number
  out.push(
    text([TB_X + 4, 85.5], "SHEET NUMBER", { size: 1.6, role: "muted" }),
    text([TB_X + 4, 98], sheet.number, { size: 8.2, bold: true }),
    text([TB_R - 4, 98], `${index + 1} of ${total}`, { size: 2.3, role: "muted", anchor: "end" }),
  );

  // scale + date
  out.push(...tbRow(109, "SCALE", sheet.scale, { size: 2.8 }));
  out.push(...tbRow(109, "DATE", meta.issueDate, { size: 2.5, right: true }));

  // status + revision
  out.push(...tbRow(127, "STATUS", meta.status, { size: 2.8, bold: true }));
  out.push(...tbRow(127, "REVISION", meta.revision, { size: 3.6, bold: true, right: true }));

  // issued by
  out.push(...tbRow(145, "ISSUED BY", meta.author || "—", { size: 2.8 }));

  // issue note
  out.push(text([TB_X + 4, 163.5], "ISSUE NOTE", { size: 1.6, role: "muted" }));
  wrapText(meta.revisionNote || "—", 62, 2.3, 5).forEach((l, i) => {
    out.push(text([TB_X + 4, 169 + i * 4], l, { size: 2.3, role: "dim" }));
  });

  // notes
  out.push(
    text([TB_X + 4, 202], "NOTES", { size: 1.6, role: "muted" }),
    text([TB_X + 4, 209], "Generated from the live BIM model.", { size: 2.1, role: "dim" }),
    text([TB_X + 4, 213.5], "Do not scale from this drawing.", { size: 2.1, role: "dim" }),
    text([TB_X + 4, 218], "Written dimensions are in metres.", { size: 2.1, role: "dim" }),
    text([TB_X + 4, 222.5], "Model edits update every sheet.", { size: 2.1, role: "dim" }),
  );

  // scale bar
  out.push(...scaleBarPrims(scaleDenominator(sheet.scale)));

  // footer
  out.push(
    text([TB_X + 4, 278.5], "Plinth · A3 sheet", { size: 1.7, role: "muted" }),
    text([TB_R - 4, 278.5], `Sheet ${sheet.number}`, {
      size: 1.9,
      bold: true,
      role: "dim",
      anchor: "end",
    }),
  );

  if (sheet.note) {
    out.push(text([12, 284], fitText(sheet.note, 324, 1.9), { size: 1.9, role: "dim" }));
  }

  return out;
}
