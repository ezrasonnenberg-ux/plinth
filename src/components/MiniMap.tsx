"use client";

import { useMemo } from "react";
import { MapPin } from "lucide-react";
import type {
  BimModel,
  ColumnEl,
  ComponentEl,
  Discipline,
  Level,
  MemberEl,
  RoofEl,
  RoomEl,
  ServiceDeviceEl,
  ServiceRunEl,
  ServiceSystem,
  SlabEl,
  WallEl,
} from "@/lib/bim/types";
import {
  isColumn,
  isComponent,
  isDevice,
  isMember,
  isRoof,
  isRoom,
  isRun,
  isSlab,
  isWall,
  runTypeOf,
  serviceSystems,
  systemDef,
} from "@/lib/bim/types";
import { devicePosition, polygonCentroid } from "@/lib/bim/rules";
import {
  columnQuad,
  componentQuad,
  levelBounds,
  memberQuad,
  roofEaves,
  wallQuad,
} from "@/lib/bim/drawings/footprint";

interface Props {
  model: BimModel;
  levels: Level[];
  activeLevelId: string;
  discipline: Discipline;
  selectedId: string | null;
  onLevel: (id: string) => void;
  onDiscipline: (d: Discipline) => void;
  onSelect: (id: string) => void;
}

const pts = (points: [number, number][]) => points.map(([x, z]) => `${x},${z}`).join(" ");

/**
 * Storey mini-map: a small live plan of the active level drawn straight from the
 * model (fabric + the services in the current lens). Click a level chip to jump,
 * a discipline chip to isolate, or a run / device on the map to select it.
 */
export default function MiniMap(p: Props) {
  const level = p.levels.find((l) => l.id === p.activeLevelId) ?? p.levels[0];
  const geo = useMemo(() => {
    const bounds = levelBounds(p.model, level.id, { includeServices: true }) ?? {
      x0: 0,
      x1: 12,
      z0: 0,
      z1: 9,
    };
    const inLens = (system: ServiceSystem) => p.discipline === "all" || p.discipline === system;
    return {
      bounds,
      walls: p.model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === level.id),
      slabs: p.model.elements.filter((e): e is SlabEl => isSlab(e) && e.levelId === level.id),
      columns: p.model.elements.filter(
        (e): e is ColumnEl => isColumn(e) && e.levelId === level.id,
      ),
      members: p.model.elements.filter(
        (e): e is MemberEl => isMember(e) && e.levelId === level.id,
      ),
      components: p.model.elements.filter(
        (e): e is ComponentEl => isComponent(e) && e.levelId === level.id,
      ),
      roofs: p.model.elements.filter((e): e is RoofEl => isRoof(e) && e.levelId === level.id),
      rooms: p.model.elements.filter((e): e is RoomEl => isRoom(e) && e.levelId === level.id),
      runs: p.model.elements.filter(
        (e): e is ServiceRunEl => isRun(e) && e.levelId === level.id && inLens(e.system),
      ),
      devices: p.model.elements.filter(
        (e): e is ServiceDeviceEl => isDevice(e) && e.levelId === level.id && inLens(e.system),
      ),
    };
  }, [p.model, p.discipline, level.id]);

  const b = geo.bounds;
  const pad = 0.8;
  const w = Math.max(b.x1 - b.x0, 1) + pad * 2;
  const h = Math.max(b.z1 - b.z0, 1) + pad * 2;
  const chip = (active: boolean) =>
    `rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
      active ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
    }`;

  return (
    <div className="pointer-events-auto w-48 overflow-hidden rounded-xl border border-slate-200 bg-white/95 shadow-lg backdrop-blur">
      <div className="flex items-center gap-1 border-b border-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700">
        <MapPin size={11} /> {level.name}
        <span className="ml-auto text-[10px] font-normal text-slate-400">storey map</span>
      </div>
      <svg
        viewBox={`${b.x0 - pad} ${b.z0 - pad} ${w} ${h}`}
        className="block w-full bg-slate-50"
        style={{ aspectRatio: `${w} / ${h}` }}
        role="img"
        aria-label={`Plan of ${level.name}`}
      >
        {geo.slabs.map((s) => (
          <polygon key={s.id} points={pts(s.points)} fill="#e2e8f0" stroke="#cbd5e1" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        {geo.rooms.map((room) => (
          <polygon
            key={room.id}
            points={pts(room.points)}
            fill={room.id === p.selectedId ? "#bfdbfe" : "#eff6ff"}
            stroke={room.id === p.selectedId ? "#2563eb" : "none"}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer"
            onClick={() => p.onSelect(room.id)}
          >
            <title>{room.name}</title>
          </polygon>
        ))}
        {geo.roofs.map((r) => (
          <polygon key={r.id} points={pts(roofEaves(r))} fill="#e7e5e4" stroke="#cbd5e1" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        {geo.columns.map((c) => (
          <polygon
            key={c.id}
            points={pts(columnQuad(c))}
            fill={c.id === p.selectedId ? "#2563eb" : "#64748b"}
          />
        ))}
        {geo.members.map((m) => (
          <polygon
            key={m.id}
            points={pts(memberQuad(m))}
            fill={m.id === p.selectedId ? "#2563eb" : "#94a3b8"}
            className="cursor-pointer"
            onClick={() => p.onSelect(m.id)}
          />
        ))}
        {geo.components.map((c) => (
          <polygon
            key={c.id}
            points={pts(componentQuad(c))}
            fill={c.id === p.selectedId ? "#2563eb" : "#475569"}
            className="cursor-pointer"
            onClick={() => p.onSelect(c.id)}
          />
        ))}
        {geo.walls.map((wall) => (
          <polygon
            key={wall.id}
            points={pts(wallQuad(wall, geo.walls))}
            fill={wall.id === p.selectedId ? "#2563eb" : "#64748b"}
            className="cursor-pointer"
            onClick={() => p.onSelect(wall.id)}
          />
        ))}
        {geo.runs.map((run) => {
          const def = systemDef(run.system);
          const type = runTypeOf(run);
          const selected = run.id === p.selectedId;
          return (
            <polyline
              key={run.id}
              points={pts(run.points)}
              fill="none"
              stroke={selected ? "#0f172a" : def.color}
              strokeWidth={selected ? 3.5 : type.shape === "rect" ? 3 : 2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="cursor-pointer"
              onClick={() => p.onSelect(run.id)}
            />
          );
        })}
        {geo.devices.map((dev) => {
          const def = systemDef(dev.system);
          const [x, z] = devicePosition(p.model, dev);
          return (
            <circle
              key={dev.id}
              cx={x}
              cy={z}
              r={dev.id === p.selectedId ? 0.32 : 0.22}
              fill={dev.id === p.selectedId ? "#0f172a" : def.color}
              stroke="#ffffff"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              className="cursor-pointer"
              onClick={() => p.onSelect(dev.id)}
            />
          );
        })}
        {geo.rooms.map((room) => {
          const [cx, cz] = polygonCentroid(room.points);
          const label = room.name.length > 16 ? `${room.name.slice(0, 15)}…` : room.name;
          return (
            <text
              key={room.id}
              x={cx}
              y={cz}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={0.6}
              fontWeight={600}
              fill={room.id === p.selectedId ? "#1d4ed8" : "#334155"}
              className="pointer-events-none select-none"
            >
              {label}
            </text>
          );
        })}
      </svg>
      <div className="flex flex-wrap gap-1 border-t border-slate-100 px-1.5 py-1">
        {p.levels.map((l) => (
          <button
            key={l.id}
            type="button"
            title={`Go to ${l.name}`}
            onClick={() => p.onLevel(l.id)}
            className={chip(l.id === level.id)}
          >
            {l.name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1 px-1.5 pb-1.5">
        <button
          type="button"
          title="Show all services"
          onClick={() => p.onDiscipline("all")}
          className={chip(p.discipline === "all")}
        >
          All
        </button>
        {serviceSystems().map((s) => (
          <button
            key={s}
            type="button"
            title={p.discipline === s ? "Show all disciplines" : `Isolate ${systemDef(s).name}`}
            onClick={() => p.onDiscipline(p.discipline === s ? "all" : s)}
            className={`${chip(p.discipline === s)} flex items-center gap-1`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: p.discipline === s ? "#ffffff" : systemDef(s).color }}
            />
            {systemDef(s).name}
          </button>
        ))}
      </div>
    </div>
  );
}
