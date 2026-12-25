import { describe, expect, it } from "vitest";
import {
  BRIEF_RANGE,
  COMMERCIAL_BRIEF,
  DEFAULT_BRIEF,
  SQFT_PER_M2,
  briefAreaM2,
  briefDefaults,
  briefSummary,
  briefTerms,
  isBuildingUse,
  parseProjectBrief,
  storeyLabel,
  type ProjectBrief,
} from "@/lib/bim/brief";
import { briefFootprint, buildBriefModel } from "@/lib/bim/briefModel";
import { summarize } from "@/lib/bim/quantities";
import { parseModel } from "@/lib/bim/validate";

describe("brief defaults", () => {
  it("offers a residential and a commercial starting point", () => {
    expect(briefDefaults("residential")).toEqual(DEFAULT_BRIEF);
    expect(briefDefaults("commercial")).toEqual(COMMERCIAL_BRIEF);
    expect(DEFAULT_BRIEF.buildingUse).toBe("residential");
    expect(COMMERCIAL_BRIEF.buildingUse).toBe("commercial");
  });

  it("recognises only the two known uses", () => {
    expect(isBuildingUse("residential")).toBe(true);
    expect(isBuildingUse("commercial")).toBe(true);
    for (const bad of ["industrial", "Residential", "", null, undefined, 1, {}]) {
      expect(isBuildingUse(bad)).toBe(false);
    }
  });

  it("states the ranges the dialog and the API share", () => {
    expect(BRIEF_RANGE.storeys).toEqual({ min: 1, max: 10 });
    expect(BRIEF_RANGE.bedrooms).toEqual({ min: 0, max: 24 });
    expect(BRIEF_RANGE.bathrooms).toEqual({ min: 0, max: 16 });
    expect(BRIEF_RANGE.areaSqFt.min).toBe(150);
  });

  it("converts square feet to square metres", () => {
    expect(briefAreaM2(SQFT_PER_M2)).toBeCloseTo(1);
    expect(briefAreaM2(1800)).toBeCloseTo(167.22, 1);
  });
});

describe("parseProjectBrief", () => {
  it("returns null for anything that is not an object", () => {
    for (const raw of [null, undefined, 42, "residential", true, []]) {
      expect(parseProjectBrief(raw)).toBeNull();
    }
  });

  it("keeps an in-range brief unchanged", () => {
    const brief: ProjectBrief = { buildingUse: "residential", storeys: 3, bedrooms: 4, bathrooms: 2, areaSqFt: 2200 };
    expect(parseProjectBrief(brief)).toEqual(brief);
  });

  it("clamps every field to its range", () => {
    expect(
      parseProjectBrief({
        buildingUse: "residential",
        storeys: 0,
        bedrooms: -5,
        bathrooms: -1,
        areaSqFt: 10,
      }),
    ).toEqual({ buildingUse: "residential", storeys: 1, bedrooms: 0, bathrooms: 0, areaSqFt: 150 });

    expect(
      parseProjectBrief({
        buildingUse: "residential",
        storeys: 99,
        bedrooms: 999,
        bathrooms: 99,
        areaSqFt: 1e9,
      }),
    ).toEqual({
      buildingUse: "residential",
      storeys: 10,
      bedrooms: 24,
      bathrooms: 16,
      areaSqFt: BRIEF_RANGE.areaSqFt.max,
    });
  });

  it("rounds fractional counts to whole numbers", () => {
    const parsed = parseProjectBrief({
      buildingUse: "residential",
      storeys: 2.4,
      bedrooms: 3.5,
      bathrooms: 1.4,
      areaSqFt: 1800.6,
    });
    expect(parsed).toEqual({ buildingUse: "residential", storeys: 2, bedrooms: 4, bathrooms: 1, areaSqFt: 1801 });
  });

  it("falls back to the per-use defaults for missing or non-numeric fields", () => {
    expect(parseProjectBrief({})).toEqual(DEFAULT_BRIEF);
    expect(parseProjectBrief({ buildingUse: "commercial" })).toEqual(COMMERCIAL_BRIEF);
    expect(
      parseProjectBrief({
        buildingUse: "commercial",
        storeys: "3",
        bedrooms: NaN,
        bathrooms: null,
        areaSqFt: Infinity,
      }),
    ).toEqual(COMMERCIAL_BRIEF);
  });

  it("treats an unknown use as residential", () => {
    const parsed = parseProjectBrief({ buildingUse: "industrial", storeys: 3 });
    expect(parsed).toEqual({ ...DEFAULT_BRIEF, storeys: 3 });
    expect(parsed?.buildingUse).toBe("residential");
  });

  it("drops unknown keys", () => {
    expect(parseProjectBrief({ ...DEFAULT_BRIEF, extra: "ignored", client: "someone" })).toEqual(DEFAULT_BRIEF);
  });
});

describe("brief labels", () => {
  it("names the storey count", () => {
    expect(storeyLabel(1)).toBe("Single-storey");
    expect(storeyLabel(2)).toBe("Double-storey");
    expect(storeyLabel(3)).toBe("3-storey");
    expect(storeyLabel(10)).toBe("10-storey");
  });

  it("speaks of bedrooms or offices, bathrooms or washrooms", () => {
    expect(briefTerms("residential").rooms).toBe("Bedrooms");
    expect(briefTerms("residential").room).toBe("bedroom");
    expect(briefTerms("residential").bathroomPlural).toBe("bathrooms");
    expect(briefTerms("commercial").rooms).toBe("Offices / rooms");
    expect(briefTerms("commercial").room).toBe("office");
    expect(briefTerms("commercial").bathroomPlural).toBe("washrooms");
  });

  it("summarises a brief on one line", () => {
    expect(briefSummary(DEFAULT_BRIEF)).toBe("Double-storey residential · 3 bedrooms · 2 bathrooms · 1,800 sq ft");
    expect(briefSummary({ buildingUse: "commercial", storeys: 1, bedrooms: 1, bathrooms: 1, areaSqFt: 4000 })).toBe(
      "Single-storey commercial · 1 office · 1 washroom · 4,000 sq ft",
    );
  });
});

describe("briefFootprint", () => {
  it("gives a sensible rectangle for the default brief", () => {
    const { width, depth } = briefFootprint(DEFAULT_BRIEF);
    expect(width).toBeGreaterThanOrEqual(5);
    expect(depth).toBeGreaterThanOrEqual(5);
    // Width is on a half-metre grid, depth to a decimetre.
    expect(Number.isInteger(width * 2)).toBe(true);
    expect(depth * 10).toBeCloseTo(Math.round(depth * 10));
    // Floor plate ≈ area ÷ storeys (83.6 m² for the default brief).
    expect(width * depth).toBeGreaterThan(80);
    expect(width * depth).toBeLessThan(88);
  });

  it("makes a commercial plate longer and thinner than a residential one", () => {
    const home = briefFootprint(DEFAULT_BRIEF);
    const shop = briefFootprint(COMMERCIAL_BRIEF);
    expect(shop.width / shop.depth).toBeGreaterThan(home.width / home.depth);
  });

  it("never falls below a 5 m plate, however small the brief", () => {
    const tiny: ProjectBrief = { buildingUse: "residential", storeys: 10, bedrooms: 0, bathrooms: 0, areaSqFt: 150 };
    const { width, depth } = briefFootprint(tiny);
    expect(width).toBeGreaterThanOrEqual(5);
    expect(depth).toBeGreaterThanOrEqual(5);
  });

  it("accepts an untrusted brief and falls back to the defaults", () => {
    expect(briefFootprint({ buildingUse: "nonsense" } as unknown as ProjectBrief)).toEqual(
      briefFootprint(DEFAULT_BRIEF),
    );
  });
});

describe("buildBriefModel", () => {
  it("builds a valid two-storey house with a roof from the default brief", () => {
    const model = buildBriefModel(DEFAULT_BRIEF);
    expect(parseModel(model)).toEqual(model);
    // Two storeys plus the roof level.
    expect(model.levels).toHaveLength(DEFAULT_BRIEF.storeys + 1);
    expect(model.levels[0].name).toBe("Level 1");
    expect(model.levels[1].elevation).toBeCloseTo(3);
    expect(model.levels[model.levels.length - 1].name).toBe("Roof");
    const summary = summarize(model);
    expect(summary.walls).toBeGreaterThan(0);
    expect(summary.rooms).toBeGreaterThan(0);
    expect(summary.doors).toBeGreaterThan(0);
    expect(summary.windows).toBeGreaterThan(0);
    expect(summary.roofs).toBe(1);
  });

  it("builds a single-storey commercial scheme with a ceiling light per room", () => {
    const model = buildBriefModel({
      buildingUse: "commercial",
      storeys: 1,
      bedrooms: 2,
      bathrooms: 1,
      areaSqFt: 2000,
    });
    expect(parseModel(model)).toEqual(model);
    expect(model.levels).toHaveLength(2);
    expect(summarize(model).rooms).toBeGreaterThan(1);
    expect(model.elements.filter((e) => e.type === "device").length).toBeGreaterThan(0);
  });

  it("is driven by the brief: more storeys add levels", () => {
    const two = buildBriefModel({ ...DEFAULT_BRIEF, storeys: 2 });
    const four = buildBriefModel({ ...DEFAULT_BRIEF, storeys: 4 });
    expect(four.levels).toHaveLength(two.levels.length + 2);
    expect(summarize(four).walls).toBeGreaterThan(summarize(two).walls);
  });

  it("clamps a brief arriving straight from the API", () => {
    const model = buildBriefModel({ buildingUse: "residential", storeys: 2.6 } as ProjectBrief);
    expect(parseModel(model)).toEqual(model);
    expect(model.levels).toHaveLength(4); // 2.6 rounds to 3 storeys, plus the roof
  });
});
