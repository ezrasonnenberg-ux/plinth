"use client";

import { Eye, EyeOff, Focus } from "lucide-react";
import type {
  BimModel,
  Discipline,
  Level,
  ServiceDeviceEl,
  ServiceRunEl,
  ServiceSystem,
} from "@/lib/bim/types";
import {
  deviceTypeOf,
  isDevice,
  isRun,
  runTypeOf,
  serviceSystems,
  systemDef,
  systemOf,
} from "@/lib/bim/types";

interface Props {
  model: BimModel;
  /** The level the tree is scoped to (the active level, like the viewport). */
  level: Level;
  marks: Map<string, string>;
  discipline: Discipline;
  selectedId: string | null;
  onDiscipline: (d: Discipline) => void;
  onSelect: (id: string) => void;
  /** Frame a set of elements (also switches the lens so they are not ghosted). */
  onFocus: (ids: string[], system: ServiceSystem) => void;
}

interface TypeGroup<T> {
  id: string;
  label: string;
  items: T[];
}

/** Group instances by their shared type (runs / devices), preserving model order. */
function groupByType<T>(items: T[], key: (item: T) => string, label: (item: T) => string) {
  const groups = new Map<string, TypeGroup<T>>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id) ?? { id, label: label(item), items: [] };
    group.items.push(item);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * Systems explorer: the active level's services as a Level → Discipline → Type →
 * Instance tree (the xeokit "Objects" explorer shape). Each discipline can be
 * isolated (lens) or framed; each instance button selects its element.
 */
export default function SystemsPanel(p: Props) {
  const runs = p.model.elements.filter(
    (e): e is ServiceRunEl => isRun(e) && e.levelId === p.level.id,
  );
  const devices = p.model.elements.filter(
    (e): e is ServiceDeviceEl => isDevice(e) && e.levelId === p.level.id,
  );
  const systems = serviceSystems();
  const otherCount = p.model.elements.filter(
    (e) => e.levelId === p.level.id && systemOf(e) === "architecture",
  ).length;

  return (
    <div className="space-y-3 px-4 py-3">
      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Systems explorer
        </h3>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          Services on <span className="font-medium text-slate-700">{p.level.name}</span> ·{" "}
          {otherCount} building element{otherCount === 1 ? "" : "s"}. Use the eye to isolate a
          discipline (the building ghosts behind it), the crosshair to frame it. Right-click an
          element in the view for more.
        </p>
      </div>

      {systems.map((system) => {
        const def = systemDef(system);
        const systemRuns = runs.filter((r) => r.system === system);
        const systemDevices = devices.filter((d) => d.system === system);
        const total = systemRuns.length + systemDevices.length;
        const isolated = p.discipline === system;
        const runGroups = groupByType(systemRuns, (r) => runTypeOf(r).id, (r) => runTypeOf(r).name);
        const deviceGroups = groupByType(
          systemDevices,
          (d) => deviceTypeOf(d).id,
          (d) => deviceTypeOf(d).name,
        );
        const ids = [...systemRuns.map((r) => r.id), ...systemDevices.map((d) => d.id)];
        return (
          <div key={system} className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center gap-1.5 px-2 py-1.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: def.color }} />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-700">
                {def.name}
              </span>
              <span className="text-[11px] tabular-nums text-slate-400">{total}</span>
              <button
                type="button"
                title={isolated ? "Show all disciplines again" : `Isolate ${def.name}`}
                aria-pressed={isolated}
                onClick={() => p.onDiscipline(isolated ? "all" : system)}
                className={`rounded p-1 transition ${
                  isolated
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                }`}
              >
                {isolated ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              <button
                type="button"
                title={`Zoom to ${def.name} on this level`}
                disabled={total === 0}
                onClick={() => p.onFocus(ids, system)}
                className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:pointer-events-none disabled:opacity-30"
              >
                <Focus size={13} />
              </button>
            </div>
            {total === 0 ? (
              <p className="border-t border-slate-100 px-2 py-1.5 text-[11px] text-slate-400">
                Nothing on this level
              </p>
            ) : (
              <details className="border-t border-slate-100 px-2 py-1">
                <summary className="cursor-pointer select-none text-[11px] font-medium text-slate-500">
                  {runGroups.length} run type{runGroups.length === 1 ? "" : "s"} ·{" "}
                  {deviceGroups.length} device type{deviceGroups.length === 1 ? "" : "s"}
                </summary>
                <div className="mt-1.5 space-y-2 pb-1">
                  {runGroups.map((g) => (
                    <TypeRow
                      key={g.id}
                      label={g.label}
                      items={g.items.map((r) => ({ id: r.id, mark: p.marks.get(r.id) ?? r.id }))}
                      selectedId={p.selectedId}
                      onSelect={p.onSelect}
                    />
                  ))}
                  {deviceGroups.map((g) => (
                    <TypeRow
                      key={g.id}
                      label={g.label}
                      items={g.items.map((d) => ({ id: d.id, mark: p.marks.get(d.id) ?? d.id }))}
                      selectedId={p.selectedId}
                      onSelect={p.onSelect}
                    />
                  ))}
                </div>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** One shared type and its instances (marks). */
function TypeRow({
  label,
  items,
  selectedId,
  onSelect,
}: {
  label: string;
  items: { id: string; mark: string }[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div>
      <p className="text-[11px] text-slate-500">
        {label} <span className="text-slate-400">· {items.length}</span>
      </p>
      <div className="mt-0.5 flex flex-wrap gap-1">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            title={`${label} · select`}
            onClick={() => onSelect(item.id)}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition ${
              item.id === selectedId
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {item.mark}
          </button>
        ))}
      </div>
    </div>
  );
}
