"use client";

import { useMemo } from "react";
import { Download, X } from "lucide-react";
import type { BimModel } from "@/lib/bim/types";
import { buildSchedules, schedulesToCsv, summarize } from "@/lib/bim/quantities";

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SchedulePanel({
  model,
  projectName,
  onClose,
}: {
  model: BimModel;
  projectName: string;
  onClose: () => void;
}) {
  const tables = useMemo(() => buildSchedules(model), [model]);
  const s = useMemo(() => summarize(model), [model]);

  const kpis: [string, string][] = [
    ["Wall area", `${s.wallArea.toFixed(1)} m²`],
    ["Wall volume", `${s.wallVolume.toFixed(2)} m³`],
    ["Floor area", `${s.slabArea.toFixed(1)} m²`],
    ["Slab volume", `${s.slabVolume.toFixed(2)} m³`],
    ["Openings", `${s.doors + s.windows}`],
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Schedules and quantities"
      className="absolute inset-x-0 bottom-0 z-20 flex h-[46%] min-h-60 flex-col border-t border-slate-200 bg-white shadow-[0_-12px_32px_rgba(15,23,42,0.12)]"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Schedules &amp; quantities</h2>
          <p className="text-xs text-slate-500">Live take-off computed from the model data.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadText(`${projectName || "model"}-schedules.csv`, schedulesToCsv(tables), "text/csv")
            }
            className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Download size={13} /> CSV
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
      <div className="flex-1 space-y-5 overflow-auto p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {kpis.map(([k, v]) => (
            <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">{k}</p>
              <p className="text-base font-semibold tabular-nums text-slate-900">{v}</p>
            </div>
          ))}
        </div>
        <div className="grid gap-5 2xl:grid-cols-2">
          {tables.map((t) => (
            <div key={t.id} className="min-w-0">
              <h3 className="mb-1.5 text-xs font-semibold text-slate-700">{t.title}</h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-max text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      {t.headers.map((h) => (
                        <th key={h} className="whitespace-nowrap px-3 py-1.5 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
                    {t.rows.map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        {r.map((c, j) => (
                          <td key={j} className="whitespace-nowrap px-3 py-1.5">
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {t.rows.length === 0 && (
                      <tr>
                        <td colSpan={t.headers.length} className="px-3 py-3 text-center text-slate-400">
                          Nothing modelled yet
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {t.footer && t.rows.length > 0 && (
                    <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-800">
                      <tr>
                        {t.footer.map((c, j) => (
                          <td key={j} className="whitespace-nowrap px-3 py-1.5">
                            {c}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
