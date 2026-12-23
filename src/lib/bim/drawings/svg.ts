import {
  PALETTE,
  SHEET_H,
  SHEET_W,
  type Prim,
  type Pt,
  type Role,
  type Sheet,
  type SheetSet,
} from "./types";

/**
 * Renderers: attributes → SVG, a whole set → one self-contained multi-page
 * HTML file (for the browser's print dialog) or a DXF R12 file for CAD.
 * Everything is generated as text; nothing here touches the DOM.
 */

const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

function num(v: number): string {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
}

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function strokeAttrs(p: { role?: Role; color?: string; width?: number; dash?: string }): string {
  if (p.color === "none") return ` stroke="none"`;
  const c = p.color ?? PALETTE[p.role ?? "ink"];
  const w = p.width ?? 0.25;
  return (
    ` stroke="${c}" stroke-width="${num(w)}" stroke-linecap="round" stroke-linejoin="round"` +
    (p.dash ? ` stroke-dasharray="${p.dash}"` : "")
  );
}

const fillAttr = (c?: string) => ` fill="${c ?? "none"}"`;

export function primToSvg(p: Prim): string {
  switch (p.kind) {
    case "line":
      return `<line x1="${num(p.a[0])}" y1="${num(p.a[1])}" x2="${num(p.b[0])}" y2="${num(p.b[1])}"${strokeAttrs(p)}/>`;
    case "polyline": {
      const pts = p.pts.map((q) => `${num(q[0])},${num(q[1])}`).join(" ");
      if (p.closed) {
        return `<polygon points="${pts}"${fillAttr(p.fill)}${strokeAttrs(p)}/>`;
      }
      return `<polyline points="${pts}"${fillAttr(p.fill)}${strokeAttrs(p)}/>`;
    }
    case "rect":
      return (
        `<rect x="${num(p.x)}" y="${num(p.y)}" width="${num(p.w)}" height="${num(p.h)}"` +
        (p.radius ? ` rx="${num(p.radius)}" ry="${num(p.radius)}"` : "") +
        `${fillAttr(p.fill)}${strokeAttrs(p)}/>`
      );
    case "circle":
      return `<circle cx="${num(p.c[0])}" cy="${num(p.c[1])}" r="${num(p.r)}"${fillAttr(p.fill)}${strokeAttrs(p)}/>`;
    case "path":
      return `<path d="${esc(p.d)}"${fillAttr(p.fill)}${strokeAttrs(p)}/>`;
    case "text": {
      const size = (p.size ?? 2.5) / 0.72;
      const anchor = p.anchor && p.anchor !== "start" ? ` text-anchor="${p.anchor}"` : "";
      const weight = p.bold ? ` font-weight="700"` : "";
      const col = p.color ?? PALETTE[p.role ?? "ink"];
      const attrs = `font-family="${FONT}" font-size="${num(size)}" fill="${col}"${anchor}${weight}`;
      if (p.rotate || p.dy) {
        const tr =
          `translate(${num(p.p[0])} ${num(p.p[1])})` + (p.rotate ? ` rotate(${num(p.rotate)})` : "");
        return `<text transform="${tr}" x="0" y="${num(p.dy ?? 0)}" ${attrs}>${esc(p.text)}</text>`;
      }
      return `<text x="${num(p.p[0])}" y="${num(p.p[1])}" ${attrs}>${esc(p.text)}</text>`;
    }
  }
}

export function primsToSvg(prims: Prim[]): string {
  return prims.map(primToSvg).join("\n");
}

/** Inner markup of a sheet (no outer `<svg>`), for embedding in the set HTML. */
export function sheetSvgBody(sheet: Sheet): string {
  return primsToSvg(sheet.prims);
}

/** A single sheet as a standalone SVG document (A3 landscape, true millimetres). */
export function sheetSvg(sheet: Sheet): string {
  const W = sheet.width || SHEET_W;
  const H = sheet.height || SHEET_H;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">\n` +
    `<rect width="${W}" height="${H}" fill="#ffffff"/>\n` +
    `${primsToSvg(sheet.prims)}\n</svg>\n`
  );
}

/**
 * The whole set as one self-contained HTML file: each sheet is a 420 × 297 mm
 * page, so the browser prints the set as a multi-page A3 document.
 */
export function setToHtml(set: SheetSet, title?: string): string {
  const name = title || set.meta.projectName || "Drawing set";
  const pages = set.sheets
    .map((s) => {
      const W = s.width || SHEET_W;
      const H = s.height || SHEET_H;
      return (
        `<section class="sheet" data-sheet="${esc(s.number)}">\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">\n` +
        `<rect width="${W}" height="${H}" fill="#ffffff"/>\n` +
        `${sheetSvgBody(s)}\n</svg>\n</section>`
      );
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(name)} — drawing set (${set.sheets.length} sheets)</title>
<style>
  @page { size: 420mm 297mm; margin: 0; }
  html, body { margin: 0; padding: 0; }
  body { background: #5b6470; font: 12px/1.4 ${FONT}; }
  .bar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: baseline;
         padding: 10px 16px; background: #16181d; color: #e6e8ec; }
  .bar b { font-size: 13px; }
  .bar span { color: #9aa3af; }
  .sheet { width: 420mm; height: 297mm; background: #fff; margin: 8mm auto; overflow: hidden;
           box-shadow: 0 2px 14px rgba(0,0,0,.35); break-after: page; page-break-after: always; }
  .sheet:last-of-type { break-after: auto; page-break-after: auto; }
  .sheet svg { display: block; width: 420mm; height: 297mm; }
  @media print {
    body { background: #fff; }
    .bar { display: none; }
    .sheet { margin: 0; box-shadow: none; }
  }
</style>
</head>
<body>
<div class="bar"><b>${esc(name)}</b><span>Rev ${esc(set.meta.revision)} · ${esc(set.meta.status)} · ${esc(set.meta.issueDate)}</span><span>${set.sheets.length} sheets — print to A3 landscape, 100% scale</span></div>
${pages}
</body>
</html>
`;
}

// ------------------------------------------------------------------ DXF R12

/**
 * DXF R12 exports the sheet linework (lines, polylines, rectangles, circles
 * and single-line text; poche and paper fills are not represented — CAD
 * readers draw the outlines, which is what a consultant needs from us). One
 * layer per sheet, sheets laid out side by side on a grid. DXF coordinates
 * are y-up millimetres, so sheet y is negated.
 */

function sheetEntities(sheet: Sheet, layer: string, ox: number, oy: number): string[] {
  const out: string[] = [];
  const X = (x: number) => num(x + ox);
  const Y = (y: number) => num(oy - y);
  const seg = (a: Pt, b: Pt) => {
    out.push(
      "0", "LINE", "8", layer,
      "10", X(a[0]), "20", Y(a[1]), "30", "0",
      "11", X(b[0]), "21", Y(b[1]), "31", "0",
    );
  };

  for (const p of sheet.prims) {
    switch (p.kind) {
      case "line":
        seg(p.a, p.b);
        break;
      case "polyline": {
        const pts = p.closed ? [...p.pts, p.pts[0]] : p.pts;
        for (let i = 0; i + 1 < pts.length; i++) seg(pts[i], pts[i + 1]);
        break;
      }
      case "rect": {
        const c: Pt[] = [
          [p.x, p.y],
          [p.x + p.w, p.y],
          [p.x + p.w, p.y + p.h],
          [p.x, p.y + p.h],
        ];
        for (let i = 0; i < 4; i++) seg(c[i], c[(i + 1) % 4]);
        break;
      }
      case "circle":
        out.push(
          "0", "CIRCLE", "8", layer,
          "10", X(p.c[0]), "20", Y(p.c[1]), "30", "0",
          "40", num(p.r),
        );
        break;
      case "path":
        break;
      case "text": {
        const rot = p.rotate ?? 0;
        const dy = p.dy ?? 0;
        const r = (rot * Math.PI) / 180;
        // `dy` is a baseline shift in the text's own frame
        const px = p.p[0] - Math.sin(r) * dy;
        const py = p.p[1] + Math.cos(r) * dy;
        const halign = p.anchor === "middle" ? 1 : p.anchor === "end" ? 2 : 0;
        out.push(
          "0", "TEXT", "8", layer,
          "10", X(px), "20", Y(py), "30", "0",
          "40", num((p.size ?? 2.5) * 1.4),
          "1", p.text.replace(/[\r\n]+/g, " "),
        );
        if (rot) out.push("50", num(-rot));
        if (halign) out.push("72", String(halign), "11", X(px), "21", Y(py), "31", "0");
        break;
      }
    }
  }
  return out;
}

export function setToDxf(set: SheetSet): string {
  const gap = 30;
  const cols = 2;
  const layers = set.sheets.map((s, i) => {
    const clean = s.number.replace(/[^A-Za-z0-9_-]/g, "_");
    return clean || `SHEET${i + 1}`;
  });
  const out: string[] = [
    "0", "SECTION", "2", "HEADER",
    "9", "$ACADVER", "1", "AC1009",
    "0", "ENDSEC",
    "0", "SECTION", "2", "TABLES",
    "0", "TABLE", "2", "LAYER", "70", String(layers.length + 1),
    "0", "LAYER", "2", "0", "70", "0", "62", "7", "6", "CONTINUOUS",
  ];
  for (const name of layers) {
    out.push("0", "LAYER", "2", name, "70", "0", "62", "7", "6", "CONTINUOUS");
  }
  out.push("0", "ENDTAB", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES");
  set.sheets.forEach((sheet, i) => {
    const ox = (i % cols) * (SHEET_W + gap);
    const oy = -Math.floor(i / cols) * (SHEET_H + gap);
    out.push(...sheetEntities(sheet, layers[i], ox, oy));
  });
  out.push("0", "ENDSEC", "0", "EOF");
  return `${out.join("\n")}\n`;
}
