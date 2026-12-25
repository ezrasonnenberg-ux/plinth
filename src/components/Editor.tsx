"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AppWindow,
  Armchair,
  ArrowLeft,
  BrickWall,
  Check,
  DoorOpen,
  Download,
  EyeOff,
  FileText,
  Frame,
  Home,
  Layers,
  LayoutGrid,
  ListTree,
  Loader2,
  MapPin,
  Maximize,
  MousePointer2,
  Box as CubeIcon,
  ChevronDown,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  RectangleVertical,
  Redo2,
  Ruler,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Table2,
  Tag,
  TriangleAlert,
  Undo2,
  Waypoints,
} from "lucide-react";
import Viewport from "./Viewport";
import AiPanel from "./AiPanel";
import PropertiesPanel from "./PropertiesPanel";
import ProjectPanel from "./ProjectPanel";
import SystemsPanel from "./SystemsPanel";
import MiniMap from "./MiniMap";
import SchedulePanel from "./SchedulePanel";
import ChecksPanel from "./ChecksPanel";
import DrawingSetPanel from "./DrawingSetPanel";
import HelpPanel from "./HelpPanel";
import { NumberField, Segmented, SelectField, Toggle } from "./ui";
import type { BimEngine, EngineCallbacks, EngineState } from "@/lib/bim/engine";
import type {
  BimElement,
  BimModel,
  CameraView,
  Discipline,
  ItemCategory,
  Level,
  LevelMode,
  RenderStyle,
  SectionAxis,
  SectionCut,
  ServiceSystem,
  ToolId,
  ToolOptions,
  Vec2,
  ViewMode,
} from "@/lib/bim/types";
import {
  DEFAULT_BUILDING_COLOR,
  DEVICE_TYPES,
  EARTHY_BUILDING_COLORS,
  OPENING_PRESETS,
  RUN_TYPES,
  WALL_TYPES,
  computeMarks,
  deviceTypesOf,
  disciplineLabel,
  isDevice,
  isOpening,
  isWall,
  itemTypesOf,
  nextRoomName,
  runTypesOf,
  systemDef,
  systemOf,
} from "@/lib/bim/types";
import type { SavedViewpoint } from "@/lib/bim/viewpoints";
import { modelBounds } from "@/lib/bim/drawings/footprint";
import { MEMBER_ARC_MIN_RISE, dist, findElement, removeElement } from "@/lib/bim/rules";
import { uid } from "@/lib/bim/id";
import { modelToIfc } from "@/lib/bim/ifc";
import type { SheetMeta } from "@/lib/bim/drawings/types";
import type { ProjectBrief } from "@/lib/bim/brief";
import { DEFAULT_REGION, type RegionCode } from "@/lib/code/jurisdictions";
import { downloadText } from "@/lib/download";

type SaveState = "saved" | "pending" | "saving" | "error";

const TOOLS: { id: ToolId; label: string; key: string; icon: typeof BrickWall; group: "core" | "arch" | "open" | "mep" | "tool" }[] = [
  { id: "select", label: "Select", key: "V", icon: MousePointer2, group: "core" },
  { id: "wall", label: "Wall", key: "W", icon: BrickWall, group: "arch" },
  { id: "column", label: "Column", key: "C", icon: RectangleVertical, group: "arch" },
  { id: "item", label: "Item", key: "I", icon: Frame, group: "arch" },
  { id: "slab", label: "Floor", key: "F", icon: Square, group: "arch" },
  { id: "roof", label: "Roof", key: "R", icon: Home, group: "arch" },
  { id: "room", label: "Room", key: "O", icon: Armchair, group: "arch" },
  { id: "door", label: "Door", key: "D", icon: DoorOpen, group: "open" },
  { id: "window", label: "Window", key: "N", icon: AppWindow, group: "open" },
  { id: "run", label: "Run", key: "P", icon: Waypoints, group: "mep" },
  { id: "device", label: "Device", key: "E", icon: Plug, group: "mep" },
  { id: "measure", label: "Measure", key: "M", icon: Ruler, group: "tool" },
  { id: "section", label: "Section", key: "X", icon: Scissors, group: "tool" },
];

/** Construction-item catalogue, grouped so the tool bars list one category at a time. */
const PILLAR_TYPES = itemTypesOf("pillar");
const ITEM_POOLS: Record<"beam" | "joint", ReturnType<typeof itemTypesOf>> = {
  beam: itemTypesOf("beam"),
  joint: itemTypesOf("joint"),
};

type SideTab = "properties" | "project" | "systems" | "assistant";

const SIDE_TABS: { id: SideTab; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "properties", label: "Properties", icon: SlidersHorizontal },
  { id: "project", label: "Project", icon: ListTree },
  { id: "systems", label: "Systems", icon: Layers },
  { id: "assistant", label: "Assistant", icon: Sparkles },
];

const TOOL_HINT: Record<ToolId, string> = {
  select:
    "Click an element to select it · right-click for actions · drag to orbit · right-drag to pan · scroll to zoom",
  wall: "Click to start a wall, click again to continue the chain · Shift = orthogonal · Esc = finish",
  column: "Click to place a column",
  item: "Beams: click the start and end points (a Rise arcs the member) · Joints: click to place the plate or bracket",
  slab: "Click the floor corners · click the first corner or press Enter to close",
  roof: "Click the roof footprint corners · click the first corner or press Enter to close",
  room: "Click the room corners · click the first corner or press Enter to close · name it in Properties",
  door: "Hover a wall and click to insert a door",
  window: "Hover a wall and click to insert a window",
  run: "Click points along the route at the run elevation · Shift = orthogonal · Enter or click the last point = finish · Esc = cancel",
  device: "Hover a wall and click for wall-hosted devices · free-standing devices place at the clicked point",
  measure:
    "Click points to measure on the active level plane · snaps to endpoints and the grid · Esc clears the tape",
  section: "Hover a surface and click to cut along its face · Esc returns to Select",
};

interface Props {
  projectId: number;
  initialName: string;
  initialModel: BimModel;
  /** Issue information for the drawing set (revision, status, author …), stored with the project. */
  initialMeta?: Partial<SheetMeta> | null;
  /** Building-regulations region stored on the project; defaults when the project has none. */
  initialRegion?: RegionCode | null;
  /** The brief the project was created from; absent on a blank canvas. */
  initialBrief?: ProjectBrief | null;
  /** Saved viewpoints stored with the project. */
  initialViewpoints?: SavedViewpoint[];
  /** Selected earthy colour for default exterior walls (`brick-300`). */
  initialBuildingColor?: string | null;
}

export default function Editor({
  projectId,
  initialName,
  initialModel,
  initialMeta,
  initialRegion,
  initialBrief,
  initialViewpoints,
  initialBuildingColor,
}: Props) {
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
  /** Building-regulations region the project is checked against; saved with the metadata. */
  const [region, setRegion] = useState<RegionCode>(initialRegion ?? DEFAULT_REGION);
  const regionRef = useRef<RegionCode>(initialRegion ?? DEFAULT_REGION);
  /** Earthy colour applied to the default exterior walls (`brick-300`). */
  const [buildingColor, setBuildingColor] = useState<string>(
    initialBuildingColor ?? DEFAULT_BUILDING_COLOR,
  );
  const buildingColorRef = useRef<string>(initialBuildingColor ?? DEFAULT_BUILDING_COLOR);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [cursorReadout, setCursorReadout] = useState<{ text: string; x: number; y: number } | null>(null);
  const colorMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Close top-bar popovers when clicking outside them
  useEffect(() => {
    if (!colorPickerOpen && !exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (colorPickerOpen && colorMenuRef.current && !colorMenuRef.current.contains(target)) {
        setColorPickerOpen(false);
      }
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [colorPickerOpen, exportMenuOpen]);
  /** Project brief (what the client asked for); saved with the metadata, null when none. */
  const [brief, setBrief] = useState<ProjectBrief | null>(initialBrief ?? null);
  const briefRef = useRef<ProjectBrief | null>(initialBrief ?? null);
  /** Saved viewpoints (camera + view state); stored with the metadata like the region. */
  const [viewpoints, setViewpoints] = useState<SavedViewpoint[]>(initialViewpoints ?? []);
  const viewpointsRef = useRef<SavedViewpoint[]>(initialViewpoints ?? []);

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

  /** Region edited in the Project tab; saved with the metadata like any other change. */
  const changeRegion = useCallback((next: RegionCode) => {
    regionRef.current = next;
    setRegion(next);
    version.current += 1;
    setSaveState("pending");
  }, []);

  /** The brief edited in the Project tab; saved with the metadata like any other change. */
  const changeBrief = useCallback((next: ProjectBrief | null) => {
    briefRef.current = next;
    setBrief(next);
    version.current += 1;
    setSaveState("pending");
  }, []);

  /** Viewpoints edited in the Project tab; saved with the metadata like any other change. */
  const changeViewpoints = useCallback((next: SavedViewpoint[]) => {
    viewpointsRef.current = next;
    setViewpoints(next);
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
          body: JSON.stringify({
            name,
            model,
            meta: {
              ...(sheetMeta ?? {}),
              region,
              viewpoints,
              buildingColor,
              ...(brief ? { brief } : {}),
            },
          }),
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
  }, [model, name, projectId, sheetMeta, region, viewpoints, buildingColor, brief]);

  // Flush unsaved edits if the editor is closed (e.g. navigating back to the project list).
  useEffect(() => {
    return () => {
      if (version.current === savedVersion.current) return;
      fetch(`/api/projects/${projectId}`, {
        method: "PUT",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: nameRef.current,
          model: modelRef.current,
          meta: {
            ...(sheetMetaRef.current ?? {}),
            region: regionRef.current,
            viewpoints: viewpointsRef.current,
            buildingColor: buildingColorRef.current,
            ...(briefRef.current ? { brief: briefRef.current } : {}),
          },
        }),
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
  const [renderStyle, setRenderStyle] = useState<RenderStyle>("rendered");
  const [sunTime, setSunTime] = useState<number>(14.5);
  const [levelMode, setLevelMode] = useState<LevelMode>("all");
  /** Discipline lens – editor-local view state, like viewMode (never saved). */
  const [discipline, setDiscipline] = useState<Discipline>("all");
  const [activeLevelChoice, setActiveLevelChoice] = useState(
    [...initialModel.levels].sort((a, b) => a.elevation - b.elevation)[0].id,
  );
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [extraSelected, setExtraSelected] = useState<string[]>([]);
  const selectedIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedChoice && findElement(model, selectedChoice)) ids.add(selectedChoice);
    for (const id of extraSelected) {
      if (findElement(model, id)) ids.add(id);
    }
    return [...ids];
  }, [model, selectedChoice, extraSelected]);
  const [tab, setTab] = useState<SideTab>("properties");
  /** The right-hand panel can be collapsed to a slim rail to give the model the whole width. */
  const [panelOpen, setPanelOpen] = useState(true);
  const [showSchedule, setShowSchedule] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [cutEnabled, setCutEnabled] = useState(false);
  const [cutAbs, setCutAbs] = useState(1.5);
  /** User-defined section cuts (view state, saved in viewpoints). */
  const [sections, setSections] = useState<SectionCut[]>([]);
  /** Elements hidden individually from the context menu. */
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  /** Camera snapshot handed to the engine when a saved viewpoint is restored. */
  const [restoreView, setRestoreView] = useState<{ nonce: number; view: CameraView } | null>(null);
  /** Right-click context menu: the picked element (or null on empty space) and cursor position. */
  const [contextMenu, setContextMenu] = useState<{
    id: string | null;
    x: number;
    y: number;
  } | null>(null);
  const [showMiniMap, setShowMiniMap] = useState(true);
  /** Room name labels in the viewport (editor-local, like showMiniMap). */
  const [showLabels, setShowLabels] = useState(true);
  /** A freshly drawn room whose name field should grab focus once. */
  const [nameFocusId, setNameFocusId] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);
  const [grid, setGrid] = useState(0.25);
  const [wallTypeId, setWallTypeId] = useState(WALL_TYPES[0].id);
  const [wallHeight, setWallHeight] = useState(3);
  const [column, setColumn] = useState(() => {
    const t = PILLAR_TYPES[0];
    return { w: t.width, d: t.depth, h: t.defaultHeight || 2.8 };
  });
  /** Pillar catalogue entry used by the column tool – the item is the column's type. */
  const [columnTypeId, setColumnTypeId] = useState(PILLAR_TYPES[0].id);
  /** Item tool: beams sweep between two clicks, joints are point items. */
  const [itemCategory, setItemCategory] = useState<"beam" | "joint">("beam");
  const [itemTypeId, setItemTypeId] = useState(ITEM_POOLS.beam[0].id);
  const [itemElevOverride, setItemElevOverride] = useState<number | null>(null);
  const [itemRiseOverride, setItemRiseOverride] = useState<number | null>(null);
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
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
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
  // Catalogue items act as types: the placed element keeps its own dimensions,
  // the item supplies the section shape, material and colour.
  const pillarType = PILLAR_TYPES.find((t) => t.id === columnTypeId) ?? PILLAR_TYPES[0];
  const itemTypePool = ITEM_POOLS[itemCategory];
  const itemType = itemTypePool.find((t) => t.id === itemTypeId) ?? itemTypePool[0];
  const itemElevation = itemElevOverride ?? itemType.defaultElevation;
  const itemRise = itemRiseOverride ?? 0;

  const chooseRunType = useCallback((id: string) => {
    setRunTypeId(id);
    setRunElevOverride(null);
    setRunFallOverride(null);
  }, []);

  const chooseDeviceType = useCallback((id: string) => {
    setDeviceTypeId(id);
    setDeviceMountOverride(null);
  }, []);

  /** A new pillar type resets W/D/H to its catalogue defaults; the fields still edit the instance. */
  const choosePillarType = useCallback((id: string) => {
    const t = PILLAR_TYPES.find((x) => x.id === id) ?? PILLAR_TYPES[0];
    setColumnTypeId(t.id);
    setColumn({ w: t.width, d: t.depth, h: t.defaultHeight || 2.8 });
  }, []);

  const chooseItemCategory = useCallback((category: ItemCategory) => {
    if (category === "pillar") return;
    setItemCategory(category);
    setItemTypeId(ITEM_POOLS[category][0].id);
    setItemElevOverride(null);
    setItemRiseOverride(null);
  }, []);

  const chooseItemType = useCallback((id: string) => {
    setItemTypeId(id);
    setItemElevOverride(null);
    setItemRiseOverride(null);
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
      itemTypeId: itemType.id,
      itemElevation,
      itemRise,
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
      itemType,
      itemElevation,
      itemRise,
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
      selectedIds,
      tool,
      options,
      viewMode,
      levelMode,
      cutHeight,
      discipline,
      sections,
      hiddenIds,
      showLabels,
      renderStyle,
      sunTime,
      buildingColor,
      restoreView,
    }),
    [
      model,
      activeLevel.id,
      selectedId,
      selectedIds,
      tool,
      options,
      viewMode,
      levelMode,
      cutHeight,
      discipline,
      sections,
      hiddenIds,
      showLabels,
      renderStyle,
      sunTime,
      buildingColor,
      restoreView,
    ],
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
    const targets = selectedIds.length > 0 ? selectedIds : selectedId ? [selectedId] : [];
    if (targets.length === 0) return;
    mutate((m) => targets.reduce((cur, id) => removeElement(cur, id), m));
    const drop = new Set(targets);
    setHiddenIds((cur) => cur.filter((h) => !drop.has(h)));
    setSelectedChoice(null);
    setExtraSelected([]);
  }, [mutate, selectedId, selectedIds]);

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
    // …or hidden individually from the context menu.
    setHiddenIds((cur) => (cur.includes(id) ? cur.filter((h) => h !== id) : cur));
    setSelectedChoice(id);
    setTab("properties");
    setPanelOpen(true);
  }, []);

  // ------------------------------------------------------------------ sections, context menu, viewpoints

  const addSection = useCallback(
    (axis: SectionAxis) => {
      const bounds = modelBounds(modelRef.current);
      const elevation =
        modelRef.current.levels.find((l) => l.id === activeLevelId)?.elevation ?? 0;
      const offset =
        axis === "x"
          ? (bounds.x0 + bounds.x1) / 2
          : axis === "z"
            ? (bounds.z0 + bounds.z1) / 2
            : elevation + 1.2;
      setSections((cur) => [
        ...cur,
        {
          id: uid("sec-"),
          axis,
          offset: Number(offset.toFixed(2)),
          // Horizontal cuts keep the plan below; vertical cuts start from the camera side.
          flip: axis !== "y",
        },
      ]);
    },
    [activeLevelId],
  );

  const updateSection = useCallback((cut: SectionCut) => {
    setSections((cur) => cur.map((s) => (s.id === cut.id ? cut : s)));
  }, []);

  const removeSection = useCallback((id: string) => {
    setSections((cur) => cur.filter((s) => s.id !== id));
  }, []);

  const toggleFaceCut = useCallback(() => {
    selectTool(tool === "section" ? "select" : "section");
  }, [tool, selectTool]);

  /** Systems explorer: frame a discipline on the active level (and show it). */
  const focusSystem = useCallback((ids: string[], system: ServiceSystem) => {
    setTool("select");
    setDiscipline(system);
    engineRef.current?.fit(ids);
  }, []);

  const menuHide = useCallback(
    (id: string) => {
      setHiddenIds((cur) => (cur.includes(id) ? cur : [...cur, id]));
      if (selectedChoice === id) setSelectedChoice(null);
      setContextMenu(null);
    },
    [selectedChoice],
  );

  const menuIsolate = useCallback((id: string) => {
    const el = findElement(modelRef.current, id);
    if (el) {
      const sys = systemOf(el);
      setDiscipline(sys);
    }
    setContextMenu(null);
  }, []);

  const menuFocus = useCallback((id: string) => {
    selectFromBrowser(id);
    setContextMenu(null);
    engineRef.current?.fit([id]);
  }, [selectFromBrowser]);

  // ------------------------------------------------------------------ viewpoints

  const saveViewpoint = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const viewpoint: SavedViewpoint = {
      id: uid("vp-"),
      name: `View ${viewpointsRef.current.length + 1}`,
      createdAt: new Date().toISOString(),
      camera: engine.cameraView(),
      activeLevelId,
      levelMode,
      discipline,
      cutEnabled,
      cutAbs,
      sections,
      hiddenIds,
      selectedId,
    };
    changeViewpoints([...viewpointsRef.current, viewpoint]);
  }, [
    activeLevelId,
    levelMode,
    discipline,
    cutEnabled,
    cutAbs,
    sections,
    hiddenIds,
    selectedId,
    changeViewpoints,
  ]);

  const loadViewpoint = useCallback((vp: SavedViewpoint) => {
    const current = modelRef.current;
    setTool("select");
    setViewMode(vp.camera.mode);
    setLevelMode(vp.levelMode);
    setDiscipline(vp.discipline);
    setCutEnabled(vp.cutEnabled);
    setCutAbs(vp.cutAbs);
    setSections(vp.sections);
    setHiddenIds(vp.hiddenIds);
    if (current.levels.some((l) => l.id === vp.activeLevelId)) setActiveLevelChoice(vp.activeLevelId);
    setSelectedChoice(vp.selectedId && findElement(current, vp.selectedId) ? vp.selectedId : null);
    // A fresh nonce asks the engine to restore the saved camera once.
    setRestoreView({ nonce: Date.now() + Math.floor(Math.random() * 1000), view: vp.camera });
    setContextMenu(null);
  }, []);

  const renameViewpoint = useCallback(
    (id: string, name: string) => {
      changeViewpoints(viewpointsRef.current.map((v) => (v.id === id ? { ...v, name } : v)));
    },
    [changeViewpoints],
  );

  const deleteViewpoint = useCallback(
    (id: string) => {
      changeViewpoints(viewpointsRef.current.filter((v) => v.id !== id));
    },
    [changeViewpoints],
  );

  /** Close the context menu on any pointer press outside it. */
  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (e: PointerEvent) => {
      if (
        contextMenuRef.current &&
        e.target instanceof Node &&
        contextMenuRef.current.contains(e.target)
      ) {
        return;
      }
      setContextMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [contextMenu]);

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

  /** The new room's name field has taken focus; do not steal it again. */
  const clearNameFocus = useCallback(() => setNameFocusId(null), []);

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
    onSelect: (id, additive) => {
      if (additive && id) {
        if (selectedIds.includes(id)) {
          const rest = selectedIds.filter((x) => x !== id);
          setSelectedChoice(rest[rest.length - 1] ?? null);
          setExtraSelected(rest.slice(0, -1));
        } else {
          setExtraSelected((cur) => (selectedChoice ? [...new Set([...cur, selectedChoice])] : cur));
          setSelectedChoice(id);
        }
        return;
      }
      setExtraSelected([]);
      setSelectedChoice(id);
      if (id) {
        const el = findElement(modelRef.current, id);
        if (el && el.levelId !== activeLevel.id) setActiveLevelChoice(el.levelId);
        setTab("properties");
      }
    },
    onMoveWallPoint: (id, which, pt) => moveWallPoint(id, which, pt),
    onMoveElement: (id, pt) => updateElement(id, { position: pt } as Partial<BimElement>, `move:${id}`),
    onMoveOpening: (id, offset) => updateElement(id, { offset } as Partial<BimElement>, `opoff:${id}`),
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
        typeId: pillarType.id,
        position,
        width: column.w,
        depth: column.d,
        height: column.h,
      }),
    onAddMember: (start, end) => {
      const span = dist(start, end);
      // An arch tops out at a half-circle; the ghost clamps the same way, so the
      // placed member matches the preview.
      const want = itemCategory === "beam" ? itemRise : 0;
      const rise = Math.sign(want) * Math.min(Math.abs(want), span / 2);
      addElement({
        id: uid("bm-"),
        type: "member",
        levelId: activeLevel.id,
        typeId: itemType.id,
        start,
        end,
        width: itemType.width,
        depth: itemType.depth,
        elevation: itemElevation,
        ...(Math.abs(rise) >= MEMBER_ARC_MIN_RISE ? { rise } : {}),
      });
    },
    onAddComponent: (position) =>
      addElement({
        id: uid("j-"),
        type: "component",
        levelId: activeLevel.id,
        typeId: itemType.id,
        position,
        rotation: 0,
        elevation: itemElevation,
        width: itemType.width,
        depth: itemType.depth,
        height: itemType.defaultHeight,
      }),
    onAddSlab: (points) => {
      if (tool === "roof") {
        addElement({
          id: uid("r-"),
          type: "roof",
          levelId: activeLevel.id,
          points,
          rise: roofRise,
          overhang: roofOverhang,
        });
        return;
      }
      if (tool === "room") {
        // A room is a named region: select it and put the cursor in the name
        // field so it can be called "Lounge" while the sketch is still fresh.
        const id = uid("rm-");
        addElement({
          id,
          type: "room",
          levelId: activeLevel.id,
          name: nextRoomName(modelRef.current),
          points,
        });
        setSelectedChoice(id);
        setTab("properties");
        setPanelOpen(true);
        setNameFocusId(id);
        return;
      }
      addElement({
        id: uid("s-"),
        type: "slab",
        levelId: activeLevel.id,
        points,
        thickness: slabThickness,
      });
    },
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
    onContextMenu: (id, x, y) => setContextMenu({ id, x, y }),
    onAddSection: (cut) => {
      setSections((cur) => [...cur, cut]);
      setTool("select");
    },
    onCursorReadout: setCursorReadout,
  };

  // ------------------------------------------------------------------ help
  /** Which help topic matches what the user is looking at right now. */
  const defaultHelpSection = () => {
    if (showSheet) return "sheets";
    if (showSchedule) return "schedules";
    if (showChecks) return "checks";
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
      : showChecks
        ? "The building regulations checks panel is open"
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
      if (mod && k === "s") {
        e.preventDefault();
        setSaveState((prev) => (prev === "saved" ? "saved" : "pending"));
        version.current += 1;
        return;
      }
      if (mod && k === "d") {
        e.preventDefault();
        const cur = selectedId ? findElement(modelRef.current, selectedId) : undefined;
        if (cur && !isOpening(cur)) {
          const offset = 0.6;
          const dupId = uid(cur.type);
          const shifted: BimElement =
            cur.type === "wall" || cur.type === "member"
              ? {
                  ...cur,
                  id: dupId,
                  start: [cur.start[0] + offset, cur.start[1] + offset],
                  end: [cur.end[0] + offset, cur.end[1] + offset],
                }
              : cur.type === "column" || cur.type === "component"
                ? {
                    ...cur,
                    id: dupId,
                    position: [cur.position[0] + offset, cur.position[1] + offset],
                  }
                : cur.type === "device"
                  ? {
                      ...cur,
                      id: dupId,
                      hostId: undefined,
                      offset: undefined,
                      position: [cur.position[0] + offset, cur.position[1] + offset],
                    }
                  : cur.type === "slab" || cur.type === "roof" || cur.type === "room" || cur.type === "run"
                    ? {
                        ...cur,
                        id: dupId,
                        points: cur.points.map(([px, pz]) => [px + offset, pz + offset]),
                      }
                    : cur;
          if (shifted.id !== cur.id) {
            mutate((m) => ({ ...m, elements: [...m.elements, shifted] }));
            setSelectedChoice(dupId);
          }
        }
        return;
      }
      if (mod || e.altKey) return;
      // Route digits / '.' / Backspace / Enter / Escape to mid-stroke typed length input first
      if (engineRef.current?.handleLengthKey(e.key)) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        // unwind one layer at a time: popovers, menu, help, panels, drawing, then tool
        if (colorPickerOpen) {
          setColorPickerOpen(false);
          return;
        }
        if (exportMenuOpen) {
          setExportMenuOpen(false);
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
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
        if (showChecks) {
          setShowChecks(false);
          return;
        }
        if (engineRef.current?.isDrawing()) engineRef.current.cancelDrawing();
        else if (tool !== "select") selectTool("select");
        else {
          setSelectedChoice(null);
          setExtraSelected([]);
        }
        return;
      }
      if (k === "?" || k === "h") {
        e.preventDefault();
        openHelp();
        return;
      }
      // a panel is in front of the model: no tool keys, no deleting behind it
      if (showSheet || showSchedule || showChecks) return;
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
  const menuTargetId = contextMenu?.id ?? null;
  const menuElement = menuTargetId ? findElement(model, menuTargetId) : null;
  const menuSystem = menuElement ? systemOf(menuElement) : null;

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
          {viewMode === "3d" && (
            <>
              <Segmented
                value={renderStyle}
                onChange={setRenderStyle}
                options={[
                  { value: "rendered", label: "Rendered", title: "PBR materials, IBL, sky & ambient occlusion" },
                  { value: "drafting", label: "Drafting", title: "Crisp CAD edges & flat drafting light" },
                ]}
              />
              {renderStyle === "rendered" && (
                <label
                  title="Sun time of day"
                  className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600"
                >
                  <Sun size={13} className="shrink-0 text-amber-500" />
                  <input
                    type="range"
                    min={6.5}
                    max={18.5}
                    step={0.25}
                    value={sunTime}
                    onChange={(e) => setSunTime(Number(e.target.value))}
                    aria-label="Sun time of day"
                    className="h-1 w-16 cursor-pointer accent-amber-500"
                  />
                  <span className="w-9 tabular-nums text-slate-500">
                    {`${String(Math.floor(sunTime)).padStart(2, "0")}:${String(
                      Math.round((sunTime % 1) * 60),
                    ).padStart(2, "0")}`}
                  </span>
                </label>
              )}
              <div ref={colorMenuRef} className="relative">
                <button
                  type="button"
                  title="Exterior building colour"
                  aria-expanded={colorPickerOpen}
                  onClick={() => {
                    setColorPickerOpen((v) => !v);
                    setExportMenuOpen(false);
                  }}
                  className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <Palette size={13} className="shrink-0 text-slate-500" />
                  <span
                    className="h-3.5 w-3.5 rounded-sm border border-black/15"
                    style={{ backgroundColor: buildingColor }}
                  />
                </button>
                {colorPickerOpen && (
                  <div
                    role="menu"
                    aria-label="Exterior building colours"
                    className="absolute left-0 top-full z-40 mt-1.5 w-56 rounded-lg border border-slate-200 bg-white p-2.5 shadow-lg"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Exterior colour
                      </p>
                      <span className="truncate text-[11px] font-medium text-slate-600">
                        {EARTHY_BUILDING_COLORS.find((c) => c.hex === buildingColor)?.name ?? "Custom"}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {EARTHY_BUILDING_COLORS.map((c) => {
                        const active = buildingColor === c.hex;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            title={c.name}
                            aria-label={c.name}
                            onClick={() => {
                              setBuildingColor(c.hex);
                              buildingColorRef.current = c.hex;
                              setSaveState("pending");
                              version.current += 1;
                              setColorPickerOpen(false);
                            }}
                            className={`h-7 w-full rounded-md border transition ${
                              active
                                ? "scale-105 border-blue-500 ring-2 ring-blue-500/30"
                                : "border-black/15 hover:scale-105 hover:border-slate-400"
                            }`}
                            style={{ backgroundColor: c.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
          <button
            type="button"
            title="Zoom to fit"
            onClick={() => engineRef.current?.fit()}
            className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Maximize size={16} />
          </button>
          <button
            type="button"
            title={showMiniMap ? "Hide the storey map" : "Show the storey map"}
            aria-pressed={showMiniMap}
            onClick={() => setShowMiniMap((v) => !v)}
            className={`rounded-md p-1.5 transition ${
              showMiniMap
                ? "bg-blue-50 text-blue-600 hover:bg-blue-100"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <MapPin size={16} />
          </button>
          <button
            type="button"
            title={showLabels ? "Hide room labels" : "Show room labels"}
            aria-pressed={showLabels}
            onClick={() => setShowLabels((v) => !v)}
            className={`rounded-md p-1.5 transition ${
              showLabels
                ? "bg-blue-50 text-blue-600 hover:bg-blue-100"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Tag size={16} />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
            <Undo2 size={16} />
          </IconButton>
          <IconButton title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}>
            <Redo2 size={16} />
          </IconButton>
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              title="Export model (JSON, IFC 4)"
              aria-expanded={exportMenuOpen}
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setColorPickerOpen(false);
              }}
              className="flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <Download size={14} /> Export <ChevronDown size={12} className="text-slate-400" />
            </button>
            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="Export options"
                className="absolute right-0 top-full z-40 mt-1.5 w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    downloadText(
                      `${name || "model"}.ifc`,
                      modelToIfc(model, name || "Untitled project"),
                      "application/x-step",
                    );
                    setExportMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-slate-700 transition hover:bg-slate-100"
                >
                  <span>IFC 4 (.ifc)</span>
                  <span className="text-[10px] text-slate-400">BIM</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    downloadText(
                      `${name || "model"}.json`,
                      JSON.stringify(model, null, 2),
                      "application/json",
                    );
                    setExportMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-slate-700 transition hover:bg-slate-100"
                >
                  <span>JSON (.json)</span>
                  <span className="text-[10px] text-slate-400">Data</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            title="Issued drawing set: cover & index, plans, sections, elevations, schedules and service plans"
            onClick={() => {
              const next = !showSheet;
              setShowSheet(next);
              if (next) {
                setShowSchedule(false); // never stack two panels
                setShowChecks(false);
              }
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
              if (next) {
                setShowSheet(false); // never stack two panels
                setShowChecks(false);
              }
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
            title="Building regulations checks for the project region"
            onClick={() => {
              const next = !showChecks;
              setShowChecks(next);
              if (next) {
                setShowSheet(false);
                setShowSchedule(false);
              }
            }}
            className={`ml-1 flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              showChecks ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <ShieldCheck size={14} /> Checks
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
        <nav className="flex w-14 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-slate-200 bg-white py-2">
          {TOOLS.map((t, i) => {
            const Icon = t.icon;
            const active = tool === t.id;
            const showDivider = i > 0 && TOOLS[i - 1].group !== t.group;
            return (
              <div key={t.id} className="flex w-full flex-col items-center">
                {showDivider && <div className="my-1 h-px w-8 bg-slate-200" aria-hidden="true" />}
                <button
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
              </div>
            );
          })}
        </nav>

        <main className="relative min-w-0 flex-1 overflow-hidden">
          <Viewport state={engineState} callbacks={callbacks} onEngine={onEngine} />

          {/* floating cursor dimension readout while drawing / measuring */}
          {cursorReadout && (
            <div
              className="pointer-events-none absolute z-20 rounded-md bg-slate-900/90 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white shadow-md backdrop-blur"
              style={{ left: cursorReadout.x, top: cursorReadout.y }}
            >
              {cursorReadout.text}
            </div>
          )}

          {/* 3D orientation / quick camera presets */}
          {viewMode === "3d" && (
            <div
              aria-label="Camera views"
              className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white/90 p-1 shadow-sm backdrop-blur"
            >
              <span
                title="North is −Z"
                className="mr-1 grid h-5 w-5 place-items-center rounded bg-slate-900 text-[10px] font-bold text-white"
              >
                N
              </span>
              {(["iso", "top", "front", "back", "left", "right"] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  title={`Jump to ${preset} view`}
                  onClick={() => engineRef.current?.setCameraPreset(preset)}
                  className="rounded px-1.5 py-0.5 text-[10px] font-medium capitalize text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  {preset}
                </button>
              ))}
            </div>
          )}

          {/* context options bar */}
          {tool !== "select" && (
            <div className="absolute left-1/2 top-12 z-10 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur">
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
                  <SelectField
                    label="Type"
                    inline
                    value={pillarType.id}
                    options={PILLAR_TYPES.map((t) => ({ value: t.id, label: t.name }))}
                    onChange={choosePillarType}
                  />
                  <NumberField label="W" inline min={0.05} value={column.w} onChange={(v) => setColumn((c) => ({ ...c, w: v }))} />
                  <NumberField label="D" inline min={0.05} value={column.d} onChange={(v) => setColumn((c) => ({ ...c, d: v }))} />
                  <NumberField label="H" inline min={0.3} value={column.h} onChange={(v) => setColumn((c) => ({ ...c, h: v }))} />
                </>
              )}
              {tool === "item" && (
                <>
                  <Segmented
                    value={itemCategory}
                    options={[
                      { value: "beam", label: "Beam", title: "Lofted beams, joists and arches" },
                      { value: "joint", label: "Joint", title: "Plates, cleats and brackets" },
                    ]}
                    onChange={chooseItemCategory}
                  />
                  <SelectField
                    label="Type"
                    inline
                    value={itemType.id}
                    options={itemTypePool.map((t) => ({ value: t.id, label: t.name }))}
                    onChange={chooseItemType}
                  />
                  <NumberField
                    label={itemCategory === "beam" ? "Soffit" : "Base"}
                    inline
                    step={0.05}
                    value={itemElevation}
                    onChange={setItemElevOverride}
                  />
                  {itemCategory === "beam" && (
                    <NumberField
                      label="Rise"
                      inline
                      step={0.05}
                      value={itemRise}
                      onChange={setItemRiseOverride}
                    />
                  )}
                  <span className="text-xs text-slate-500">
                    {itemCategory === "beam"
                      ? "Click the start and end · Rise arcs the member"
                      : "Click to place the plate or bracket"}
                  </span>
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
              {tool === "room" && (
                <span className="text-xs text-slate-600">
                  Sketch the room outline, then name it – the name appears in 3D, on the plans and
                  in the schedules
                </span>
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
                tool === "item" ||
                tool === "slab" ||
                tool === "roof" ||
                tool === "room" ||
                tool === "run" ||
                tool === "device") && <Toggle checked={snap} onChange={setSnap} label="Snap" />}
              {tool === "measure" && (
                <>
                  <span className="text-xs text-slate-600">
                    Measure on {activeLevel.name} · snaps to endpoints and the grid
                  </span>
                  <button
                    type="button"
                    title="Clear the measurement"
                    onClick={() => engineRef.current?.cancelDrawing()}
                    className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </>
              )}
              {tool === "section" && (
                <span className="text-xs text-slate-600">
                  Click a face to cut along it · click again for another cut · Esc to finish
                </span>
              )}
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
            {sections.length > 0 && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-white">
                {sections.length} section{sections.length === 1 ? "" : "s"}
              </span>
            )}
            {selectedIds.length > 1 && (
              <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                {selectedIds.length} selected
              </span>
            )}
            {hiddenIds.length > 0 && (
              <button
                type="button"
                title="Show hidden elements again"
                onClick={() => setHiddenIds([])}
                className="pointer-events-auto flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 transition hover:bg-slate-200"
              >
                <EyeOff size={10} /> {hiddenIds.length} hidden
              </button>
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

          {/* storey mini-map: click a level / system / element to navigate */}
          {showMiniMap && (
            <div className="pointer-events-none absolute bottom-3 right-3 z-10">
              <MiniMap
                model={model}
                levels={model.levels}
                activeLevelId={activeLevel.id}
                discipline={discipline}
                selectedId={selectedId}
                onLevel={setActiveLevelChoice}
                onDiscipline={setDiscipline}
                onSelect={selectFromBrowser}
              />
            </div>
          )}

          {showSchedule && (
            <SchedulePanel model={model} projectName={name} onClose={() => setShowSchedule(false)} />
          )}
          {showChecks && (
            <ChecksPanel model={model} region={region} onClose={() => setShowChecks(false)} />
          )}
          {showSheet && (
            <DrawingSetPanel
              model={model}
              projectName={name}
              initialMeta={sheetMeta}
              activeLevelId={activeLevel.id}
              region={region}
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
                  openHelp(
                    tab === "properties"
                      ? "properties"
                      : tab === "project" || tab === "systems"
                        ? "project"
                        : "ai",
                  )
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
                  nameFocusId={nameFocusId}
                  onNameFocused={clearNameFocus}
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
                  region={region}
                  brief={brief}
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
                  onRegion={changeRegion}
                  onBrief={changeBrief}
                  onSelect={selectFromBrowser}
                  sections={sections}
                  faceCutArmed={tool === "section"}
                  viewpoints={viewpoints}
                  onAddSection={addSection}
                  onUpdateSection={updateSection}
                  onRemoveSection={removeSection}
                  onFaceCut={toggleFaceCut}
                  onSaveViewpoint={saveViewpoint}
                  onLoadViewpoint={loadViewpoint}
                  onRenameViewpoint={renameViewpoint}
                  onDeleteViewpoint={deleteViewpoint}
                />
              ) : tab === "systems" ? (
                <SystemsPanel
                  model={model}
                  level={activeLevel}
                  marks={marks}
                  discipline={discipline}
                  selectedId={selectedId}
                  onDiscipline={setDiscipline}
                  onSelect={selectFromBrowser}
                  onFocus={focusSystem}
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
                  region={region}
                  brief={brief}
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

      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
          role="menu"
        >
          {menuTargetId ? (
            <>
              <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                {marks.get(menuTargetId) ?? "Element"}
                {menuSystem && (
                  <span className="font-normal text-slate-400">
                    {" "}
                    · {menuSystem === "architecture" ? "Architecture" : systemDef(menuSystem).name}
                  </span>
                )}
              </div>
              <MenuItem
                onClick={() => {
                  selectFromBrowser(menuTargetId);
                  setContextMenu(null);
                }}
              >
                Select
              </MenuItem>
              <MenuItem onClick={() => menuFocus(menuTargetId)}>Zoom to selection</MenuItem>
              {menuSystem && (
                <MenuItem onClick={() => menuIsolate(menuTargetId)}>
                  {menuSystem === "architecture"
                    ? "Isolate architecture"
                    : `Isolate ${systemDef(menuSystem).name}`}
                </MenuItem>
              )}
              <MenuItem onClick={() => menuHide(menuTargetId)}>Hide element</MenuItem>
              {hiddenIds.length > 0 && (
                <MenuItem
                  onClick={() => {
                    setHiddenIds([]);
                    setContextMenu(null);
                  }}
                >
                  Show all hidden ({hiddenIds.length})
                </MenuItem>
              )}
            </>
          ) : (
            <>
              <MenuItem
                onClick={() => {
                  engineRef.current?.fit();
                  setContextMenu(null);
                }}
              >
                Zoom to fit
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setDiscipline("all");
                  setHiddenIds([]);
                  setContextMenu(null);
                }}
              >
                Show everything
              </MenuItem>
              {sections.length > 0 && (
                <MenuItem
                  onClick={() => {
                    setSections([]);
                    setContextMenu(null);
                  }}
                >
                  Clear section cuts ({sections.length})
                </MenuItem>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 transition hover:bg-slate-100"
    >
      {children}
    </button>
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

