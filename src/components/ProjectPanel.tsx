"use client";

import { Plus, Trash2 } from "lucide-react";
import type { BimModel, Discipline, Level, LevelMode } from "@/lib/bim/types";
import { CATEGORY_LABEL, serviceSystems, systemDef, systemOf } from "@/lib/bim/types";
import { NumberField, Section, Segmented, SelectField, Toggle } from "./ui";

interface Props {
  model: BimModel;
  marks: Map<string, string>;
  activeLevelId: string;
  selectedId: string | null;
  levelMode: LevelMode;
  discipline: Discipline;
  cutEnabled: boolean;
  cutHeight: number;
  planMode: boolean;
  snap: boolean;
  grid: number;
  onActiveLevel: (id: string) => void;
  onUpdateLevel: (id: string, patch: Partial<Level>) => void;
  onAddLevel: () => void;
  onDeleteLevel: (id: string) => void;
  onLevelMode: (m: LevelMode) => void;
  onDiscipline: (d: Discipline) => void;
  onCutEnabled: (v: boolean) => void;
  onCutHeight: (v: number) => void;
  onSnap: (v: boolean) => void;
  onGrid: (v: number) => void;
  onSelect: (id: string) => void;
}

export default function ProjectPanel(p: Props) {
  const levels = [...p.model.levels].sort((a, b) => a.elevation - b.elevation);
  const maxElevation = Math.max(...levels.map((l) => l.elevation)) + 8;

  return (
    <div>
      <Section
        title="Levels"
        action={
          <button
            type="button"
            onClick={p.onAddLevel}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-blue-600 transition hover:bg-blue-50"
          >
            <Plus size={12} /> Add
          </button>
        }
      >
        <div className="space-y-2">
          {levels.map((l) => {
            const active = l.id === p.activeLevelId;
            return (
              <div
                key={l.id}
                className={`rounded-lg border p-2 transition ${
                  active ? "border-blue-300 bg-blue-50/60" : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    title="Make active level"
                    onClick={() => p.onActiveLevel(l.id)}
                    className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                      active ? "border-blue-600 bg-blue-600" : "border-slate-300 bg-white"
                    }`}
                  />
                  <input
                    value={l.name}
                    onChange={(e) => p.onUpdateLevel(l.id, { name: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-medium text-slate-800 outline-none hover:border-slate-200 focus:border-blue-500 focus:bg-white"
                  />
                  <button
                    type="button"
                    title="Delete level"
                    disabled={levels.length <= 1}
                    onClick={() => p.onDeleteLevel(l.id)}
                    className="rounded p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="mt-1.5 pl-5">
                  <NumberField
                    label="Elevation"
                    value={l.elevation}
                    onChange={(v) => p.onUpdateLevel(l.id, { elevation: v })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="View">
        <div className="space-y-1.5">
          <SelectField
            label="Discipline"
            value={p.discipline}
            options={[
              { value: "all", label: "All disciplines" },
              { value: "architecture", label: "Architecture" },
              ...serviceSystems().map((s) => ({ value: s, label: systemDef(s).name })),
            ]}
            onChange={(v) => p.onDiscipline(v as Discipline)}
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs text-slate-500">Other levels</p>
          <Segmented
            value={p.levelMode}
            onChange={p.onLevelMode}
            options={[
              { value: "all", label: "Show" },
              { value: "ghost", label: "Ghost" },
              { value: "active", label: "Hide" },
            ]}
          />
        </div>
        <div className="space-y-1.5 pt-1">
          {p.planMode ? (
            <p className="text-xs leading-relaxed text-slate-500">
              Plan view cuts the model 1.2 m above the active level – the conventional height for a floor plan.
            </p>
          ) : (
            <Toggle checked={p.cutEnabled} onChange={p.onCutEnabled} label="Horizontal section cut" />
          )}
          {!p.planMode && p.cutEnabled && (
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={maxElevation}
                step={0.05}
                value={p.cutHeight}
                onChange={(e) => p.onCutHeight(Number(e.target.value))}
                className="h-1 flex-1 accent-blue-600"
              />
              <span className="w-14 text-right text-xs tabular-nums text-slate-600">
                {p.cutHeight.toFixed(2)} m
              </span>
            </div>
          )}
        </div>
        <div className="space-y-1.5 pt-1">
          <Toggle checked={p.snap} onChange={p.onSnap} label="Snap to grid" />
          {p.snap && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              Grid
              <Segmented
                value={String(p.grid)}
                onChange={(v) => p.onGrid(Number(v))}
                options={[
                  { value: "0.1", label: "0.1" },
                  { value: "0.25", label: "0.25" },
                  { value: "0.5", label: "0.5" },
                  { value: "1", label: "1.0" },
                ]}
              />
            </div>
          )}
        </div>
      </Section>

      <Section title="Project browser">
        <div className="space-y-3">
          {levels.map((l) => {
            const els = p.model.elements.filter((e) => {
              if (e.levelId !== l.id) return false;
              if (p.discipline === "all") return true;
              return systemOf(e) === p.discipline;
            });
            return (
              <div key={l.id}>
                <p className="text-xs font-medium text-slate-700">
                  {l.name}{" "}
                  <span className="font-normal text-slate-400">· {els.length} elements</span>
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {els.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      title={CATEGORY_LABEL[e.type]}
                      onClick={() => p.onSelect(e.id)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition ${
                        e.id === p.selectedId
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {p.marks.get(e.id)}
                    </button>
                  ))}
                  {els.length === 0 && <span className="text-xs text-slate-400">Empty</span>}
                </div>
              </div>
            );
          })}
        </div>
      </Section>
    </div>
  );
}
