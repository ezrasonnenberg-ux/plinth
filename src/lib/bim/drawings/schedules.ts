import type { ScheduleTable } from "../quantities";
import { textWidth } from "./paper";
import { DRAW_AREA, POCHE, line, rect, text, type Prim } from "./types";
import type { Region } from "./view";

/**
 * Schedule sheets: the quantity tables from `buildSchedules` laid out as paper
 * primitives, so a schedule prints and exports with the same frame as every
 * other sheet. Rows that do not fit are truncated with a pointer to the CSV.
 */

const PADX = 1.8;

function isNumeric(s: string): boolean {
  return s.length > 0 && /^[\d.,\s×()%+-]+\s*(m²|m³|m)?$/.test(s);
}

export interface ScheduleLayout {
  prims: Prim[];
  /** Rows printed / rows in the table. */
  shown: number;
  total: number;
}

export function scheduleTablePrims(
  table: ScheduleTable,
  region: Region = DRAW_AREA,
): ScheduleLayout {
  const out: Prim[] = [];
  const x0 = region.x + 4;
  const w = region.w - 8;
  const cols = table.headers.length;
  out.push(
    text([x0, region.y + 11], table.title, { size: 4.4, bold: true, role: "ink" }),
    line([x0, region.y + 13.5], [x0 + w, region.y + 13.5], { role: "ink", width: 0.5 }),
    text([x0, region.y + 18], `${table.rows.length} rows · quantities read from the live model`, {
      size: 2,
      role: "muted",
    }),
  );
  if (!cols) return { prims: out, shown: 0, total: 0 };

  const headSize = 2.3;
  const cellSize = 2.4;
  const weights = table.headers.map((h, i) => {
    let m = textWidth(h, headSize);
    for (const r of table.rows) m = Math.max(m, textWidth(r[i] ?? "", cellSize));
    if (table.footer) m = Math.max(m, textWidth(table.footer[i] ?? "", cellSize));
    return m + PADX * 2;
  });
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  const widths = weights.map((v) => (v / totalW) * w);
  const colX = widths.map((_, i) => x0 + widths.slice(0, i).reduce((a, b) => a + b, 0));

  const top = region.y + 24;
  const avail = region.y + region.h - 6 - top;
  const foot = table.footer ? 1 : 0;
  let rowH = 6.4;
  let size = cellSize;
  const total = table.rows.length;
  let shown = total;
  if ((shown + foot) * rowH > avail) {
    rowH = Math.max(4.2, avail / (shown + foot));
    size = Math.max(1.9, Math.min(cellSize, rowH * 0.42));
    if ((shown + foot) * rowH > avail) {
      shown = Math.max(0, Math.floor(avail / rowH) - foot);
      size = Math.max(1.9, Math.min(cellSize, rowH * 0.42));
    }
  }
  const headH = Math.max(rowH, 7);

  // header band
  out.push(rect(x0, top, w, headH, { fill: POCHE, role: "ink", width: 0.35 }));
  table.headers.forEach((h, i) => {
    const numeric = table.rows.every((r) => !r[i] || isNumeric(r[i]))
      && (table.footer ? !table.footer[i] || isNumeric(table.footer[i]) : true);
    out.push(
      text([numeric ? colX[i] + widths[i] - PADX : colX[i] + PADX, top + headH * 0.68], h, {
        size: headSize,
        bold: true,
        role: "ink",
        anchor: numeric ? "end" : "start",
      }),
    );
  });

  const drawRow = (y: number, cells: string[], bold: boolean) => {
    table.headers.forEach((_, i) => {
      const v = cells[i] ?? "";
      if (!v) return;
      const anchor = isNumeric(v) ? "end" : "start";
      out.push(
        text([anchor === "end" ? colX[i] + widths[i] - PADX : colX[i] + PADX, y + rowH * 0.68], v, {
          size,
          bold,
          role: "ink",
          anchor,
        }),
      );
    });
  };

  let y = top + headH;
  for (let r = 0; r < shown; r++) {
    drawRow(y, table.rows[r], false);
    y += rowH;
    out.push(line([x0, y], [x0 + w, y], { role: "muted", width: 0.18 }));
  }
  if (table.footer) {
    out.push(line([x0, y], [x0 + w, y], { role: "ink", width: 0.5 }));
    drawRow(y, table.footer, true);
    y += rowH;
  }

  // table outline + column separators
  const tableH = y - top;
  out.push(rect(x0, top, w, tableH, { role: "ink", width: 0.4 }));
  for (let i = 1; i < cols; i++) {
    out.push(line([colX[i], top], [colX[i], top + tableH], { role: "muted", width: 0.18 }));
  }

  if (shown < total) {
    out.push(
      text(
        [x0, Math.min(y + 5, region.y + region.h - 2)],
        `${total - shown} further rows omitted here — use the schedule CSV export for the full take-off.`,
        { size: 2, role: "dim" },
      ),
    );
  }
  return { prims: out, shown, total };
}
