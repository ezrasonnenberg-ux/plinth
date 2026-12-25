import { describe, expect, it } from "vitest";
import { CHECK_STATUS_LABEL, runChecks, type CheckFinding, type CheckReport } from "@/lib/code/checks";
import { regionOf } from "@/lib/code/jurisdictions";
import { level, model, opening, singleStoreyHouse, twoStoreyHouse, wall } from "./helpers/fixtures";

const finding = (report: CheckReport, id: string): CheckFinding => {
  const hit = report.findings.find((f) => f.id === id);
  expect(hit, `no finding "${id}"`).toBeDefined();
  return hit as CheckFinding;
};

const DOOR_ID = "escape-door-width";
const ACCESS_ID = "accessible-door-width";
const WINDOW_ID = "window-fall-protection";
const ESCAPE_ID = "means-of-escape-openings";

describe("runChecks – region coverage", () => {
  const m = singleStoreyHouse();

  it("reports an empty 'not-covered' result for Scotland and Northern Ireland", () => {
    for (const code of ["S", "NI"] as const) {
      const report = runChecks(m, code);
      expect(report.region.code).toBe(code);
      expect(report.verdict).toBe("not-covered");
      expect(report.findings).toEqual([]);
      expect(report.hasResults).toBe(false);
      expect(report.counts).toEqual({ pass: 0, fail: 0, warning: 0, needsInput: 0, notApplicable: 0 });
      expect(report.summary).toBe(report.region.note);
      expect(report.basis).toBe(regionOf(code).basis);
    }
  });

  it.each([null, undefined])("treats %j as England", (code) => {
    const report = runChecks(m, code);
    expect(report.region.code).toBe("E");
    expect(report.verdict).toBe("checked");
    expect(report.findings.length).toBeGreaterThan(0);
  });

  it("checks only the legislation in Wales and flags the rest as needing input", () => {
    const report = runChecks(m, "W");
    expect(report.verdict).toBe("legislation-only");
    expect(report.findings).toHaveLength(4);
    expect(report.counts.needsInput).toBe(3);
    for (const id of [DOOR_ID, ACCESS_ID, WINDOW_ID]) {
      const f = finding(report, id);
      expect(f.status).toBe("needs-input");
      expect(f.detail).toContain("is not in the library");
      expect(f.action).toBeTruthy();
    }
    // The statutory check needs no guidance, so it still runs.
    expect(finding(report, ESCAPE_ID).status).toBe("pass");
    expect(report.counts.pass).toBe(1);
    expect(report.hasResults).toBe(true);
    expect(report.summary).toContain("legislation");
  });

  it("checks in full in England", () => {
    const report = runChecks(m, "E");
    expect(report.verdict).toBe("checked");
    expect(report.findings).toHaveLength(4);
    const { pass, fail, warning, needsInput, notApplicable } = report.counts;
    expect(pass + fail + warning + needsInput + notApplicable).toBe(report.findings.length);
    expect(report.summary).toContain("Checked in full");
  });
});

describe("runChecks – report shape", () => {
  it("returns the four checks in a stable order, each fully described", () => {
    const report = runChecks(singleStoreyHouse(), "E");
    expect(report.findings.map((f) => f.id)).toEqual([ESCAPE_ID, DOOR_ID, ACCESS_ID, WINDOW_ID]);
    for (const f of report.findings) {
      expect(f.part.length).toBeGreaterThan(0);
      expect(f.title.length).toBeGreaterThan(0);
      expect(f.requirement.length).toBeGreaterThan(0);
      expect(f.detail.length).toBeGreaterThan(0);
      expect(f.citation).toContain("The Building Regulations 2010");
      expect(f.citation).toContain("Schedule 1");
      expect(CHECK_STATUS_LABEL[f.status]).toBeTruthy();
    }
  });

  it("labels every status", () => {
    expect(CHECK_STATUS_LABEL).toEqual({
      pass: "Pass",
      fail: "Fail",
      warning: "Warning",
      "needs-input": "Needs input",
      "not-applicable": "Not applicable",
    });
  });

  it("is all not-applicable for an empty model, with no results claimed", () => {
    const report = runChecks(model([]), "E");
    expect(report.findings.map((f) => f.status)).toEqual([
      "not-applicable",
      "not-applicable",
      "not-applicable",
      "not-applicable",
    ]);
    expect(report.counts.notApplicable).toBe(4);
    expect(report.hasResults).toBe(false);
  });

  it("passes a compliant single-storey house", () => {
    const report = runChecks(singleStoreyHouse(), "E");
    expect(finding(report, ESCAPE_ID).status).toBe("pass");
    expect(finding(report, DOOR_ID).status).toBe("pass");
    expect(finding(report, ACCESS_ID).status).toBe("pass");
    // The only window is at ground level, so fall protection does not apply.
    expect(finding(report, WINDOW_ID).status).toBe("not-applicable");
  });
});

describe("means of escape on every enclosed storey", () => {
  it("fails a storey that has walls but no way out", () => {
    const m = model(
      [
        wall("w1", [0, 0], [4, 0], { levelId: "l1" }),
        opening("d1", "w1", { levelId: "l1", offset: 2 }),
        wall("w2", [0, 0], [4, 0], { levelId: "l2" }),
      ],
      [level("l1", "Ground floor", 0), level("l2", "First floor", 3)],
    );
    const report = runChecks(m, "E");
    const f = finding(report, ESCAPE_ID);
    expect(f.status).toBe("fail");
    expect(f.detail).toContain("First floor");
    expect(f.action).toBeTruthy();
    expect(report.counts.fail).toBe(1);
  });

  it("passes when every storey with walls has an opening", () => {
    const report = runChecks(twoStoreyHouse(), "E");
    const f = finding(report, ESCAPE_ID);
    expect(f.status).toBe("pass");
    expect(f.detail).toContain("2 enclosed storeys");
  });

  it("speaks of one enclosed storey when there is only one", () => {
    const m = model([wall("w1", [0, 0], [4, 0]), opening("d1", "w1", { offset: 2 })]);
    const report = runChecks(m, "E");
    const f = finding(report, ESCAPE_ID);
    expect(f.status).toBe("pass");
    expect(f.detail).toBe("The enclosed storey has at least one door or window.");
  });
});

describe("door width checks", () => {
  const withDoor = (width: number) =>
    model([wall("w1", [0, 0], [4, 0]), opening("d1", "w1", { offset: 2, width, height: 2.1 })]);

  it("passes a 750 mm door on escape but warns on accessibility", () => {
    const report = runChecks(withDoor(0.75), "E");
    expect(finding(report, DOOR_ID).status).toBe("pass");
    const accessible = finding(report, ACCESS_ID);
    expect(accessible.status).toBe("warning");
    expect(accessible.detail).toContain("narrower than the 800 mm");
    expect(accessible.detail).toContain("D-01");
    expect(accessible.elements).toEqual(["d1"]);
    expect(accessible.action).toBeTruthy();
  });

  it("still passes a 780 mm door on escape and warns on accessibility", () => {
    const report = runChecks(withDoor(0.78), "E");
    expect(finding(report, DOOR_ID).status).toBe("pass");
    expect(finding(report, ACCESS_ID).status).toBe("warning");
  });

  it("passes an 800 mm door on both counts", () => {
    const report = runChecks(withDoor(0.8), "E");
    expect(finding(report, DOOR_ID).status).toBe("pass");
    expect(finding(report, ACCESS_ID).status).toBe("pass");
    expect(report.counts.warning).toBe(0);
  });

  it("warns on both counts for a 700 mm door", () => {
    const report = runChecks(withDoor(0.7), "E");
    expect(finding(report, DOOR_ID).status).toBe("warning");
    expect(finding(report, DOOR_ID).detail).toContain("narrower than the 750 mm");
    expect(finding(report, ACCESS_ID).status).toBe("warning");
    expect(report.counts.warning).toBe(2);
    expect(report.hasResults).toBe(true);
  });

  it("quotes the guidance each threshold comes from", () => {
    const report = runChecks(withDoor(0.7), "E");
    expect(finding(report, DOOR_ID).guidance).toContain("AD B");
    expect(finding(report, ACCESS_ID).guidance).toContain("AD M");
  });
});

describe("window fall protection", () => {
  const withUpperWindow = (sill: number, elevation = 3) =>
    model(
      [
        wall("w1", [0, 0], [4, 0], { levelId: "l1" }),
        opening("d1", "w1", { levelId: "l1", offset: 2, width: 1 }),
        opening("wn1", "w1", { type: "window", levelId: "l2", offset: 2, width: 1.2, height: 1.2, sill }),
      ],
      [level("l1", "Ground floor", 0), level("l2", "First floor", elevation)],
    );

  it("warns about a low sill on an upper storey", () => {
    const report = runChecks(withUpperWindow(0.6), "E");
    const f = finding(report, WINDOW_ID);
    expect(f.status).toBe("warning");
    expect(f.detail).toContain("sill below 800 mm");
    expect(f.detail).toContain("WN-01");
    expect(f.elements).toEqual(["wn1"]);
    expect(f.action).toBeTruthy();
    expect(f.guidance).toContain("AD K");
  });

  it("passes a sill at exactly 800 mm", () => {
    expect(finding(runChecks(withUpperWindow(0.8), "E"), WINDOW_ID).status).toBe("pass");
    expect(finding(runChecks(withUpperWindow(0.9), "E"), WINDOW_ID).status).toBe("pass");
    expect(finding(runChecks(withUpperWindow(0.79), "E"), WINDOW_ID).status).toBe("warning");
  });

  it("does not apply to a floor no more than 600 mm above the lowest storey", () => {
    const atLimit = finding(runChecks(withUpperWindow(0.4, 0.6), "E"), WINDOW_ID);
    expect(atLimit.status).toBe("not-applicable");
    expect(atLimit.detail).toContain("600 mm");
    // Just above the 600 mm threshold the guard starts to apply.
    expect(finding(runChecks(withUpperWindow(0.4, 0.61), "E"), WINDOW_ID).status).toBe("warning");
  });

  it("passes a ground-floor window without comment", () => {
    const groundOnly = model([
      wall("w1", [0, 0], [4, 0]),
      opening("d1", "w1", { offset: 1, width: 1 }),
      opening("wn1", "w1", { type: "window", offset: 3, width: 1.2, height: 1.2, sill: 0.3 }),
    ]);
    expect(finding(runChecks(groundOnly, "E"), WINDOW_ID).status).toBe("not-applicable");
  });
});
