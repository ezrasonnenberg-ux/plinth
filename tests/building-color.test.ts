import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUILDING_COLOR,
  EARTHY_BUILDING_COLORS,
  WALL_TYPES,
  isEarthyBuildingColor,
  wallTypeOf,
} from "@/lib/bim/types";

const HEX = /^#[0-9a-f]{6}$/;

describe("earthy exterior colour palette", () => {
  it("offers ten curated finishes", () => {
    expect(EARTHY_BUILDING_COLORS).toHaveLength(10);
  });

  it("gives every option a unique id, a unique canonical hex and a readable name", () => {
    const ids = EARTHY_BUILDING_COLORS.map((c) => c.id);
    const hexes = EARTHY_BUILDING_COLORS.map((c) => c.hex);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(hexes).size).toBe(hexes.length);
    for (const option of EARTHY_BUILDING_COLORS) {
      expect(option.id).toMatch(/^[a-z][a-z-]*$/);
      // Lowercase six-digit hex: the palette is the canonical form everywhere
      // (project meta, the API, the wall tint), so it must not need normalising.
      expect(option.hex).toMatch(HEX);
      expect(option.name.trim().length).toBeGreaterThan(1);
    }
  });

  it("defaults to the first finish, limestone", () => {
    expect(DEFAULT_BUILDING_COLOR).toBe(EARTHY_BUILDING_COLORS[0].hex);
    expect(DEFAULT_BUILDING_COLOR).toBe("#ddd5c7");
  });

  it("accepts every hex in the palette", () => {
    for (const option of EARTHY_BUILDING_COLORS) {
      expect(isEarthyBuildingColor(option.hex)).toBe(true);
    }
  });

  it.each(["#ffffff", "#ff0000", "#000000", "", "ddd5c7", "#ddd5c", "terracotta", "#DDD5C7"])(
    "rejects %j, which is not a palette hex",
    (value) => {
      expect(isEarthyBuildingColor(value)).toBe(false);
    },
  );

  it.each([null, undefined, 42, true, {}, [], ["#ddd5c7"], { hex: "#ddd5c7" }])(
    "rejects the non-string %j",
    (value) => {
      expect(isEarthyBuildingColor(value)).toBe(false);
    },
  );
});

describe("palette and wall types", () => {
  it("paints the exterior brick wall type in the default finish", () => {
    expect(wallTypeOf({ typeId: "brick-300" }).color).toBe(DEFAULT_BUILDING_COLOR);
    expect(isEarthyBuildingColor(wallTypeOf({ typeId: "brick-300" }).color)).toBe(true);
  });

  it("leaves the other wall types on their own, non-palette colours", () => {
    for (const id of ["concrete-200", "block-200", "partition-100"]) {
      const type = wallTypeOf({ typeId: id });
      expect(isEarthyBuildingColor(type.color)).toBe(false);
    }
  });

  it("keeps exactly one exterior wall type in the catalogue", () => {
    const exterior = WALL_TYPES.filter((t) => isEarthyBuildingColor(t.color));
    expect(exterior.map((t) => t.id)).toEqual(["brick-300"]);
  });
});
