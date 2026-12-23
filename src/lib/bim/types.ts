/**
 * The BIM data model.
 *
 * The heart of the application: the building is a *database of
 * parametric elements* (with parameters + relationships). Three.js meshes are
 * regenerated from these records – they are never the source of truth.
 *
 * Units: metres. Plan coordinates are [x, z] (y is up in Three.js).
 */

export type Vec2 = [number, number];

export interface Level {
  id: string;
  name: string;
  elevation: number;
}

/** "Type" parameters are shared by all instances (types vs instances). */
export interface WallType {
  id: string;
  name: string;
  thickness: number;
  color: string;
}

export const WALL_TYPES: WallType[] = [
  { id: "brick-300", name: "Exterior – Brick 300", thickness: 0.3, color: "#b87a5e" },
  { id: "concrete-200", name: "Structural – Concrete 200", thickness: 0.2, color: "#b4b8be" },
  { id: "block-200", name: "Masonry – Block 200", thickness: 0.2, color: "#d6c7a8" },
  { id: "partition-100", name: "Interior – Partition 100", thickness: 0.1, color: "#efebe3" },
];

export function wallTypeOf(w: { typeId: string }): WallType {
  return WALL_TYPES.find((t) => t.id === w.typeId) ?? WALL_TYPES[0];
}

export interface OpeningPreset {
  id: string;
  name: string;
  width: number;
  height: number;
  sill: number;
}

export const OPENING_PRESETS: Record<"door" | "window", OpeningPreset[]> = {
  door: [
    { id: "door-900", name: "Single door 0.9 × 2.1", width: 0.9, height: 2.1, sill: 0 },
    { id: "door-1200", name: "Wide door 1.2 × 2.1", width: 1.2, height: 2.1, sill: 0 },
    { id: "door-1800", name: "Double door 1.8 × 2.2", width: 1.8, height: 2.2, sill: 0 },
  ],
  window: [
    { id: "win-1200", name: "Window 1.2 × 1.2", width: 1.2, height: 1.2, sill: 0.9 },
    { id: "win-1800", name: "Window 1.8 × 1.4", width: 1.8, height: 1.4, sill: 0.8 },
    { id: "win-600", name: "Small window 0.6 × 0.6", width: 0.6, height: 0.6, sill: 1.5 },
    { id: "win-2400", name: "Picture window 2.4 × 1.5", width: 2.4, height: 1.5, sill: 0.6 },
  ],
};

export interface WallEl {
  id: string;
  type: "wall";
  levelId: string;
  typeId: string;
  start: Vec2;
  end: Vec2;
  height: number;
}

export interface ColumnEl {
  id: string;
  type: "column";
  levelId: string;
  position: Vec2;
  width: number;
  depth: number;
  height: number;
}

export interface SlabEl {
  id: string;
  type: "slab";
  levelId: string;
  points: Vec2[];
  thickness: number;
}

/** A hipped roof over a footprint polygon: apex at the centroid, rise above the level. */
export interface RoofEl {
  id: string;
  type: "roof";
  levelId: string;
  points: Vec2[];
  rise: number;
  overhang: number;
}

/** Hosted elements: they only make sense relative to a wall. */
export interface OpeningEl {
  id: string;
  type: "door" | "window";
  levelId: string;
  hostId: string;
  /** distance from the wall start to the centre of the opening */
  offset: number;
  width: number;
  height: number;
  sill: number;
}

// ------------------------------------------------------------------ services (MEP)

/**
 * Building service disciplines. "hvac" is reserved in the union and the system
 * table so ducts can be added later without touching any existing data.
 */
export type ServiceSystem = "electrical" | "plumbing" | "sewage" | "hvac";
/** A view lens: architecture, one service discipline, or everything at once. */
export type Discipline = "all" | "architecture" | ServiceSystem;

export interface SystemDef {
  id: ServiceSystem;
  name: string;
  color: string;
}

export const SYSTEMS: SystemDef[] = [
  { id: "electrical", name: "Electrical", color: "#f59e0b" },
  { id: "plumbing", name: "Plumbing", color: "#2563eb" },
  { id: "sewage", name: "Sewage", color: "#92400e" },
  { id: "hvac", name: "HVAC", color: "#16a34a" },
];

export function systemDef(system: ServiceSystem): SystemDef {
  return SYSTEMS.find((s) => s.id === system) ?? SYSTEMS[0];
}

/** A service run "type": shared by every run instance (like wall types). */
export interface RunType {
  id: string;
  name: string;
  system: ServiceSystem;
  shape: "round" | "rect";
  diameter?: number;
  width?: number;
  height?: number;
  /** default centreline height above the level */
  defaultElevation: number;
  /** default drainage fall in % (applied as a negative slope along the route) */
  defaultFall: number;
}

export const RUN_TYPES: RunType[] = [
  { id: "cond-pvc-20", name: "Conduit PVC Ø20", system: "electrical", shape: "round", diameter: 0.02, defaultElevation: 2.6, defaultFall: 0 },
  { id: "cond-pvc-25", name: "Conduit PVC Ø25", system: "electrical", shape: "round", diameter: 0.025, defaultElevation: 2.6, defaultFall: 0 },
  { id: "tray-100", name: "Cable tray 100 × 50", system: "electrical", shape: "rect", width: 0.1, height: 0.05, defaultElevation: 2.6, defaultFall: 0 },
  { id: "pex-dn16", name: "PEX Ø16", system: "plumbing", shape: "round", diameter: 0.016, defaultElevation: 2.4, defaultFall: 0 },
  { id: "pex-dn20", name: "PEX Ø20", system: "plumbing", shape: "round", diameter: 0.02, defaultElevation: 2.4, defaultFall: 0 },
  { id: "ppr-dn25", name: "PPR Ø25", system: "plumbing", shape: "round", diameter: 0.025, defaultElevation: 2.4, defaultFall: 0 },
  { id: "pvc-dn50", name: "PVC waste Ø50", system: "sewage", shape: "round", diameter: 0.05, defaultElevation: 0.15, defaultFall: 2 },
  { id: "pvc-dn75", name: "PVC waste Ø75", system: "sewage", shape: "round", diameter: 0.075, defaultElevation: 0.15, defaultFall: 2 },
  { id: "pvc-dn110", name: "PVC soil Ø110", system: "sewage", shape: "round", diameter: 0.11, defaultElevation: 0.15, defaultFall: 2 },
];

export function runTypeOf(run: { typeId: string; system: ServiceSystem }): RunType {
  return (
    RUN_TYPES.find((t) => t.id === run.typeId) ??
    RUN_TYPES.find((t) => t.system === run.system) ??
    RUN_TYPES[0]
  );
}

export function runTypesOf(system: ServiceSystem): RunType[] {
  return RUN_TYPES.filter((t) => t.system === system);
}

/** Lookup by id alone (placement tools only carry the type id). */
export function runTypeById(id: string): RunType {
  return RUN_TYPES.find((t) => t.id === id) ?? RUN_TYPES[0];
}

export function serviceSystems(): ServiceSystem[] {
  return SYSTEMS.filter(
    (s) => RUN_TYPES.some((t) => t.system === s.id) || DEVICE_TYPES.some((t) => t.system === s.id),
  ).map((s) => s.id);
}

export function disciplineLabel(d: Discipline): string {
  if (d === "all") return "All";
  if (d === "architecture") return "Architecture";
  return systemDef(d).name;
}

/** The 3D glyph a device renders as (and its 2D plan symbol). */
export type DeviceGlyph =
  | "socket"
  | "switch"
  | "light"
  | "db"
  | "basin"
  | "shower"
  | "heater"
  | "wc"
  | "drain";

export interface DeviceType {
  id: string;
  name: string;
  system: ServiceSystem;
  /** Wall-hosted devices are anchored to a wall (hostId + offset). */
  wallHosted: boolean;
  /** default mount height above the level */
  mount: number;
  glyph: DeviceGlyph;
}

export const DEVICE_TYPES: DeviceType[] = [
  { id: "socket-schuko", name: "Socket – Schuko", system: "electrical", wallHosted: true, mount: 0.3, glyph: "socket" },
  { id: "switch-1g", name: "Light switch", system: "electrical", wallHosted: true, mount: 1.1, glyph: "switch" },
  { id: "light-panel", name: "Ceiling light", system: "electrical", wallHosted: false, mount: 2.6, glyph: "light" },
  { id: "db-12", name: "Distribution board", system: "electrical", wallHosted: true, mount: 1.4, glyph: "db" },
  { id: "basin", name: "Wash basin", system: "plumbing", wallHosted: true, mount: 0.85, glyph: "basin" },
  { id: "shower", name: "Shower", system: "plumbing", wallHosted: true, mount: 1.0, glyph: "shower" },
  { id: "water-heater", name: "Water heater", system: "plumbing", wallHosted: false, mount: 0, glyph: "heater" },
  { id: "wc-floor", name: "WC", system: "sewage", wallHosted: false, mount: 0, glyph: "wc" },
  { id: "floor-drain", name: "Floor drain", system: "sewage", wallHosted: false, mount: 0, glyph: "drain" },
];

export function deviceTypeOf(dev: { typeId: string; system: ServiceSystem }): DeviceType {
  return (
    DEVICE_TYPES.find((t) => t.id === dev.typeId) ??
    DEVICE_TYPES.find((t) => t.system === dev.system) ??
    DEVICE_TYPES[0]
  );
}

export function deviceTypesOf(system: ServiceSystem): DeviceType[] {
  return DEVICE_TYPES.filter((t) => t.system === system);
}

/** Lookup by id alone (placement tools only carry the type id). */
export function deviceTypeById(id: string): DeviceType {
  return DEVICE_TYPES.find((t) => t.id === id) ?? DEVICE_TYPES[0];
}

/** The centreline polyline of a pipe / conduit / tray, carried at `elevation`. */
export interface ServiceRunEl {
  id: string;
  type: "run";
  levelId: string;
  system: ServiceSystem;
  typeId: string;
  points: Vec2[];
  /** centreline height above the level */
  elevation: number;
  /** signed fall along the run (m per m); negative falls towards the last point */
  slope: number;
}

/** A point fixture / fitting (socket, light, basin, WC …). May be hosted on a wall. */
export interface ServiceDeviceEl {
  id: string;
  type: "device";
  levelId: string;
  system: ServiceSystem;
  typeId: string;
  position: Vec2;
  /** mount height above the level */
  elevation: number;
  hostId?: string;
  /** distance from the host wall start */
  offset?: number;
}

export type BimElement =
  | WallEl
  | ColumnEl
  | SlabEl
  | OpeningEl
  | RoofEl
  | ServiceRunEl
  | ServiceDeviceEl;
export type ElementType = BimElement["type"];

export interface BimModel {
  levels: Level[];
  elements: BimElement[];
}

export type ToolId =
  | "select"
  | "wall"
  | "column"
  | "slab"
  | "door"
  | "window"
  | "roof"
  | "run"
  | "device";
export type ViewMode = "3d" | "plan";
export type LevelMode = "all" | "ghost" | "active";

export interface ToolOptions {
  wallTypeId: string;
  wallHeight: number;
  columnWidth: number;
  columnDepth: number;
  columnHeight: number;
  opening: { width: number; height: number; sill: number };
  roofRise: number;
  roofOverhang: number;
  /** service run tool: type id, centreline elevation above the level and signed slope (m/m, negative = falls) */
  runTypeId: string;
  runElevation: number;
  runSlope: number;
  /** service device tool: type id and mount height above the level */
  deviceTypeId: string;
  deviceElevation: number;
  snap: boolean;
  grid: number;
}

export const CATEGORY_LABEL: Record<ElementType, string> = {
  wall: "Wall",
  column: "Column",
  slab: "Floor / Slab",
  door: "Door",
  window: "Window",
  roof: "Roof",
  run: "Service run",
  device: "Service device",
};

export const isWall = (e: BimElement): e is WallEl => e.type === "wall";
export const isColumn = (e: BimElement): e is ColumnEl => e.type === "column";
export const isSlab = (e: BimElement): e is SlabEl => e.type === "slab";
export const isRoof = (e: BimElement): e is RoofEl => e.type === "roof";
export const isOpening = (e: BimElement): e is OpeningEl =>
  e.type === "door" || e.type === "window";
export const isRun = (e: BimElement): e is ServiceRunEl => e.type === "run";
export const isDevice = (e: BimElement): e is ServiceDeviceEl => e.type === "device";

/** Which discipline an element belongs to ("architecture" for the building fabric). */
export const systemOf = (e: BimElement): ServiceSystem | "architecture" =>
  isRun(e) || isDevice(e) ? e.system : "architecture";

const MARK_PREFIX: Record<ElementType, string> = {
  wall: "W",
  column: "C",
  slab: "S",
  door: "D",
  window: "WN",
  roof: "RF",
  run: "SR",
  device: "SD",
};

/** Human readable "marks" (W-01, D-03 …) derived from element order. */
export function computeMarks(model: BimModel): Map<string, string> {
  const counters: Partial<Record<ElementType, number>> = {};
  const marks = new Map<string, string>();
  for (const el of model.elements) {
    const n = (counters[el.type] ?? 0) + 1;
    counters[el.type] = n;
    marks.set(el.id, `${MARK_PREFIX[el.type]}-${String(n).padStart(2, "0")}`);
  }
  return marks;
}
