import { buildSheetSet } from "@/lib/bim/drawings";
import type { Sheet, SheetKind } from "@/lib/bim/drawings/types";
import { sheetSvgBody } from "@/lib/bim/drawings/svg";
import { buildTemplate } from "@/lib/bim/templates";

/**
 * Hero artwork made from the product's own output: real drawing sheets
 * generated server-side from the showcase house by the same generators the
 * editor uses. No screenshots and no client-side code.
 */

function pick(sheets: Sheet[], kind: SheetKind, number: string): Sheet | undefined {
  return sheets.find((s) => s.number === number) ?? sheets.find((s) => s.kind === kind);
}

function SheetSvg({ sheet }: { sheet: Sheet }) {
  return (
    <svg
      viewBox={`0 0 ${sheet.width} ${sheet.height}`}
      className="block h-auto w-full"
      role="img"
      aria-label={`${sheet.number} ${sheet.title}`}
      dangerouslySetInnerHTML={{ __html: sheetSvgBody(sheet) }}
    />
  );
}

export default function HeroSheets() {
  const model = buildTemplate("showcase");
  if (!model) return null;
  const set = buildSheetSet(model, { projectName: "Showcase house" });
  const front = pick(set.sheets, "plan", "A-101") ?? set.sheets[0];
  if (!front) return null;
  const section = pick(set.sheets, "section", "A-201");
  // The north elevation carries the porch, so it reads as a house rather than a wall.
  const elevation = pick(set.sheets, "elevation", "A-302");

  return (
    <figure className="relative mx-auto w-full max-w-lg lg:max-w-none">
      <div className="pointer-events-none absolute -inset-8 rounded-full bg-blue-500/20 blur-3xl" aria-hidden />

      <div className="relative">
        {section && (
          <div className="absolute -left-4 top-8 w-[58%] -rotate-6 rounded-lg bg-white p-1 shadow-2xl shadow-slate-950/70 ring-1 ring-white/40 sm:-left-6">
            <div className="overflow-hidden rounded-[4px]">
              <SheetSvg sheet={section} />
            </div>
          </div>
        )}

        {elevation && (
          <div className="absolute -right-4 top-0 w-[60%] rotate-3 rounded-lg bg-white p-1 shadow-2xl shadow-slate-950/70 ring-1 ring-white/40 sm:-right-5">
            <div className="overflow-hidden rounded-[4px]">
              <SheetSvg sheet={elevation} />
            </div>
          </div>
        )}

        <div className="relative mx-auto w-[82%] translate-y-10 -rotate-1 rounded-lg bg-white p-1.5 shadow-[0_30px_60px_-15px_rgba(2,6,23,0.85)] ring-1 ring-white/60">
          <div className="overflow-hidden rounded-[4px]">
            <SheetSvg sheet={front} />
          </div>
          <div className="absolute -bottom-3 left-4 flex items-center gap-2 rounded-full border border-white/20 bg-slate-900/90 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur">
            <span className="rounded bg-blue-500 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
              {front.number}
            </span>
            {front.title}
          </div>
        </div>
      </div>

      <figcaption className="relative mt-16 text-center text-xs text-slate-400">
        Generated from the live model — not a screenshot.
      </figcaption>
    </figure>
  );
}
