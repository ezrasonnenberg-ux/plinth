import { describe, expect, it } from "vitest";
import { summarize } from "@/lib/bim/quantities";
import { TEMPLATES, buildTemplate, draft, templateFacts } from "@/lib/bim/templates";
import { parseModel } from "@/lib/bim/validate";
import { device, member, model, opening, roof, wall } from "./helpers/fixtures";

/**
 * The templates are complete, editable models offered on the new-project screen.
 * Each one must build, validate and quantify – a template that throws or emits
 * invalid elements would greet a new user with a broken model.
 */

const square: [number, number][] = [
  [0, 0],
  [6, 0],
  [6, 4],
  [0, 4],
];

describe("TEMPLATES", () => {
  it("offers the six documented starting points", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(["showcase", "sample", "studio", "apartment", "office", "garage"]);
    for (const t of TEMPLATES) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.area.length).toBeGreaterThan(0);
      expect(t.blurb.length).toBeGreaterThan(0);
      expect(typeof t.build).toBe("function");
    }
  });

  it.each(TEMPLATES.map((t) => [t.id, t] as const))("%s builds a valid, quantifiable model", (_id, template) => {
    const built = template.build();
    expect(parseModel(built)).toEqual(built);
    const summary = summarize(built);
    expect(summary.walls).toBeGreaterThan(0);
    expect(summary.rooms).toBeGreaterThanOrEqual(0);
    expect(summary.doors + summary.windows).toBeGreaterThan(0);
    expect(templateFacts(built).length).toBeGreaterThan(0);
  });

  it.each(TEMPLATES.map((t) => [t.id] as const))("buildTemplate('%s') returns the same building", (id) => {
    const viaGallery = buildTemplate(id);
    expect(viaGallery).not.toBeNull();
    const direct = TEMPLATES.find((t) => t.id === id)?.build();
    expect(summarize(viaGallery!)).toEqual(summarize(direct!));
  });

  it("returns null for an unknown template id", () => {
    expect(buildTemplate("nope")).toBeNull();
    expect(buildTemplate("")).toBeNull();
  });
});

describe("draft()", () => {
  it("starts as an empty model on one level at zero", () => {
    const built = draft().build();
    expect(built.levels).toHaveLength(1);
    expect(built.levels[0].name).toBe("Level 1");
    expect(built.levels[0].elevation).toBe(0);
    expect(built.elements).toEqual([]);
    expect(parseModel(built)).toEqual(built);
  });

  it("adds a level and authors onto it", () => {
    const d = draft();
    d.wall([0, 0], [4, 0]);
    const upper = d.level("Level 2", 3);
    d.wall([0, 0], [4, 0]);
    const built = d.build();
    expect(built.levels).toHaveLength(2);
    expect(built.elements.map((e) => e.levelId)).toEqual([built.levels[0].id, upper]);
    expect(parseModel(built)).not.toBeNull();
  });
});

describe("templateFacts", () => {
  it("is empty for a bare wall", () => {
    expect(templateFacts(model([wall("w1", [0, 0], [4, 0])]))).toEqual([]);
  });

  it("counts what the model actually holds", () => {
    const m = model(
      [
        wall("w1", [0, 0], [4, 0], { levelId: "l1" }),
        opening("d1", "w1", { levelId: "l1", offset: 1 }),
        member("m1", [0, 0], [4, 0], { levelId: "l1" }),
        device("sd1", [1, 1], { levelId: "l1" }),
        roof("rf1", square, { levelId: "l1" }),
      ],
      [
        { id: "l1", name: "Level 1", elevation: 0 },
        { id: "l2", name: "Level 2", elevation: 3 },
      ],
    );
    expect(templateFacts(m)).toEqual(["2 levels", "1 openings", "1 service systems", "1 beam", "hip roof"]);
  });

  it("pluralises members and omits a roof that is not modelled", () => {
    const m = model([member("m1", [0, 0], [4, 0]), member("m2", [0, 1], [4, 1])]);
    const facts = templateFacts(m);
    expect(facts).toEqual(["2 beams"]);
    expect(facts).not.toContain("hip roof");
  });

  it("mentions services only when a run or device is present", () => {
    expect(templateFacts(model([device("sd1", [1, 1], { system: "plumbing" })]))).toEqual(["1 service systems"]);
    expect(
      templateFacts(
        model([
          device("sd1", [1, 1], { system: "plumbing" }),
          device("sd2", [2, 2], { system: "electrical" }),
        ]),
      ),
    ).toContain("2 service systems");
  });
});
