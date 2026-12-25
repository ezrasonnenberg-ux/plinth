import type {
  BimElement,
  BimModel,
  ColumnEl,
  ComponentEl,
  Level,
  MemberEl,
  OpeningEl,
  RoofEl,
  RoomEl,
  ServiceDeviceEl,
  ServiceRunEl,
  SlabEl,
  Vec2,
  WallEl,
} from "@/lib/bim/types";

/**
 * Fixed-id model builders for tests.
 *
 * `sampleModel()` and the templates generate random ids through `uid()`, so they
 * cannot be used where a test needs stable marks or lookups. These helpers build
 * the same shapes with caller-chosen ids; every fixture is also valid input for
 * `parseModel`, which `validate.test.ts` relies on.
 */

export const level = (id: string, name: string, elevation = 0): Level => ({ id, name, elevation });

export const wall = (
  id: string,
  start: Vec2,
  end: Vec2,
  opts: { levelId?: string; typeId?: string; height?: number } = {},
): WallEl => ({
  id,
  type: "wall",
  levelId: opts.levelId ?? "l1",
  typeId: opts.typeId ?? "brick-300",
  start,
  end,
  height: opts.height ?? 2.8,
});

export const opening = (
  id: string,
  hostId: string,
  opts: {
    type?: "door" | "window";
    levelId?: string;
    offset?: number;
    width?: number;
    height?: number;
    sill?: number;
  } = {},
): OpeningEl => ({
  id,
  type: opts.type ?? "door",
  levelId: opts.levelId ?? "l1",
  hostId,
  offset: opts.offset ?? 1.5,
  width: opts.width ?? 1,
  height: opts.height ?? 2.1,
  sill: opts.sill ?? 0,
});

export const column = (
  id: string,
  position: Vec2,
  opts: { levelId?: string; typeId?: string } = {},
): ColumnEl => ({
  id,
  type: "column",
  levelId: opts.levelId ?? "l1",
  position,
  width: 0.3,
  depth: 0.3,
  height: 2.8,
  ...(opts.typeId ? { typeId: opts.typeId } : {}),
});

export const member = (
  id: string,
  start: Vec2,
  end: Vec2,
  opts: { levelId?: string; typeId?: string; rise?: number } = {},
): MemberEl => ({
  id,
  type: "member",
  levelId: opts.levelId ?? "l1",
  typeId: opts.typeId ?? "beam-steel-203",
  start,
  end,
  width: 0.133,
  depth: 0.203,
  elevation: 2.5,
  ...(opts.rise === undefined ? {} : { rise: opts.rise }),
});

export const component = (id: string, position: Vec2, opts: { levelId?: string } = {}): ComponentEl => ({
  id,
  type: "component",
  levelId: opts.levelId ?? "l1",
  typeId: "joint-base-plate",
  position,
  rotation: 0,
  elevation: 0,
  width: 0.3,
  depth: 0.3,
  height: 0.02,
});

export const slab = (id: string, points: Vec2[], opts: { levelId?: string; thickness?: number } = {}): SlabEl => ({
  id,
  type: "slab",
  levelId: opts.levelId ?? "l1",
  points,
  thickness: opts.thickness ?? 0.2,
});

export const roof = (
  id: string,
  points: Vec2[],
  opts: { levelId?: string; rise?: number; overhang?: number } = {},
): RoofEl => ({
  id,
  type: "roof",
  levelId: opts.levelId ?? "l1",
  points,
  rise: opts.rise ?? 1.2,
  overhang: opts.overhang ?? 0.3,
});

export const room = (id: string, name: string, points: Vec2[], opts: { levelId?: string } = {}): RoomEl => ({
  id,
  type: "room",
  levelId: opts.levelId ?? "l1",
  name,
  points,
});

export const run = (
  id: string,
  points: Vec2[],
  opts: {
    levelId?: string;
    system?: ServiceRunEl["system"];
    typeId?: string;
    elevation?: number;
    slope?: number;
  } = {},
): ServiceRunEl => ({
  id,
  type: "run",
  levelId: opts.levelId ?? "l1",
  system: opts.system ?? "electrical",
  typeId: opts.typeId ?? "cond-pvc-20",
  points,
  elevation: opts.elevation ?? 2.6,
  slope: opts.slope ?? 0,
});

export const device = (
  id: string,
  position: Vec2,
  opts: {
    levelId?: string;
    system?: ServiceDeviceEl["system"];
    typeId?: string;
    elevation?: number;
    hostId?: string;
    offset?: number;
  } = {},
): ServiceDeviceEl => ({
  id,
  type: "device",
  levelId: opts.levelId ?? "l1",
  system: opts.system ?? "electrical",
  typeId: opts.typeId ?? "socket-uk",
  position,
  elevation: opts.elevation ?? 0.3,
  ...(opts.hostId === undefined ? {} : { hostId: opts.hostId }),
  ...(opts.offset === undefined ? {} : { offset: opts.offset }),
});

export const model = (elements: BimElement[], levels: Level[] = [level("l1", "Level 1")]): BimModel => ({
  levels,
  elements,
});

/** A 10 × 7 m ground floor with a partition, one door and one window. */
export function singleStoreyHouse(): BimModel {
  return model([
    wall("w-s", [0, 0], [10, 0]),
    wall("w-e", [10, 0], [10, 7]),
    wall("w-n", [10, 7], [0, 7]),
    wall("w-w", [0, 7], [0, 0]),
    wall("w-p", [5, 0], [5, 7], { typeId: "partition-100" }),
    opening("d-1", "w-s", { type: "door", offset: 2.5, width: 1, height: 2.1 }),
    opening("wn-1", "w-s", { type: "window", offset: 7.5, width: 1.8, height: 1.4, sill: 0.8 }),
  ]);
}

/** Two storeys: `l1` at 0 m and `l2` at 3 m, each with a door on the south wall. */
export function twoStoreyHouse(): BimModel {
  const levels = [level("l1", "Ground floor", 0), level("l2", "First floor", 3)];
  return model(
    [
      wall("w1", [0, 0], [8, 0], { levelId: "l1" }),
      wall("w2", [8, 0], [8, 6], { levelId: "l1" }),
      opening("d1", "w1", { type: "door", levelId: "l1", offset: 4, width: 0.9 }),
      wall("w3", [0, 0], [8, 0], { levelId: "l2" }),
      wall("w4", [8, 0], [8, 6], { levelId: "l2" }),
      opening("d2", "w3", { type: "door", levelId: "l2", offset: 4, width: 0.9 }),
      opening("wn2", "w4", { type: "window", levelId: "l2", offset: 3, width: 1.2, height: 1.2, sill: 0.9 }),
    ],
    levels,
  );
}

/** One valid element of every kind – the model the validator must accept whole. */
export function everyElementModel(): BimModel {
  const square: Vec2[] = [
    [0, 0],
    [6, 0],
    [6, 4],
    [0, 4],
  ];
  return model([
    wall("w1", [0, 0], [6, 0]),
    column("c1", [2, 2]),
    member("m1", [0, 0], [6, 0]),
    component("cp1", [1, 1]),
    slab("s1", square),
    roof("rf1", square),
    room("rm1", "Lounge", square),
    opening("d1", "w1", { type: "door", offset: 1.5, width: 1 }),
    opening("wn1", "w1", { type: "window", offset: 4, width: 1.2, height: 1.2, sill: 0.9 }),
    run("sr1", [
      [0, 1],
      [4, 1],
      [4, 3],
    ]),
    device("sd1", [3, 1]),
  ]);
}
