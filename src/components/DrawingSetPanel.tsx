"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Printer, X } from "lucide-react";
import type { BimModel } from "@/lib/bim/types";
import { buildSheetSet } from "@/lib/bim/drawings";
import { sheetSvg, setToDxf, setToHtml } from "@/lib/bim/drawings/svg";
import { META_KEYS, type SheetMeta } from "@/lib/bim/drawings/types";
import type { RegionCode } from "@/lib/code/jurisdictions";
import { downloadText } from "@/lib/download";

/**
 * The issued drawing set: a cover & index, a plan per level, two sections, four
 * elevations, the schedules and – when services exist – service plans. Every
 * sheet is regenerated from the live model by `buildSheetSet`, and the very
 * same strings feed the preview, the SVG / HTML / DXF downloads and the prints,
 * so what is on screen is exactly what gets issued.
 */

interface Props {
  model: BimModel;
  projectName: string;
  initialMeta: Partial<SheetMeta> | null;
  activeLevelId: string;
  /** Building-regulations region; printed on the cover as the stated basis. */
  region: RegionCode;
  onMetaChange: (meta: Partial<SheetMeta>) => void;
  onClose: () => void;
}

const FIELD_LABEL: Record<keyof SheetMeta, string> = {
  projectName: "Project",
  projectNumber: "Project no.",
  revision: "Revision",
  issueDate: "Issue date",
  status: "Status",
  author: "Author",
  revisionNote: "Revision note",
};

/** The project name comes from the project itself – it is shown, not edited here. */
const EDIT_KEYS = META_KEYS.filter((k) => k !== "projectName");

function slugify(s: string): string {
  return (
    s
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "model"
  );
}

export default function DrawingSetPanel({
  model,
  projectName,
  initialMeta,
  activeLevelId,
  region,
  onMetaChange,
  onClose,
}: Props) {
  const [meta, setMeta] = useState<Partial<SheetMeta>>(initialMeta ?? {});
  const [picked, setPicked] = useState<string | null>(null);

  const set = useMemo(
    () =>
      buildSheetSet(
        model,
        { ...meta, projectName: projectName.trim() || "Untitled project" },
        { region },
      ),
    [model, meta, projectName, region],
  );

  // Open on the plan for the level being edited; the cover is one click away.
  const preferredId = useMemo(() => {
    const plan = set.sheets.find((s) => s.levelId === activeLevelId && s.kind === "plan");
    return (plan ?? set.sheets[0]).id;
  }, [set, activeLevelId]);

  const idx = Math.max(0, set.sheets.findIndex((s) => s.id === (picked ?? preferredId)));
  const sheet = set.sheets[idx] ?? set.sheets[0];
  const svg = useMemo(() => sheetSvg(sheet), [sheet]);

  const go = (next: number) => {
    const i = Math.min(set.sheets.length - 1, Math.max(0, next));
    setPicked(set.sheets[i].id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "ArrowLeft") go(idx - 1);
      else if (e.key === "ArrowRight") go(idx + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const fileBase = slugify(projectName);
  const updateField = (key: keyof SheetMeta, value: string) => {
    const next = { ...meta, [key]: value, projectName };
    setMeta(next);
    onMetaChange(next);
  };

  const downloadSheet = () =>
    downloadText(`${fileBase}-${sheet.number}.svg`, svg, "image/svg+xml");
  const downloadSetHtml = () =>
    downloadText(`${fileBase}-drawing-set.html`, setToHtml(set, projectName), "text/html");
  const downloadSetDxf = () =>
    downloadText(`${fileBase}-drawing-set.dxf`, setToDxf(set), "application/dxf");

  /** Print every sheet: the set HTML is a multi-page A3 document with print styles. */
  const printSet = () => {
    const html = setToHtml(set, projectName);
    const w = window.open("", "_blank");
    if (!w) {
      downloadText(`${fileBase}-drawing-set.html`, html, "text/html");
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    window.setTimeout(() => {
      try {
        w.print();
      } catch {
        /* the new tab stays open – print it from there */
      }
    }, 400);
  };

  const btn =
    "flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Drawing set"
      className="sheet-printable absolute inset-0 z-30 flex flex-col bg-slate-700/70 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-300 bg-white px-4 py-2 print:hidden">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-slate-900">
            Drawing set – {sheet.number} {sheet.title}
          </h2>
          <p className="truncate text-xs text-slate-500">
            {set.sheets.length} sheets generated live from the model: cover &amp; index, plans,
            sections, elevations, schedules and services.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={downloadSheet} title="Download the current sheet as SVG" className={btn}>
            <Download size={13} /> Sheet SVG
          </button>
          <button
            type="button"
            onClick={downloadSetHtml}
            title="Download the whole set as a multi-page A3 HTML file"
            className={btn}
          >
            <Download size={13} /> Set HTML
          </button>
          <button
            type="button"
            onClick={downloadSetDxf}
            title="Download every sheet as DXF R12 – one layer per sheet"
            className={btn}
          >
            <Download size={13} /> DXF
          </button>
          <button
            type="button"
            onClick={printSet}
            title="Print the whole set – one sheet per page, A3 landscape"
            className={btn}
          >
            <Printer size={13} /> Print set
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            title="Print only the sheet on screen"
            className={btn}
          >
            <Printer size={13} /> Print sheet
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col overflow-y-auto border-r border-slate-300 bg-white print:hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Drawing index
            </span>
            <span className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => go(idx - 1)}
                disabled={idx === 0}
                title="Previous sheet (←)"
                aria-label="Previous sheet"
                className="rounded p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:pointer-events-none disabled:opacity-30"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="w-9 text-center text-[11px] tabular-nums text-slate-500">
                {idx + 1}/{set.sheets.length}
              </span>
              <button
                type="button"
                onClick={() => go(idx + 1)}
                disabled={idx >= set.sheets.length - 1}
                title="Next sheet (→)"
                aria-label="Next sheet"
                className="rounded p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:pointer-events-none disabled:opacity-30"
              >
                <ChevronRight size={14} />
              </button>
            </span>
          </div>

          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            {set.sheets.map((s) => {
              const active = s.id === sheet.id;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(s.id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition ${
                      active
                        ? "bg-blue-50 font-semibold text-blue-700"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <span className="w-10 shrink-0 font-mono text-[11px] tabular-nums">{s.number}</span>
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    <span className="shrink-0 text-[10px] tabular-nums text-slate-400">{s.scale}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-slate-100 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Issue information
            </p>
            <p className="mt-1 mb-2 truncate text-[11px] text-slate-500" title={projectName}>
              {projectName || "Untitled project"}
            </p>
            <div className="space-y-1.5">
              {EDIT_KEYS.map((k) => (
                <label key={k} className="block">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                    {FIELD_LABEL[k]}
                  </span>
                  <input
                    value={meta[k] ?? ""}
                    onChange={(e) => updateField(k, e.target.value)}
                    maxLength={240}
                    placeholder={set.meta[k]}
                    className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700 outline-none transition focus:border-blue-500 focus:bg-white"
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-[10px] leading-snug text-slate-400">
              These fields are printed in every title block and on the cover, and save with the
              project.
            </p>
          </div>
        </aside>

        <div className="sheet-scroll min-h-0 flex-1 overflow-auto p-4">
          {/* Exactly the markup that Sheet SVG exports – what you see is what is issued. */}
          <div
            className="sheet-preview mx-auto w-full max-w-6xl bg-white shadow-2xl"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <div className="mx-auto mt-2 flex max-w-6xl items-center justify-between gap-3 text-[11px] text-slate-200 print:hidden">
            <span className="truncate font-medium">
              {sheet.number} · {sheet.title} · {sheet.scale}
            </span>
            <span className="truncate text-right text-slate-300">{sheet.note}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
