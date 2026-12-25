"use client";

import { useEffect, useState } from "react";
import { Loader2, Minus, Plus, X } from "lucide-react";
import {
  BRIEF_RANGE,
  briefAreaM2,
  briefDefaults,
  briefSummary,
  briefTerms,
  DEFAULT_BRIEF,
  type BuildingUse,
  type ProjectBrief,
} from "@/lib/bim/brief";
import { regionName, type RegionCode } from "@/lib/code/jurisdictions";
import { NumberField, Segmented } from "./ui";

/**
 * New project dialog: collects the brief (use, storeys, rooms, area) that seeds
 * the starter model, or lets the user skip it and start on a blank canvas.
 */

type StoreyChoice = "1" | "2" | "3+";

const storeyChoice = (n: number): StoreyChoice => (n <= 2 ? (n === 1 ? "1" : "2") : "3+");

interface Props {
  /** Region the new project will be created in (chosen on the page behind). */
  region: RegionCode;
  /** True while the create request is in flight. */
  busy: boolean;
  /** Message from a failed create request. */
  error: string | null;
  /** `brief: null` means "skip" – start on a blank canvas. */
  onCreate: (name: string, brief: ProjectBrief | null) => void;
  onClose: () => void;
}

export default function NewProjectDialog({ region, busy, error, onCreate, onClose }: Props) {
  const [name, setName] = useState("");
  const [brief, setBrief] = useState<ProjectBrief>(DEFAULT_BRIEF);
  const [areaUnit, setAreaUnit] = useState<"m2" | "ft2">("m2");
  const terms = briefTerms(brief.buildingUse);

  // Esc closes the dialog, unless a create is already on its way.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const setStoreys = (n: number) =>
    setBrief((b) => ({ ...b, storeys: Math.min(BRIEF_RANGE.storeys.max, Math.max(1, n)) }));

  const setUse = (use: BuildingUse) => setBrief(briefDefaults(use));

  const onStoreyChoice = (choice: StoreyChoice) => {
    if (choice === "1") setStoreys(1);
    else if (choice === "2") setStoreys(2);
    else setStoreys(brief.storeys >= 3 ? brief.storeys : 3);
  };

  const perStorey = briefAreaM2(brief.areaSqFt) / brief.storeys;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            <h2 id="new-project-title" className="text-lg font-semibold tracking-tight text-slate-900">
              New project
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Tell us what you are building and we will draw a starter layout you can edit.
              Building regulations: {regionName(region)}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close new project dialog"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Project name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) onCreate(name, brief);
              }}
              autoFocus
              maxLength={120}
              placeholder="e.g. Oakfield House"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
            <span className="mt-1 block text-[11px] text-slate-400">
              Leave it empty and the project is named after the brief.
            </span>
          </label>

          <div>
            <p className="text-xs font-medium text-slate-600">What are you building?</p>
            <div className="mt-1.5" role="group" aria-label="Building use">
              <Segmented<BuildingUse>
                value={brief.buildingUse}
                onChange={setUse}
                options={[
                  {
                    value: "residential",
                    label: "Residential",
                    title: "A house or flats – bedrooms, bathrooms and living space",
                  },
                  {
                    value: "commercial",
                    label: "Commercial",
                    title: "An office or commercial building – offices, washrooms and a core",
                  },
                ]}
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-600">How many storeys?</p>
            <div
              className="mt-1.5 flex flex-wrap items-center gap-3"
              role="group"
              aria-label="Number of storeys"
            >
              <Segmented<StoreyChoice>
                value={storeyChoice(brief.storeys)}
                onChange={onStoreyChoice}
                options={[
                  { value: "1", label: "1" },
                  { value: "2", label: "2" },
                  { value: "3+", label: "3+" },
                ]}
              />
              {brief.storeys >= 3 && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => setStoreys(brief.storeys - 1)}
                    aria-label="One storey fewer"
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  >
                    <Minus size={13} />
                  </button>
                  <span className="min-w-8 text-center text-xs font-semibold tabular-nums text-slate-800">
                    {brief.storeys}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStoreys(brief.storeys + 1)}
                    aria-label="One storey more"
                    disabled={brief.storeys >= BRIEF_RANGE.storeys.max}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
                  >
                    <Plus size={13} />
                  </button>
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
            <NumberField
              label={terms.rooms}
              value={brief.bedrooms}
              unit=""
              step={1}
              min={BRIEF_RANGE.bedrooms.min}
              onChange={(v) => setBrief((b) => ({ ...b, bedrooms: Math.round(v) }))}
            />
            <NumberField
              label={terms.bathrooms}
              value={brief.bathrooms}
              unit=""
              step={1}
              min={BRIEF_RANGE.bathrooms.min}
              onChange={(v) => setBrief((b) => ({ ...b, bathrooms: Math.round(v) }))}
            />
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-medium text-slate-500">Area units</span>
              <Segmented
                value={areaUnit}
                onChange={setAreaUnit}
                options={[
                  { value: "m2", label: "m²", title: "Metric (matches the editor & drawings)" },
                  { value: "ft2", label: "ft²", title: "Imperial square feet" },
                ]}
              />
            </div>
            {areaUnit === "m2" ? (
              <NumberField
                label="Total floor area"
                value={Math.round(briefAreaM2(brief.areaSqFt))}
                unit="m²"
                step={5}
                min={Math.round(briefAreaM2(BRIEF_RANGE.areaSqFt.min))}
                onChange={(v) =>
                  setBrief((b) => ({
                    ...b,
                    areaSqFt: Math.max(BRIEF_RANGE.areaSqFt.min, Math.round(v / 0.09290304)),
                  }))
                }
              />
            ) : (
              <NumberField
                label="Total floor area"
                value={brief.areaSqFt}
                unit="ft²"
                step={50}
                min={BRIEF_RANGE.areaSqFt.min}
                onChange={(v) => setBrief((b) => ({ ...b, areaSqFt: v }))}
              />
            )}
          </div>

          <div className="rounded-xl bg-blue-50 px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
              Your brief
            </p>
            <p className="mt-1 text-[13px] font-medium text-slate-800">{briefSummary(brief)}</p>
            <p className="mt-1 text-[11px] text-slate-500">
              ≈ {Math.round(briefAreaM2(brief.areaSqFt)).toLocaleString("en-GB")} m² over{" "}
              {brief.storeys} storey{brief.storeys === 1 ? "" : "s"} · about{" "}
              {Math.round(perStorey).toLocaleString("en-GB")} m² per storey.
            </p>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-400">
            We draw {terms.roomPlural}, {terms.bathroomPlural}, circulation and a roof to match, with
            a door and a window in every room. Nothing is fixed: every wall, opening and level is
            editable, and the brief stays with the project so the assistant knows what was asked
            for.
          </p>

          {error && (
            <p className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-6 py-4">
          <button
            type="button"
            onClick={() => onCreate(name, null)}
            disabled={busy}
            title="Create the project without a brief – you start with an empty model"
            className="text-xs font-medium text-slate-500 underline decoration-dotted underline-offset-2 transition hover:text-slate-800 disabled:opacity-50"
          >
            Skip — start on a blank canvas
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onCreate(name, brief)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:bg-blue-500 disabled:opacity-60"
            >
              {busy && <Loader2 size={15} className="animate-spin" />}
              {busy ? "Creating…" : "Create project"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
