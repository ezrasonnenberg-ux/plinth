"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AppWindow,
  ArrowLeft,
  BrickWall,
  Check,
  DoorOpen,
  Download,
  FileText,
  Home,
  LayoutGrid,
  ListTree,
  Loader2,
  Maximize,
  MousePointer2,
  Box as CubeIcon,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  RectangleVertical,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Table2,
  TriangleAlert,
  Undo2,
  Waypoints,
} from "lucide-react";
import Viewport from "./Viewport";
import AiPanel from "./AiPanel";
import PropertiesPanel from "./PropertiesPanel";
import ProjectPanel from "./ProjectPanel";
import SchedulePanel from "./SchedulePanel";
import DrawingSetPanel from "./DrawingSetPanel";
import HelpPanel from "./HelpPanel";
import { NumberField, Segmented, SelectField, Toggle } from "./ui";
import type { BimEngine, EngineCallbacks, EngineState } from "@/lib/bim/engine";
import type {
  BimElement,
  BimModel,
  Discipline,
  Level,
  LevelMode,
  ToolId,
  ToolOptions,
  Vec2,
  ViewMode,
} from "@/lib/bim/types";
import {
  DEVICE_TYPES,
  OPENING_PRESETS,
  RUN_TYPES,
  WALL_TYPES,
  computeMarks,
  deviceTypesOf,
  disciplineLabel,
  isDevice,
  isOpening,
  isWall,
  runTypesOf,
  systemDef,
  systemOf,
} from "@/lib/bim/types";
import { dist, findElement, removeElement } from "@/lib/bim/rules";
import { uid } from "@/lib/bim/id";
import { modelToIfc } from "@/lib/bim/ifc";
import type { SheetMeta } from "@/lib/bim/drawings/types";
import { downloadText } from "@/lib/download";

type SaveState = "saved" | "pending" | "saving" | "error";

const TOOLS: { id: ToolId; label: string; key: string; icon: typeof BrickWall }[] = [
  { id: "select", label: "Select", key: "V", icon: MousePointer2 },
  { id: "wall", label: "Wall", key: "W", icon: BrickWall },
  { id: "column", label: "Column", key: "C", icon: RectangleVertical },
  { id: "slab", label: "Floor", key: "F", icon: Square },
  { id: "roof", label: "Roof", key: "R", icon: Home },
  { id: "door", label: "Door", key: "D", icon: DoorOpen },
  { id: "window", label: "Window", key: "N", icon: AppWindow },
  { id: "run", label: "Run", key: "P", icon: Waypoints },
  { id: "device", label: "Device", key: "E", icon: Plug },
];

type SideTab = "properties" | "project" | "assistant";

const SIDE_TABS: { id: SideTab; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "properties", label: "Properties", icon: SlidersHorizontal },
  { id: "project", label: "Project", icon: ListTree },
  { id: "assistant", label: "Assistant", icon: Sparkles },
];

const TOOL_HINT: Record<ToolId, string> = {
  select: "Click an element to select it · drag to orbit · right-drag to pan · scroll to zoom",
  wall: "Click to start a wall, click again to continue the chain · Shift = orthogonal · Esc = finish",
  column: "Click to place a column",
  slab: "Click the floor corners · click the first corner or press Enter to close",
  roof: "Click the roof footprint corners · click the first corner or press Enter to close",
  door: "Hover a wall and click to insert a door",
  window: "Hover a wall and click to insert a window",
  run: "Click points along the route at the run elevation · Shift = orthogonal · Enter or click the last point = finish · Esc = cancel",
  device: "Hover a wall and click for wall-hosted devices · free-standing devices place at the clicked point",
};

interface Props {
  projectId: number;
  initialName: string;
  initialModel: BimModel;
  /** Issue information for the drawing set (revision, status, author …), stored with the project. */
  initialMeta?: Partial<SheetMeta> | null;
}

export default function Editor({ projectId, initialName, initialModel, initialMeta }: Props) {
  // ------------------------------------------------------------------ model + history
  const [model, setModel] = useState<BimModel>(initialModel);
  const modelRef = useRef<BimModel>(initialModel);
  const history = useRef({
    past: [] as BimModel[],
    future: [] as BimModel[],
    lastKey: null as string | null,
    lastTime: 0,
  });
  const version = useRef(0);
  const savedVersion = useRef(0);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [name, setName] = useState(initialName);
  const nameRef = useRef(initialName);
  /** Drawing-set issue information (revision, status, author …); null until stored or edited. */
  const [sheetMeta, setSheetMeta] = useState<Partial<SheetMeta> | null>(initialMeta ?? null);
  const sheetMetaRef = useRef<Partial<SheetMeta> | null>(initialMeta ?? null);

  const commit = useCallback((next: BimModel) => {
    modelRef.current = next;
    version.current += 1;
    setModel(next);
    // Every commit follows a history mutation (apply / undo / redo), so refresh the buttons here.
    setCanUndo(history.current.past.length > 0);
    setCanRedo(history.current.future.length > 0);
    setSaveState("pending");
  }, []);

  const apply = useCallback(
    (next: BimModel, coalesceKey?: string) => {
      const prev = modelRef.current;
      if (next === prev) return;
      const h = history.current;
      const now = Date.now();
      const coalesce = coalesceKey && h.lastKey === coalesceKey && now - h.lastTime < 900;
      if (!coalesce) {
        h.past.push(prev);
        if (h.past.length > 150) h.past.shift();
      }
      h.future = [];
      h.lastKey = coalesceKey ?? null;
      h.lastTime = now;
      commit(next);
    },
    [commit],
  );

  const mutate = useCallback(
    (fn: (m: BimModel) => BimModel, key?: string) => apply(fn(modelRef.current), key),
    [apply],
  );

  const undo = useCallback(() => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(modelRef.current);
    h.lastKey = null;
    commit(prev);
  }, [commit]);

  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(modelRef.current);
    h.lastKey = null;
    commit(next);
  }, [commit]);

  /** Issue information edited in the drawing set; saved with the model like any other change. */
  const changeSheetMeta = useCallback((next: Partial<SheetMeta>) => {
    sheetMetaRef.current = next;
    setSheetMeta(next);
    version.current += 1;
    setSaveState("pending");
  }, []);

  // ------------------------------------------------------------------ autosave
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const sent = version.current;
    const timer = setTimeout(async () => {
      setSaveState("saving");
      try {
        const res = await fetch(`/api/projects/${projectId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, model, meta: sheetMeta }),
        });
        if (!res.ok) throw new Error("save failed");
        savedVersion.current = Math.max(savedVersion.current, sent);
        if (version.current === sent) setSaveState("saved");
        else setSaveState("pending");
      } catch {
        setSaveState("error");
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [model, name, projectId, sheetMeta]);

  // Flush unsaved edits if the editor is closed (e.g. navigating back to the project list).
  useEffect(() => {
    return () => {
      if (version.current === savedVersion.current) return;
      fetch(`/api/projects/${projectId}`, {
        method: "PUT",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameRef.current, model: modelRef.current, meta: sheetMetaRef.current }),
      }).catch(() => {});
    };
  }, [projectId]);

  useEffect(() => {
    if (saveState === "saved") return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  // ------------------------------------------------------------------ UI state
  const [tool, setTool] = useState<ToolId>("select");
  const [viewMode, setViewMode] = useState<ViewMode>("3d");
  const [levelMode, setLevelMode] = useState<LevelMode>("all");
  /** Discipline lens – editor-local view state, like viewMode (never saved). */
  const [discipline, setDiscipline] = useState<Discipline>("all");
  const [activeLevelChoice, setActiveLevelChoice] = useState(
    [...initialModel.levels].sort((a, b) => a.elevation - b.elevation)[0].id,
  );
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [tab, setTab] = useState<SideTab>("properties");
  /** The right-hand panel can be collapsed to a slim rail to give the model the whole width. */
  const [panelOpen, setPanelOpen] = useState(true);
  const [showSchedule, setShowSchedule] = useState(false);
  const [cutEnabled, setCutEnabled] = useState(false);
  const [cutAbs, setCutAbs] = useState(1.5);
  const [snap, setSnap] = useState(true);
  const [grid, setGrid] = useState(0.25);
  const [wallTypeId, setWallTypeId] = useState(WALL_TYPES[0].id);
  const [wallHeight, setWallHeight] = useState(3);
  const [column, setColumn] = useState({ w: 0.3, d: 0.3, h: 3 });
  const [slabThickness, setSlabThickness] = useState(0.2);
  const [roofRise, setRoofRise] = useState(2.4);
  const [roofOverhang, setRoofOverhang] = useState(0.45);
  const [showSheet, setShowSheet] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [helpSection, setHelpSection] = useState("start");
  const [doorPreset, setDoorPreset] = useState(OPENING_PRESETS.door[0].id);
  const [windowPreset, setWindowPreset] = useState(OPENING_PRESETS.window[0].id);
  /** Service tools: the type decides the defaults; an override (or null) lasts until the type changes. */
  const [runTypeId, setRunTypeId] = useState(RUN_TYPES[0].id);
  const [runElevOverride, setRunElevOverride] = useState<number | null>(null);
  const [runFallOverride, setRunFallOverride] = useState<number | null>(null);
  const [deviceTypeId, setDeviceTypeId] = useState(DEVICE_TYPES[0].id);
  const [deviceMountOverride, setDeviceMountOverride] = useState<number | null>(null);

  const engineRef = useRef<BimEngine | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const onEngine = useCallback((e: BimEngine | null) => {
    engineRef.current = e;
  }, []);

  const marks = useMemo(() => computeMarks(model), [model]);
  // The chosen level can disappear (deleted, undone, AI edit) – fall back to the first one.
  const activeLevel =
    model.levels.find((l) => l.id === activeLevelChoice) ?? model.levels[0];
  const activeLevelId = activeLevel.id;
  // A selection only counts while its element still exists in the model.
  const selected = findElement(model, selectedChoice);
  const selectedId = selected ? selectedChoice : null;

  const opening = useMemo(() => {
    const preset =
      tool === "door"
        ? OPENING_PRESETS.door.find((p) => p.id === doorPreset)
        : OPENING_PRESETS.window.find((p) => p.id === windowPreset);
    return preset ?? OPENING_PRESETS.door[0];
  }, [tool, doorPreset, windowPreset]);

  // A service lens narrows the type lists to that discipline, so what you pick is what you see.
  const serviceLens = discipline !== "all" && discipline !== "architecture" ? discipline : null;
  const runTypePool = useMemo(() => {
    const list = serviceLens ? runTypesOf(serviceLens) : RUN_TYPES;
    return list.length > 0 ? list : RUN_TYPES;
  }, [serviceLens]);
  const deviceTypePool = useMemo(() => {
    const list = serviceLens ? deviceTypesOf(serviceLens) : DEVICE_TYPES;
    return list.length > 0 ? list : DEVICE_TYPES;
  }, [serviceLens]);
  const runType = runTypePool.find((t) => t.id === runTypeId) ?? runTypePool[0];
  const deviceType = deviceTypePool.find((t) => t.id === deviceTypeId) ?? deviceTypePool[0];
  const runElevation = runElevOverride ?? runType.defaultElevation;
  const runFallPct = runFallOverride ?? runType.defaultFall;
  const runSlope = -runFallPct / 100;
  const deviceElevation = deviceMountOverride ?? deviceType.mount;

  const chooseRunType = useCallback((id: string) => {
    setRunTypeId(id);
    setRunElevOverride(null);
    setRunFallOverride(null);
  }, []);

  const chooseDeviceType = useCallback((id: string) => {
    setDeviceTypeId(id);
    setDeviceMountOverride(null);
  }, []);

  const options: ToolOptions = useMemo(
    () => ({
      wallTypeId,
      wallHeight,
      columnWidth: column.w,
      columnDepth: column.d,
      columnHeight: column.h,
      opening: { width: opening.width, height: opening.height, sill: opening.sill },
      roofRise,
      roofOverhang,
      runTypeId: runType.id,
      runElevation,
      runSlope,
      deviceTypeId: deviceType.id,
      deviceElevation,
      snap,
      grid,
    }),
    [
      wallTypeId,
      wallHeight,
      column,
      opening,
      roofRise,
      roofOverhang,
      runType,
      runElevation,
      runSlope,
      deviceType,
      deviceElevation,
      snap,
      grid,
    ],
  );

  const cutHeight: number | null =
    viewMode === "plan" ? activeLevel.elevation + 1.2 : cutEnabled ? cutAbs : null;

  const engineState: EngineState = useMemo(
    () => ({
      model,
      activeLevelId: activeLevel.id,
      selectedId,
      tool,
      options,
      viewMode,
      levelMode,
      cutHeight,
      discipline,
    }),
    [model, activeLevel.id, selectedId, tool, options, viewMode, levelMode, cutHeight, discipline],
  );

  // ------------------------------------------------------------------ model edits
  const addElement = useCallback(
    (el: BimElement) => mutate((m) => ({ ...m, elements: [...m.elements, el] })),
    [mutate],
  );

  const updateElement = useCallback(
    (id: string, patch: Partial<BimElement>, key?: string) =>
      mutate(
        (m) => ({
          ...m,
          elements: m.elements.map((e) => (e.id === id ? ({ ...e, ...patch } as BimElement) : e)),
        }),
        key ?? `edit:${id}:${Object.keys(patch).join(",")}`,
      ),
    [mutate],
  );

  /** Moving a wall endpoint also drags the endpoints of walls joined to it. */
  const moveWallPoint = useCallback(
    (id: string, which: "start" | "end", pt: Vec2) =>
      mutate((m) => {
        const w = m.elements.find((e) => e.id === id);
        if (!w || !isWall(w)) return m;
        const old = w[which];
        return {
          ...m,
          elements: m.elements.map((e) => {
            if (!isWall(e)) return e;
            if (e.id === id) return which === "start" ? { ...e, start: pt } : { ...e, end: pt };
            if (e.levelId !== w.levelId) return e;
            let n = e;
            if (dist(n.start, old) < 0.02) n = { ...n, start: pt };
            if (dist(n.end, old) < 0.02) n = { ...n, end: pt };
            return n;
          }),
        };
      }, `wp:${id}:${which}`),
    [mutate],
  );

  const changeLevel = useCallback(
    (id: string, levelId: string) =>
      mutate((m) => ({
        ...m,
        elements: m.elements.map((e) =>
          e.id === id || ((isOpening(e) || isDevice(e)) && e.hostId === id)
            ? { ...e, levelId }
            : e,
        ),
      })),
    [mutate],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    mutate((m) => removeElement(m, selectedId));
    setSelectedChoice(null);
  }, [mutate, selectedId]);

  const updateLevel = useCallback(
    (id: string, patch: Partial<Level>) =>
      mutate(
        (m) => ({ ...m, levels: m.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)) }),
        `lvl:${id}:${Object.keys(patch).join(",")}`,
      ),
    [mutate],
  );

  const addLevel = useCallback(() => {
    const top = Math.max(...modelRef.current.levels.map((l) => l.elevation));
    const level: Level = {
      id: uid("lvl-"),
      name: `Level ${modelRef.current.levels.length + 1}`,
      elevation: Number((top + 3).toFixed(2)),
    };
    mutate((m) => ({ ...m, levels: [...m.levels, level] }));
    setActiveLevelChoice(level.id);
  }, [mutate]);

  const deleteLevel = useCallback(
    (id: string) => {
      const m = modelRef.current;
      if (m.levels.length <= 1) return;
      const count = m.elements.filter((e) => e.levelId === id).length;
      if (count > 0 && !window.confirm(`Delete this level and its ${count} element(s)?`)) return;
      mutate((cur) => ({
        levels: cur.levels.filter((l) => l.id !== id),
        elements: cur.elements.filter((e) => e.levelId !== id),
      }));
      if (activeLevelId === id) {
        setActiveLevelChoice(m.levels.find((l) => l.id !== id)!.id);
      }
    },
    [mutate, activeLevelId],
  );

  const selectTool = useCallback((t: ToolId) => {
    engineRef.current?.cancelDrawing();
    setTool(t);
    if (t !== "select") setSelectedChoice(null);
    // A service tool must not draw into the architecture lens – the new element would be ghosted.
    if (t === "run" || t === "device") setDiscipline((d) => (d === "architecture" ? "all" : d));
  }, []);

  const selectFromBrowser = useCallback((id: string) => {
    const el = findElement(modelRef.current, id);
    if (!el) return;
    setTool("select");
    setActiveLevelChoice(el.levelId);
    // Make sure the element is not hidden by the current discipline lens.
    const sys = systemOf(el);
    setDiscipline((d) => (d === "all" || d === sys ? d : sys === "architecture" ? "all" : sys));
    setSelectedChoice(id);
    setTab("properties");
    setPanelOpen(true);
  }, []);

  /** Tabs double as show/hide buttons: clicking the open tab collapses the panel. */
  const toggleTab = useCallback(
    (t: SideTab) => {
      if (panelOpen && tab === t) {
        setPanelOpen(false);
        return;
      }
      setTab(t);
      setPanelOpen(true);
    },
    [panelOpen, tab],
  );

  const openTab = useCallback((t: SideTab) => {
    setTab(t);
    setPanelOpen(true);
  }, []);

  /** AI change sets arrive as a complete next model, so they become one undo step. */
  const applyAiModel = useCallback(
    (next: BimModel, meta: { focusLevelId?: string | null; selectId?: string | null }) => {
      apply(next);
      if (meta.focusLevelId && next.levels.some((l) => l.id === meta.focusLevelId)) {
        setActiveLevelChoice(meta.focusLevelId);
      }
      if (meta.selectId && findElement(next, meta.selectId)) {
        setTool("select");
        setSelectedChoice(meta.selectId);
      }
    },
    [apply],
  );

  // ------------------------------------------------------------------ engine callbacks
  const callbacks: EngineCallbacks = {
    onSelect: (id) => {
      setSelectedChoice(id);
      if (id) {
        const el = findElement(modelRef.current, id);
        if (el && el.levelId !== activeLevel.id) setActiveLevelChoice(el.levelId);
        setTab("properties");
      }
    },
    onAddWall: (start, end) =>
      addElement({
        id: uid("w-"),
        type: "wall",
        levelId: activeLevel.id,
        typeId: wallTypeId,
        start,
        end,
        height: wallHeight,
      }),
    onAddColumn: (position) =>
      addElement({
        id: uid("c-"),
        type: "column",
        levelId: activeLevel.id,
        position,
        width: column.w,
        depth: column.d,
        height: column.h,
      }),
    onAddSlab: (points) =>
      tool === "roof"
        ? addElement({
            id: uid("r-"),
            type: "roof",
            levelId: activeLevel.id,
            points,
            rise: roofRise,
            overhang: roofOverhang,
          })
        : addElement({
            id: uid("s-"),
            type: "slab",
            levelId: activeLevel.id,
            points,
            thickness: slabThickness,
          }),
    onAddOpening: (hostId, offset) => {
      const host = findElement(modelRef.current, hostId);
      if (!host) return;
      addElement({
        id: uid("o-"),
        type: tool === "door" ? "door" : "window",
        levelId: host.levelId,
        hostId,
        offset,
        width: opening.width,
        height: opening.height,
        sill: tool === "door" ? 0 : opening.sill,
      });
    },
    onAddRun: (points) =>
      addElement({
        id: uid("sr-"),
        type: "run",
        levelId: activeLevel.id,
        system: runType.system,
        typeId: runType.id,
        points,
        elevation: runElevation,
        slope: runSlope,
      }),
    onAddDevice: (position, host) => {
      const hostWall = host ? findElement(modelRef.current, host.hostId) : undefined;
      addElement({
        id: uid("sd-"),
        type: "device",
        levelId: hostWall?.levelId ?? activeLevel.id,
        system: deviceType.system,
        typeId: deviceType.id,
        position,
        elevation: deviceElevation,
        ...(host ? { hostId: host.hostId, offset: host.offset } : {}),
      });
    },
    onStatus: (text) => {
      if (statusRef.current) statusRef.current.textContent = text;
    },
  };

  // ------------------------------------------------------------------ help
  /** Which help topic matches what the user is looking at right now. */
  const defaultHelpSection = () => {
    if (showSheet) return "sheets";
    if (showSchedule) return "schedules";
    if (tool !== "select") return "tools";
    if (tab === "assistant") return "ai";
    if (selectedId) return "properties";
    if (tab === "project") return "project";
    return "start";
  };
  const helpContextLabel = showSheet
    ? "You are looking at the issued drawing set"
    : showSchedule
      ? "The schedules panel is open"
      : tool !== "select"
        ? `The ${TOOLS.find((t) => t.id === tool)?.label ?? tool} tool is selected`
        : tab === "assistant"
          ? "The Assistant tab is open"
          : selectedId
            ? "An element is selected"
            : tab === "project"
              ? "The Project tab is open"
              : "Nothing is selected yet";

  const openHelp = (section?: string) => {
    setHelpSection(section ?? defaultHelpSection());
    setShowHelp(true);
  };

  // ------------------------------------------------------------------ keyboard
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
        if (e.key === "Escape" || e.key === "Enter") t.blur();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === "Escape") {
        // unwind one layer at a time: help, then panels, then drawing, then tool
        if (showHelp) {
          setShowHelp(false);
          return;
        }
        if (showSheet) {
          setShowSheet(false);
          return;
        }
        if (showSchedule) {
          setShowSchedule(false);
          return;
        }
        if (engineRef.current?.isDrawing()) engineRef.current.cancelDrawing();
        else if (tool !== "select") selectTool("select");
        else setSelectedChoice(null);
        return;
      }
      if (k === "?" || k === "h") {
        e.preventDefault();
        openHelp();
        return;
      }
      // a panel is in front of the model: no tool keys, no deleting behind it
      if (showSheet || showSchedule) return;
      if (e.key === "Enter") {
        engineRef.current?.finishDrawing();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
        return;
      }
      const found = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (found) selectTool(found.id);
    };
  });
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);

  // ------------------------------------------------------------------ render
  return (
    <div className="flex h-screen flex-col bg-slate-100 text-slate-800">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3">
        <Link
          href="/"
          title="All projects"
          className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <ArrowLeft size={18} />
        </Link>
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            nameRef.current = e.target.value;
            setSaveState("pending");
            version.current += 1;
          }}
          aria-label="Project name"
          className="w-56 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-slate-900 outline-none hover:border-slate-200 focus:border-blue-500 focus:bg-white"
        />
        <SaveBadge state={saveState} />

        <div className="mx-auto flex items-center gap-2">
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "3d", label: <><CubeIcon size={13} /> 3D</>, title: "Perspective 3D view" },
              { value: "plan", label: <><LayoutGrid size={13} /> Plan</>, title: "Floor plan (cut at 1.2 m)" },
            ]}
          />
          <button
            type="button"
            title="Zoom to fit"
            onClick={() => engineRef.current?.fit()}
            className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Maximize size={16} />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
            <Undo2 size={16} />
          </IconButton>
          <IconButton title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}>
            <Redo2 size={16} />
          </IconButton>
          <IconButton
            title="Export model as JSON"
            onClick={() =>
              downloadText(`${name || "model"}.json`, JSON.stringify(model, null, 2), "application/json")
            }
          >
            <Download size={16} />
          </IconButton>
          <button
            type="button"
            title="Export an IFC 4 file that opens in any IFC-compatible tool or viewer"
            onClick={() =>
              downloadText(
                `${name || "model"}.ifc`,
                modelToIfc(model, name || "Untitled project"),
                "application/x-step",
              )
            }
            className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            IFC
          </button>
          <button
            type="button"
            title="Issued drawing set: cover & index, plans, sections, elevations, schedules and service plans"
            onClick={() => {
              const next = !showSheet;
              setShowSheet(next);
              if (next) setShowSchedule(false); // never stack two panels
            }}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              showSheet ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <FileText size={14} /> Drawing set
          </button>
          <button
            type="button"
            title="Help (?) – what does this screen do?"
            onClick={() => openHelp()}
            className="ml-1 grid h-7 w-7 place-items-center rounded-full border border-slate-200 text-xs font-semibold text-slate-500 transition hover:border-blue-400 hover:text-blue-600"
          >
            ?
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showSchedule;
              setShowSchedule(next);
              if (next) setShowSheet(false); // never stack two panels
            }}
            className={`ml-1 flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              showSchedule
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Table2 size={14} /> Schedules
          </button>
          <button
            type="button"
            title={panelOpen ? "Hide the side panel (more room for the model)" : "Show the side panel"}
            aria-label={panelOpen ? "Hide side panel" : "Show side panel"}
            aria-pressed={panelOpen}
            onClick={() => setPanelOpen((v) => !v)}
            className={`ml-1 rounded-md p-1.5 transition ${
              panelOpen
                ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                : "bg-blue-600 text-white hover:bg-blue-700"
            }`}
          >
            {panelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-slate-200 bg-white py-2">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                title={`${t.label} (${t.key})`}
                onClick={() => selectTool(t.id)}
                className={`flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[9px] font-medium transition ${
                  active
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon size={18} />
                {t.label}
              </button>
            );
          })}
        </nav>

        <main className="relative min-w-0 flex-1 overflow-hidden">
          <Viewport state={engineState} callbacks={callbacks} onEngine={onEngine} />

          {/* context options bar */}
          {tool !== "select" && (
            <div className="absolute left-1/2 top-3 z-10 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur">
              {tool === "wall" && (
                <>
                  <SelectField
                    label="Type"
                    inline
                    value={wallTypeId}
                    options={WALL_TYPES.map((t) => ({ value: t.id, label: t.name }))}
                    onChange={setWallTypeId}
                  />
                  <NumberField label="Height" inline value={wallHeight} min={0.3} onChange={setWallHeight} />
                </>
              )}
              {tool === "column" && (
                <>
                  <NumberField label="W" inline min={0.05} value={column.w} onChange={(v) => setColumn((c) => ({ ...c, w: v }))} />
                  <NumberField label="D" inline min={0.05} value={column.d} onChange={(v) => setColumn((c) => ({ ...c, d: v }))} />
                  <NumberField label="H" inline min={0.3} value={column.h} onChange={(v) => setColumn((c) => ({ ...c, h: v }))} />
                </>
              )}
              {tool === "slab" && (
                <NumberField label="Thickness" inline min={0.05} value={slabThickness} onChange={setSlabThickness} />
              )}
              {tool === "roof" && (
                <>
                  <NumberField label="Rise" inline min={0.3} step={0.1} value={roofRise} onChange={setRoofRise} />
                  <NumberField
                    label="Overhang"
                    inline
                    min={0}
                    step={0.05}
                    value={roofOverhang}
                    onChange={setRoofOverhang}
                  />
                </>
              )}
              {tool === "door" && (
                <SelectField
                  label="Door type"
                  inline
                  value={doorPreset}
                  options={OPENING_PRESETS.door.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={setDoorPreset}
                />
              )}
              {tool === "window" && (
                <SelectField
                  label="Window type"
                  inline
                  value={windowPreset}
                  options={OPENING_PRESETS.window.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={setWindowPreset}
                />
              )}
              {tool === "run" && (
                <>
                  <SelectField
                    label="Type"
                    inline
                    value={runType.id}
                    options={runTypePool.map((t) => ({ value: t.id, label: t.name }))}
                    onChange={chooseRunType}
                  />
                  <NumberField
                    label="Elevation"
                    inline
                    step={0.05}
                    value={runElevation}
                    onChange={setRunElevOverride}
                  />
                  <NumberField
                    label="Fall"
                    unit="%"
                    inline
                    step={0.5}
                    value={runFallPct}
                    onChange={setRunFallOverride}
                  />
                </>
              )}
              {tool === "device" && (
                <>
                  <SelectField
                    label="Type"
                    inline
                    value={deviceType.id}
                    options={deviceTypePool.map((t) => ({ value: t.id, label: t.name }))}
                    onChange={chooseDeviceType}
                  />
                  <NumberField
                    label="Height"
                    inline
                    step={0.05}
                    value={deviceElevation}
                    onChange={setDeviceMountOverride}
                  />
                  <span className="text-xs text-slate-500">
                    {deviceType.wallHosted ? "Wall-hosted – hover a wall" : "Free-standing – click to place"}
                  </span>
                </>
              )}
              {(tool === "wall" ||
                tool === "column" ||
                tool === "slab" ||
                tool === "run" ||
                tool === "device") && <Toggle checked={snap} onChange={setSnap} label="Snap" />}
            </div>
          )}

          {/* view chip */}
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-xs shadow-sm backdrop-blur">
            <span className="font-semibold text-slate-800">{activeLevel.name}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500">{viewMode === "plan" ? "Floor plan" : "3D view"}</span>
            {discipline !== "all" && (
              <span className="flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    background:
                      discipline === "architecture" ? "#94a3b8" : systemDef(discipline).color,
                  }}
                />
                {disciplineLabel(discipline)}
              </span>
            )}
            {cutHeight !== null && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                cut @ {cutHeight.toFixed(2)} m
              </span>
            )}
          </div>

          {/* status */}
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[70%] space-y-1">
            <div
              ref={statusRef}
              className="w-fit rounded-md bg-slate-900/85 px-2.5 py-1 text-xs text-white empty:hidden"
            />
            <div className="flex w-fit items-center gap-2 rounded-md bg-white/85 px-2.5 py-1 text-[11px] text-slate-500 backdrop-blur">
              <span>{TOOL_HINT[tool]}</span>
              <button
                type="button"
                title="What should I do here?"
                onClick={() => openHelp(tool !== "select" ? "tools" : "start")}
                className="pointer-events-auto grid h-4 w-4 shrink-0 place-items-center rounded-full border border-slate-300 text-[10px] font-semibold text-slate-500 transition hover:border-blue-400 hover:text-blue-600"
              >
                ?
              </button>
            </div>
          </div>

          {showSchedule && (
            <SchedulePanel model={model} projectName={name} onClose={() => setShowSchedule(false)} />
          )}
          {showSheet && (
            <DrawingSetPanel
              model={model}
              projectName={name}
              initialMeta={sheetMeta}
              activeLevelId={activeLevel.id}
              onMetaChange={changeSheetMeta}
              onClose={() => setShowSheet(false)}
            />
          )}
        </main>

        <aside
          className={`flex shrink-0 flex-col border-l border-slate-200 bg-white ${
            panelOpen ? (tab === "assistant" ? "w-[380px]" : "w-80") : "w-11"
          }`}
        >
          {/* Kept mounted while the panel is collapsed so a pending AI proposal / chat survives. */}
          <div className={`flex min-h-0 flex-1 flex-col ${panelOpen ? "" : "hidden"}`}>
            <div className="flex border-b border-slate-200">
              {SIDE_TABS.map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={
                      active
                        ? `Hide the ${t.label} panel – more room for the model`
                        : `Show the ${t.label} panel`
                    }
                    aria-pressed={active}
                    onClick={() => toggleTab(t.id)}
                    className={`flex min-w-0 flex-1 items-center justify-center gap-1 border-b-2 px-2 py-2.5 text-xs font-semibold capitalize transition ${
                      active
                        ? "border-blue-600 text-blue-700"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Icon size={12} className="shrink-0" />
                    <span className="truncate">{t.id}</span>
                  </button>
                );
              })}
              <button
                type="button"
                title={`Help for the ${tab} panel`}
                onClick={() =>
                  openHelp(tab === "properties" ? "properties" : tab === "project" ? "project" : "ai")
                }
                className="border-b-2 border-transparent px-3 text-sm font-semibold text-slate-400 transition hover:text-blue-600"
              >
                ?
              </button>
            </div>
            <div
              className={`min-h-0 flex-1 ${tab === "assistant" ? "overflow-hidden" : "overflow-y-auto"}`}
            >
              {tab === "properties" ? (
                <PropertiesPanel
                  model={model}
                  selected={selected}
                  marks={marks}
                  onUpdate={updateElement}
                  onMoveWallPoint={moveWallPoint}
                  onChangeLevel={changeLevel}
                  onDelete={deleteSelected}
                />
              ) : tab === "project" ? (
                <ProjectPanel
                  model={model}
                  marks={marks}
                  activeLevelId={activeLevel.id}
                  selectedId={selectedId}
                  levelMode={levelMode}
                  discipline={discipline}
                  cutEnabled={cutEnabled}
                  cutHeight={cutAbs}
                  planMode={viewMode === "plan"}
                  snap={snap}
                  grid={grid}
                  onActiveLevel={setActiveLevelChoice}
                  onUpdateLevel={updateLevel}
                  onAddLevel={addLevel}
                  onDeleteLevel={deleteLevel}
                  onLevelMode={setLevelMode}
                  onDiscipline={setDiscipline}
                  onCutEnabled={(v) => {
                    if (v) setCutAbs(Number((activeLevel.elevation + 1.2).toFixed(2)));
                    setCutEnabled(v);
                  }}
                  onCutHeight={setCutAbs}
                  onSnap={setSnap}
                  onGrid={setGrid}
                  onSelect={selectFromBrowser}
                />
              ) : null}
              {/* Kept mounted while hidden so a pending proposal / chat survives tab switches. */}
              <div className={tab === "assistant" ? "h-full" : "hidden"}>
                <AiPanel
                  projectId={projectId}
                  projectName={name}
                  model={model}
                  activeLevelId={activeLevel.id}
                  selectedId={selectedId}
                  onApplyModel={applyAiModel}
                />
              </div>
            </div>
          </div>

          {/* Collapsed rail: one "show" button per panel, so the model gets the full width. */}
          {!panelOpen && (
            <div className="flex flex-col items-center gap-1 py-2">
              {SIDE_TABS.map((t) => {
                const Icon = t.icon;
                const current = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={`Show the ${t.label} panel`}
                    aria-label={`Show ${t.label} panel`}
                    onClick={() => openTab(t.id)}
                    className={`relative grid h-9 w-9 place-items-center rounded-lg transition ${
                      current
                        ? "bg-blue-50 text-blue-600 hover:bg-blue-100"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon size={17} />
                    {t.id === "properties" && selectedId && (
                      <span
                        title="An element is selected"
                        className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-blue-600"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {showHelp && (
        <HelpPanel
          section={helpSection}
          context={helpContextLabel}
          onSection={setHelpSection}
          onClose={() => setShowHelp(false)}
        />
      )}
    </div>
  );
}

function IconButton({
  title,
  onClick,
  disabled,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function SaveBadge({ state }: { state: SaveState }) {
  const map = {
    saved: { icon: <Check size={12} />, text: "Saved", cls: "text-emerald-600" },
    pending: { icon: <Loader2 size={12} className="animate-spin" />, text: "Unsaved changes", cls: "text-slate-500" },
    saving: { icon: <Loader2 size={12} className="animate-spin" />, text: "Saving…", cls: "text-slate-500" },
    error: { icon: <TriangleAlert size={12} />, text: "Save failed – retrying on next edit", cls: "text-red-600" },
  }[state];
  return (
    <span className={`flex items-center gap-1 text-xs ${map.cls}`}>
      {map.icon}
      {map.text}
    </span>
  );
}

