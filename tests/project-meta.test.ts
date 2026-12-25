import { describe, expect, it } from "vitest";
import { DEFAULT_REGION } from "@/lib/code/jurisdictions";
import { parseProjectMeta, projectRegion } from "@/lib/bim/projectMeta";

describe("parseProjectMeta – building colour", () => {
  it("keeps a palette colour", () => {
    expect(parseProjectMeta({ buildingColor: "#b97d63" })).toEqual({ buildingColor: "#b97d63" });
  });

  it("drops every colour that is not in the palette", () => {
    for (const bad of ["#ff0000", "#ffffff", "terracotta", "b97d63", "", null, 42, {}, []]) {
      const meta = parseProjectMeta({ buildingColor: bad });
      expect(meta, String(bad)).toEqual({});
      expect(meta && "buildingColor" in meta).toBe(false);
    }
  });

  it("keeps the colour next to the region, sheet fields, brief and viewpoints", () => {
    const meta = parseProjectMeta({
      buildingColor: "#9ea894",
      region: "S",
      projectName: "  Orchard House  ",
      projectNumber: "PL-2401",
      revision: "B",
      brief: { buildingUse: "commercial", storeys: 3, bedrooms: 0, bathrooms: 2, areaSqFt: 4000 },
      viewpoints: [{ id: "v1", name: "Front elevation", camera: { position: [8, 4, 12], target: [0, 1, 0] } }],
    });
    expect(meta).not.toBeNull();
    expect(meta?.buildingColor).toBe("#9ea894");
    expect(meta?.region).toBe("S");
    expect(meta?.projectName).toBe("Orchard House");
    expect(meta?.projectNumber).toBe("PL-2401");
    expect(meta?.revision).toBe("B");
    expect(meta?.brief?.buildingUse).toBe("commercial");
    expect(meta?.brief?.storeys).toBe(3);
    expect(meta?.viewpoints).toHaveLength(1);
    expect(meta?.viewpoints?.[0].name).toBe("Front elevation");
  });

  it("drops unknown keys instead of passing them through", () => {
    expect(parseProjectMeta({ buildingColor: "#ddd5c7", sneaky: "payload", isAdmin: true })).toEqual({
      buildingColor: "#ddd5c7",
    });
  });

  it("returns an empty object when nothing usable is stored", () => {
    expect(parseProjectMeta({})).toEqual({});
    expect(parseProjectMeta({ region: "Z", buildingColor: "#123456", brief: "nope" })).toEqual({});
  });

  it.each([null, undefined, 42, "meta", [], true])("returns null for the non-object %j", (raw) => {
    expect(parseProjectMeta(raw)).toBeNull();
  });
});

describe("projectRegion", () => {
  it("returns the stored region", () => {
    for (const code of ["E", "W", "S", "NI"]) {
      expect(projectRegion({ region: code })).toBe(code);
    }
  });

  it("falls back to the default region when absent or unknown", () => {
    expect(projectRegion({})).toBe(DEFAULT_REGION);
    expect(projectRegion({ region: "Z" })).toBe(DEFAULT_REGION);
    expect(projectRegion({ region: 42 })).toBe(DEFAULT_REGION);
  });

  it("falls back for values that are not project metadata at all", () => {
    for (const raw of [null, undefined, "E", 42, []]) {
      expect(projectRegion(raw)).toBe(DEFAULT_REGION);
    }
  });

  it("defaults to England", () => {
    expect(DEFAULT_REGION).toBe("E");
  });
});
