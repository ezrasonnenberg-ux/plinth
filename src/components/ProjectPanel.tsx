"use client";

import { Camera, ExternalLink, Plus, Scissors, Trash2 } from "lucide-react";
import type {
  BimModel,
  Discipline,
  Level,
  LevelMode,
  SectionAxis,
  SectionCut,
} from "@/lib/bim/types";
import { CATEGORY_LABEL, isRoom, serviceSystems, systemDef, systemOf } from "@/lib/bim/types";
import {
  BRIEF_RANGE,
  DEFAULT_BRIEF,
  briefDefaults,
  briefTerms,
  type BuildingUse,
  type ProjectBrief,
} from "@/lib/bim/brief";
import type { SavedViewpoint } from "@/lib/bim/viewpoints";
import { modelBounds } from "@/lib/bim/drawings/footprint";
import { regionOf, regionOptions, type RegionCode } from "@/lib/code/jurisdictions";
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
  /** Building-regulations region the project is checked against. */
  region: RegionCode;
  /** What the client asked for when the project started; null on a blank canvas. */
  brief: ProjectBrief | null;
  /** User-defined section cuts (clip everything, services included). */
  sections: SectionCut[];
  /** True while the "cut at face" tool is armed in the viewport. */
  faceCutArmed: boolean;
  /** Saved viewpoints (camera + view state), stored with the project. */
  viewpoints: SavedViewpoint[];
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
  onRegion: (r: RegionCode) => void;
  onBrief: (brief: ProjectBrief | null) => void;
  onSelect: (id: string) => void;
  onAddSection: (axis: SectionAxis) => void;
  onUpdateSection: (cut: SectionCut) => void;
  onRemoveSection: (id: string) => void;
  onFaceCut: () => void;
  onSaveViewpoint: () => void;
  onLoadViewpoint: (viewpoint: SavedViewpoint) => void;
  onRenameViewpoint: (id: string, name: string) => void;
  onDeleteViewpoint: (id: string) => void;
}

export default function ProjectPanel(p: Props) {
  const levels = [...p.model.levels].sort((a, b) => a.elevation - b.elevation);
  const maxElevation = Math.max(...levels.map((l) => l.elevation)) + 8;
  const region = regionOf(p.region);
  const brief = p.brief;
  const terms = brief ? briefTerms(brief.buildingUse) : null;
  const bounds = modelBounds(p.model);
  const sectionRange = (axis: SectionAxis): [number, number] =>
    axis === "x"
      ? [bounds.x0 - 0.5, bounds.x1 + 0.5]
      : axis === "z"
        ? [bounds.z0 - 0.5, bounds.z1 + 0.5]
        : [levels[0].elevation - 0.5, maxElevation];

  return (
    <div>
      <Section title="Building regulations">
        <SelectField
          label="Region"
          value={p.region}
          options={regionOptions()}
          onChange={(v) => p.onRegion(v as RegionCode)}
        />
        <p className="text-xs leading-relaxed text-slate-500">{region.summary}</p>
        {region.law.map((l) => (
          <p key={l.citation} className="text-[11px] leading-relaxed text-slate-500">
            <span className="font-medium text-slate-700">{l.instrument}</span> · {l.citation}
          </p>
        ))}
        {region.notHeld.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900">
            <p className="font-semibold">Not in the library yet</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {region.notHeld.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-slate-500">{region.note}</p>
        {region.guidance.length > 0 && (
          <details className="text-[11px] text-slate-500">
            <summary className="cursor-pointer select-none font-medium text-slate-600">
              Guidance in the library ({region.guidance.length})
            </summary>
            <ul className="mt-1.5 space-y-0.5">
              {region.guidance.map((g) => (
                <li key={g.id}>
                  <span className="font-medium text-slate-700">{g.id}</span> · {g.title} (
                  {g.edition})
                </li>
              ))}
            </ul>
          </details>
        )}
        {region.links.length > 0 && (
          <div className="space-y-0.5">
            <p className="text-[11px] text-slate-500">Official sources</p>
            {region.links.map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-start gap-1 text-[11px] font-medium text-blue-600 hover:underline"
              >
                {l.label} <ExternalLink size={10} className="mt-0.5 shrink-0" />
              </a>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Project brief"
        action={
          brief ? (
            <button
              type="button"
              title="Remove the brief from the project"
              onClick={() => p.onBrief(null)}
              className="rounded-md p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 size={13} />
            </button>
          ) : undefined
        }
      >
        {brief && terms ? (
          <>
            <div className="grid grid-cols-[1fr_160px] items-center gap-2 text-xs text-slate-500">
              <span>Building use</span>
              <Segmented<BuildingUse>
                value={brief.buildingUse}
                onChange={(use) => p.onBrief(briefDefaults(use))}
                options={[
                  { value: "residential", label: "Residential" },
                  { value: "commercial", label: "Commercial" },
                ]}
              />
            </div>
            <NumberField
              label="Storeys"
              value={brief.storeys}
              unit=""
              step={1}
              min={BRIEF_RANGE.storeys.min}
              onChange={(v) =>
                p.onBrief({
                  ...brief,
                  storeys: Math.min(BRIEF_RANGE.storeys.max, Math.round(v)),
                })
              }
            />
            <NumberField
              label={terms.rooms}
              value={brief.bedrooms}
              unit=""
              step={1}
              min={BRIEF_RANGE.bedrooms.min}
              onChange={(v) =>
                p.onBrief({
                  ...brief,
                  bedrooms: Math.min(BRIEF_RANGE.bedrooms.max, Math.round(v)),
                })
              }
            />
            <NumberField
              label={terms.bathrooms}
              value={brief.bathrooms}
              unit=""
              step={1}
              min={BRIEF_RANGE.bathrooms.min}
              onChange={(v) =>
                p.onBrief({
                  ...brief,
                  bathrooms: Math.min(BRIEF_RANGE.bathrooms.max, Math.round(v)),
                })
              }
            />
            <NumberField
              label="Total floor area"
              value={brief.areaSqFt}
              unit="ft²"
              step={50}
              min={BRIEF_RANGE.areaSqFt.min}
              onChange={(v) =>
                p.onBrief({
                  ...brief,
                  areaSqFt: Math.min(BRIEF_RANGE.areaSqFt.max, v),
                })
              }
            />
            <p className="text-[11px] leading-relaxed text-slate-500">
              The brief is what the client asked for. It is saved with the project and given to the
              assistant as context; changing it here does not redraw the model.
            </p>
          </>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-slate-500">
              No brief yet — this project started on a blank canvas. Adding one tells the assistant
              what the building is supposed to be.
            </p>
            <button
              type="button"
              onClick={() => p.onBrief(DEFAULT_BRIEF)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
            >
              <Plus size={12} /> Add a brief
            </button>
          </>
        )}
      </Section>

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

      <Section
        title="Section cuts"
        action={
          <div className="flex items-center gap-1">
            {(["x", "y", "z"] as const).map((axis) => (
              <button
                key={axis}
                type="button"
                title={`Add a section cut on the ${axis.toUpperCase()} axis`}
                onClick={() => p.onAddSection(axis)}
                className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-slate-600 transition hover:bg-blue-600 hover:text-white"
              >
                {axis}
              </button>
            ))}
            <button
              type="button"
              title="Click a face in the view to cut along it"
              aria-pressed={p.faceCutArmed}
              onClick={p.onFaceCut}
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition ${
                p.faceCutArmed
                  ? "bg-blue-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Scissors size={11} /> Face
            </button>
          </div>
        }
      >
        {p.sections.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-slate-500">
            Cut the model open on the X, Y or Z axis. Section cuts apply to every discipline
            (services included) and are saved with viewpoints.
          </p>
        ) : (
          <div className="space-y-1.5">
            {p.sections.map((s) => {
              const [min, max] = sectionRange(s.axis);
              return (
                <div key={s.id} className="rounded-lg border border-slate-200 p-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600">
                      {s.axis} cut
                    </span>
                    <span className="text-[11px] text-slate-500">
                      keep {s.flip ? "≥" : "≤"} {s.offset.toFixed(2)} m
                    </span>
                    <button
                      type="button"
                      title="Swap the retained side"
                      onClick={() => p.onUpdateSection({ ...s, flip: !s.flip })}
                      className="ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                    >
                      Flip
                    </button>
                    <button
                      type="button"
                      title="Remove this cut"
                      onClick={() => p.onRemoveSection(s.id)}
                      className="rounded p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={0.05}
                      value={s.offset}
                      onChange={(e) => p.onUpdateSection({ ...s, offset: Number(e.target.value) })}
                      className="h-1 flex-1 accent-blue-600"
                    />
                    <span className="w-14 text-right text-xs tabular-nums text-slate-600">
                      {s.offset.toFixed(2)} m
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section
        title="Saved views"
        action={
          <button
            type="button"
            title="Save the current camera, lens, cuts and hidden elements as a viewpoint"
            onClick={p.onSaveViewpoint}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-blue-600 transition hover:bg-blue-50"
          >
            <Plus size={12} /> Save view
          </button>
        }
      >
        {p.viewpoints.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-slate-500">
            Save the camera together with the view mode, cut height, section cuts, lens and hidden
            elements. Viewpoints are stored with the project and can be restored in one click.
          </p>
        ) : (
          <div className="space-y-1.5">
            {p.viewpoints.map((v) => (
              <div
                key={v.id}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1"
              >
                <input
                  value={v.name}
                  onChange={(e) => p.onRenameViewpoint(v.id, e.target.value)}
                  aria-label="Viewpoint name"
                  className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-[12px] font-medium text-slate-800 outline-none hover:border-slate-200 focus:border-blue-500 focus:bg-white"
                />
                <button
                  type="button"
                  title="Restore this viewpoint"
                  onClick={() => p.onLoadViewpoint(v)}
                  className="rounded p-1 text-slate-400 transition hover:bg-blue-50 hover:text-blue-600"
                >
                  <Camera size={13} />
                </button>
                <button
                  type="button"
                  title="Delete viewpoint"
                  onClick={() => p.onDeleteViewpoint(v.id)}
                  className="rounded p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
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
                      title={
                        isRoom(e)
                          ? `${CATEGORY_LABEL[e.type]} · ${p.marks.get(e.id) ?? ""}`
                          : CATEGORY_LABEL[e.type]
                      }
                      onClick={() => p.onSelect(e.id)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition ${
                        e.id === p.selectedId
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {isRoom(e) ? e.name : p.marks.get(e.id)}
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
