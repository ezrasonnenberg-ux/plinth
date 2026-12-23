"use client";

import { Trash2, TriangleAlert } from "lucide-react";
import type { BimElement, BimModel, ServiceSystem, Vec2 } from "@/lib/bim/types";
import {
  CATEGORY_LABEL,
  DEVICE_TYPES,
  RUN_TYPES,
  WALL_TYPES,
  deviceTypeOf,
  isColumn,
  isDevice,
  isOpening,
  isRoof,
  isRun,
  isSlab,
  isWall,
  runTypeOf,
  systemDef,
  wallTypeOf,
} from "@/lib/bim/types";
import {
  deviceIssue,
  devicePosition,
  openingIssue,
  polygonArea,
  polygonPerimeter,
  polylineLength,
  runEndElevation,
  wallVector,
} from "@/lib/bim/rules";
import { roofSurfaceArea, summarize, wallMetrics } from "@/lib/bim/quantities";
import { NumberField, ReadOnly, Section, SelectField } from "./ui";

interface Props {
  model: BimModel;
  selected: BimElement | undefined;
  marks: Map<string, string>;
  onUpdate: (id: string, patch: Partial<BimElement>, key?: string) => void;
  onMoveWallPoint: (id: string, which: "start" | "end", pt: Vec2) => void;
  onChangeLevel: (id: string, levelId: string) => void;
  onDelete: () => void;
}

const SHORTCUTS: [string, string][] = [
  ["V", "Select"],
  ["W", "Wall"],
  ["C", "Column"],
  ["F", "Floor"],
  ["D", "Door"],
  ["N", "Window"],
  ["P", "Service run"],
  ["E", "Service device"],
  ["Shift", "Orthogonal lock"],
  ["Enter / Esc", "Finish / cancel"],
  ["Del", "Delete selection"],
  ["Ctrl+Z", "Undo (Shift = redo)"],
];

export default function PropertiesPanel({
  model,
  selected,
  marks,
  onUpdate,
  onMoveWallPoint,
  onChangeLevel,
  onDelete,
}: Props) {
  if (!selected) {
    const s = summarize(model);
    return (
      <div>
        <Section title="Model summary">
          <ReadOnly label="Walls" value={s.walls} />
          <ReadOnly label="Wall area (net)" value={`${s.wallArea.toFixed(1)} m²`} />
          <ReadOnly label="Wall volume" value={`${s.wallVolume.toFixed(2)} m³`} />
          <ReadOnly label="Floor area" value={`${s.slabArea.toFixed(1)} m²`} />
          <ReadOnly label="Slab volume" value={`${s.slabVolume.toFixed(2)} m³`} />
          <ReadOnly label="Columns" value={s.columns} />
          <ReadOnly label="Doors / windows" value={`${s.doors} / ${s.windows}`} />
        </Section>
        <Section title="Shortcuts">
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
            {SHORTCUTS.map(([k, v]) => (
              <div key={k} className="contents">
                <kbd className="w-fit rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                  {k}
                </kbd>
                <span className="text-slate-500">{v}</span>
              </div>
            ))}
          </div>
        </Section>
        <p className="px-4 py-3 text-xs leading-relaxed text-slate-400">
          Select an element to edit its parameters. The 3D geometry is regenerated from these
          parameters every time you change one – the model is data, the mesh is just a view.
        </p>
      </div>
    );
  }

  const mark = marks.get(selected.id) ?? "";
  const levelOptions = [...model.levels]
    .sort((a, b) => a.elevation - b.elevation)
    .map((l) => ({ value: l.id, label: `${l.name} (${l.elevation.toFixed(2)} m)` }));
  const level = model.levels.find((l) => l.id === selected.levelId);

  const header = (
    <div className="flex items-start justify-between border-b border-slate-100 px-4 py-3">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {CATEGORY_LABEL[selected.type]}
        </p>
        <h2 className="text-base font-semibold text-slate-900">{mark}</h2>
        <p className="text-xs text-slate-500">{level?.name ?? "No level"}</p>
      </div>
      <button
        type="button"
        onClick={onDelete}
        title="Delete (Del)"
        className="rounded-md p-2 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
      >
        <Trash2 size={16} />
      </button>
    </div>
  );

  const raw = (
    <details className="border-b border-slate-100 px-4 py-3">
      <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        Element data (JSON)
      </summary>
      <pre className="mt-2 max-h-52 overflow-auto rounded-md bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100">
        {JSON.stringify(selected, null, 2)}
      </pre>
    </details>
  );

  if (isWall(selected)) {
    const type = wallTypeOf(selected);
    const m = wallMetrics(model).find((r) => r.wall.id === selected.id);
    return (
      <div>
        {header}
        <Section title="Type parameters">
          <SelectField
            label="Wall type"
            value={selected.typeId}
            options={WALL_TYPES.map((t) => ({ value: t.id, label: t.name }))}
            onChange={(v) => onUpdate(selected.id, { typeId: v })}
          />
          <ReadOnly label="Thickness" value={`${(type.thickness * 1000).toFixed(0)} mm`} />
          <ReadOnly
            label="Finish"
            value={
              <span
                className="inline-block h-3.5 w-8 rounded border border-slate-200 align-middle"
                style={{ background: type.color }}
              />
            }
          />
        </Section>
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Height"
            value={selected.height}
            min={0.3}
            onChange={(v) => onUpdate(selected.id, { height: v }, `h:${selected.id}`)}
          />
          <NumberField
            label="Start X"
            value={selected.start[0]}
            onChange={(v) => onMoveWallPoint(selected.id, "start", [v, selected.start[1]])}
          />
          <NumberField
            label="Start Z"
            value={selected.start[1]}
            onChange={(v) => onMoveWallPoint(selected.id, "start", [selected.start[0], v])}
          />
          <NumberField
            label="End X"
            value={selected.end[0]}
            onChange={(v) => onMoveWallPoint(selected.id, "end", [v, selected.end[1]])}
          />
          <NumberField
            label="End Z"
            value={selected.end[1]}
            onChange={(v) => onMoveWallPoint(selected.id, "end", [selected.end[0], v])}
          />
        </Section>
        <Section title="Computed">
          <ReadOnly label="Length" value={`${wallVector(selected).len.toFixed(2)} m`} />
          <ReadOnly label="Net area" value={`${(m?.net ?? 0).toFixed(2)} m²`} />
          <ReadOnly label="Volume" value={`${(m?.volume ?? 0).toFixed(3)} m³`} />
        </Section>
        {raw}
      </div>
    );
  }

  if (isColumn(selected)) {
    return (
      <div>
        {header}
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Position X"
            value={selected.position[0]}
            onChange={(v) =>
              onUpdate(selected.id, { position: [v, selected.position[1]] }, `cx:${selected.id}`)
            }
          />
          <NumberField
            label="Position Z"
            value={selected.position[1]}
            onChange={(v) =>
              onUpdate(selected.id, { position: [selected.position[0], v] }, `cz:${selected.id}`)
            }
          />
          <NumberField
            label="Width"
            value={selected.width}
            min={0.05}
            onChange={(v) => onUpdate(selected.id, { width: v }, `cw:${selected.id}`)}
          />
          <NumberField
            label="Depth"
            value={selected.depth}
            min={0.05}
            onChange={(v) => onUpdate(selected.id, { depth: v }, `cd:${selected.id}`)}
          />
          <NumberField
            label="Height"
            value={selected.height}
            min={0.3}
            onChange={(v) => onUpdate(selected.id, { height: v }, `ch:${selected.id}`)}
          />
        </Section>
        <Section title="Computed">
          <ReadOnly
            label="Volume"
            value={`${(selected.width * selected.depth * selected.height).toFixed(3)} m³`}
          />
        </Section>
        {raw}
      </div>
    );
  }

  if (isSlab(selected)) {
    return (
      <div>
        {header}
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Thickness"
            value={selected.thickness}
            min={0.05}
            onChange={(v) => onUpdate(selected.id, { thickness: v }, `st:${selected.id}`)}
          />
        </Section>
        <Section title="Computed">
          <ReadOnly label="Corners" value={selected.points.length} />
          <ReadOnly label="Perimeter" value={`${polygonPerimeter(selected.points).toFixed(2)} m`} />
          <ReadOnly label="Area" value={`${polygonArea(selected.points).toFixed(2)} m²`} />
          <ReadOnly
            label="Volume"
            value={`${(polygonArea(selected.points) * selected.thickness).toFixed(3)} m³`}
          />
        </Section>
        {raw}
      </div>
    );
  }

  if (isRoof(selected)) {
    return (
      <div>
        {header}
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Rise"
            value={selected.rise}
            min={0.3}
            step={0.1}
            onChange={(v) => onUpdate(selected.id, { rise: v }, `rr:${selected.id}`)}
          />
          <NumberField
            label="Eave overhang"
            value={selected.overhang}
            min={0}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { overhang: v }, `ro:${selected.id}`)}
          />
        </Section>
        <Section title="Computed">
          <ReadOnly label="Corners" value={selected.points.length} />
          <ReadOnly label="Footprint" value={`${polygonArea(selected.points).toFixed(2)} m²`} />
          <ReadOnly label="Eaves" value={`${polygonPerimeter(selected.points).toFixed(2)} m`} />
          <ReadOnly
            label="Surface area"
            value={`${roofSurfaceArea(selected.points, selected.overhang, selected.rise).toFixed(2)} m²`}
          />
        </Section>
        {raw}
      </div>
    );
  }

  if (isOpening(selected)) {
    const host = model.elements.find((e) => e.id === selected.hostId);
    const hostWall = host && isWall(host) ? host : null;
    const siblings = model.elements.filter(isOpening);
    const issue = hostWall ? openingIssue(hostWall, siblings, selected) : "Host wall is missing";
    return (
      <div>
        {header}
        {issue && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            <span>{issue}. It is not cut into the wall until fixed.</span>
          </div>
        )}
        <Section title="Hosting">
          <ReadOnly label="Host wall" value={marks.get(selected.hostId) ?? "–"} />
          <NumberField
            label="Offset from start"
            value={selected.offset}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { offset: v }, `oo:${selected.id}`)}
          />
        </Section>
        <Section title="Instance parameters">
          <NumberField
            label="Width"
            value={selected.width}
            min={0.2}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { width: v }, `ow:${selected.id}`)}
          />
          <NumberField
            label="Height"
            value={selected.height}
            min={0.2}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { height: v }, `oh:${selected.id}`)}
          />
          {selected.type === "window" && (
            <NumberField
              label="Sill height"
              value={selected.sill}
              min={0.05}
              step={0.05}
              onChange={(v) => onUpdate(selected.id, { sill: v }, `os:${selected.id}`)}
            />
          )}
        </Section>
        <Section title="Computed">
          <ReadOnly label="Area" value={`${(selected.width * selected.height).toFixed(2)} m²`} />
        </Section>
        {raw}
      </div>
    );
  }

  if (isRun(selected)) {
    const type = runTypeOf(selected);
    const len = polylineLength(selected.points);
    const end = runEndElevation(selected);
    const base = level?.elevation ?? 0;
    const round = type.shape === "round";
    const diameter = type.diameter ?? 0;
    return (
      <div>
        {header}
        <Section title="Type parameters">
          <SelectField
            label="Run type"
            value={type.id}
            options={RUN_TYPES.filter((t) => t.system === selected.system).map((t) => ({
              value: t.id,
              label: t.name,
            }))}
            onChange={(v) => onUpdate(selected.id, { typeId: v })}
          />
          <ReadOnly label="System" value={<SystemTag system={selected.system} />} />
          <ReadOnly
            label="Section"
            value={
              round
                ? `Ø ${(diameter * 1000).toFixed(0)} mm`
                : `${((type.width ?? 0) * 1000).toFixed(0)} × ${((type.height ?? 0) * 1000).toFixed(0)} mm`
            }
          />
        </Section>
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Elevation"
            value={selected.elevation}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { elevation: v }, `re:${selected.id}`)}
          />
          <NumberField
            label="Slope"
            value={selected.slope * 100}
            unit="%"
            step={0.5}
            onChange={(v) => onUpdate(selected.id, { slope: v / 100 }, `rs:${selected.id}`)}
          />
        </Section>
        <Section title="Computed">
          <ReadOnly label="Vertices" value={selected.points.length} />
          <ReadOnly label="Plan length" value={`${len.toFixed(2)} m`} />
          <ReadOnly label="Start elevation" value={`${(base + selected.elevation).toFixed(2)} m`} />
          <ReadOnly label="End elevation" value={`${(base + end).toFixed(2)} m`} />
          {round && (
            <ReadOnly
              label="Pipe volume"
              value={`${(Math.PI * (diameter / 2) ** 2 * len).toFixed(3)} m³`}
            />
          )}
        </Section>
        {raw}
      </div>
    );
  }

  if (isDevice(selected)) {
    const type = deviceTypeOf(selected);
    const issue = deviceIssue(model, selected);
    const pos = devicePosition(model, selected);
    return (
      <div>
        {header}
        {issue && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            <span>{issue}.</span>
          </div>
        )}
        <Section title="Type parameters">
          <SelectField
            label="Device type"
            value={type.id}
            options={DEVICE_TYPES.filter((t) => t.system === selected.system).map((t) => ({
              value: t.id,
              label: t.name,
            }))}
            onChange={(v) => onUpdate(selected.id, { typeId: v })}
          />
          <ReadOnly label="System" value={<SystemTag system={selected.system} />} />
          <ReadOnly label="Mounting" value={selected.hostId ? "Wall-hosted" : "Free-standing"} />
        </Section>
        <Section title="Instance parameters">
          <SelectField
            label="Level"
            value={selected.levelId}
            options={levelOptions}
            onChange={(v) => onChangeLevel(selected.id, v)}
          />
          <NumberField
            label="Mount height"
            value={selected.elevation}
            step={0.05}
            onChange={(v) => onUpdate(selected.id, { elevation: v }, `de:${selected.id}`)}
          />
          {selected.hostId ? (
            <NumberField
              label="Offset from start"
              value={selected.offset ?? 0}
              step={0.05}
              onChange={(v) => onUpdate(selected.id, { offset: v }, `do:${selected.id}`)}
            />
          ) : (
            <>
              <NumberField
                label="X"
                value={selected.position[0]}
                step={0.05}
                onChange={(v) =>
                  onUpdate(selected.id, { position: [v, selected.position[1]] }, `dx:${selected.id}`)
                }
              />
              <NumberField
                label="Z"
                value={selected.position[1]}
                step={0.05}
                onChange={(v) =>
                  onUpdate(selected.id, { position: [selected.position[0], v] }, `dz:${selected.id}`)
                }
              />
            </>
          )}
        </Section>
        <Section title="Hosting">
          <ReadOnly label="Host wall" value={selected.hostId ? (marks.get(selected.hostId) ?? "–") : "–"} />
          <ReadOnly label="Position" value={`x ${pos[0].toFixed(2)}, z ${pos[1].toFixed(2)}`} />
        </Section>
        {raw}
      </div>
    );
  }

  return null;
}

function SystemTag({ system }: { system: ServiceSystem }) {
  const def = systemDef(system);
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: def.color }} />
      {def.name}
    </span>
  );
}
