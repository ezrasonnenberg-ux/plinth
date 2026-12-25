import type { BimModel, Level, OpeningEl } from "../bim/types";
import { computeMarks, isOpening, isWall } from "../bim/types";
import { regionOf, type Region, type RegionCode } from "./jurisdictions";

/**
 * Building-regulations checks.
 *
 * Pure functions that read the model and report what can — and cannot — be said
 * about it against the regulations of the project's region. There is no
 * statutory text here: every finding names the regulation (and, where a numeric
 * threshold slips in from an Approved Document, the guidance) it comes from.
 *
 * The engine is gated on the region's `coverage` in `jurisdictions.ts`:
 *
 *  - `full`    – guidance-based checks run alongside the statutory ones;
 *  - `partial` – only checks needing no guidance run; the rest report a
 *                missing input, never a pass or a fail;
 *  - `none`    – the engine refuses outright. A design is never reported as
 *                passing for a region Plinth does not cover.
 *
 * A check never reports "pass" for a requirement it could not actually test:
 * a storey with nothing to inspect is "not-applicable" and a check missing its
 * guidance is "needs-input".
 */

export type CheckStatus = "pass" | "fail" | "warning" | "needs-input" | "not-applicable";

/** How far a report got, mirroring the region's coverage. */
export type CheckVerdict = "checked" | "legislation-only" | "not-covered";

export const CHECK_STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "Pass",
  fail: "Fail",
  warning: "Warning",
  "needs-input": "Needs input",
  "not-applicable": "Not applicable",
};

/** A finding as shown in the interface and sent to the assistant. */
export interface CheckFinding {
  id: string;
  /** The Part of Schedule 1 the requirement sits in, e.g. "Part B — Fire safety". */
  part: string;
  title: string;
  /** The requirement in plain words. */
  requirement: string;
  status: CheckStatus;
  /** What was found in this model, or why the check could not run. */
  detail: string;
  /** Statutory citation the finding rests on. */
  citation: string;
  /** Approved Document reference that supplies a numeric threshold, when one does. */
  guidance?: string;
  /** Marks of the elements the finding is about (W-01, D-03 …). */
  elements?: string[];
  /** What the user can do about a fail, warning or missing input. */
  action?: string;
}

export interface CheckCounts {
  pass: number;
  fail: number;
  warning: number;
  needsInput: number;
  notApplicable: number;
}

export interface CheckReport {
  region: Region;
  /** Stated statutory basis, as printed on the drawing cover. */
  basis: string;
  verdict: CheckVerdict;
  /** One sentence on what this report can and cannot say. */
  summary: string;
  findings: CheckFinding[];
  counts: CheckCounts;
  /** True when at least one check produced a pass, fail or warning. */
  hasResults: boolean;
}

// ------------------------------------------------------------------ check plumbing

const EPS = 1e-6;

/** Escape-route and accessible-width thresholds, in metres of opening width. */
const ESCAPE_DOOR_MIN = 0.75;
const ACCESSIBLE_DOOR_MIN = 0.8;
/** Fall-protection thresholds (AD K): floor above ground and window sill height. */
const GUARD_FLOOR_ABOVE_GROUND = 0.6;
const GUARD_SILL_MIN = 0.8;

const CITATION = {
  B1: "The Building Regulations 2010, Schedule 1, Part B (B1) — SI 2010/2214",
  K2: "The Building Regulations 2010, Schedule 1, Part K (K2) — SI 2010/2214",
  M1: "The Building Regulations 2010, Schedule 1, Part M (M1) — SI 2010/2214",
} as const;

interface CheckContext {
  model: BimModel;
  marks: Map<string, string>;
  levels: Map<string, Level>;
  /** Elevation of the lowest modelled storey, used as the ground reference. */
  groundElevation: number;
}

type CheckOutcome = Pick<CheckFinding, "status" | "detail" | "elements" | "action"> & {
  status: Exclude<CheckStatus, "needs-input">;
};

interface CheckDef {
  id: string;
  part: string;
  title: string;
  requirement: string;
  citation: string;
  guidance?: string;
  /** Approved Document id that must be in the region's library, e.g. "ADB". */
  guidanceId?: string;
  /** True when the numeric threshold comes from Approved Document guidance. */
  needsGuidance: boolean;
  run: (ctx: CheckContext) => CheckOutcome;
}

const marksFor = (ctx: CheckContext, ids: string[]): string | undefined => {
  const list = ids.map((id) => ctx.marks.get(id) ?? id);
  return list.length ? list.join(", ") : undefined;
};

const openingsOfType = (model: BimModel, type: OpeningEl["type"]): OpeningEl[] =>
  model.elements.filter((e): e is OpeningEl => isOpening(e) && e.type === type);

// ------------------------------------------------------------------ the checks

const CHECKS: readonly CheckDef[] = [
  {
    id: "means-of-escape-openings",
    part: "Part B — Fire safety",
    title: "Means of escape on every enclosed storey",
    requirement:
      "Every enclosed storey must have a way out — at least one door or window that can serve as a means of escape.",
    citation: CITATION.B1,
    // No numeric threshold: this follows from the statutory requirement alone.
    needsGuidance: false,
    run: (ctx) => {
      const storeys = new Set(ctx.model.elements.filter(isWall).map((w) => w.levelId));
      if (storeys.size === 0) {
        return {
          status: "not-applicable",
          detail: "No enclosed storeys (walls) modelled yet — nothing to check.",
        };
      }
      const openingsByLevel = new Set(
        ctx.model.elements.filter(isOpening).map((o) => o.levelId),
      );
      const blank = [...storeys].filter((id) => !openingsByLevel.has(id));
      if (blank.length > 0) {
        const names = blank.map((id) => ctx.levels.get(id)?.name ?? id).join(", ");
        return {
          status: "fail",
          detail: `Enclosed storey ${names} has walls but no door or window, so a means of escape cannot be demonstrated.`,
          action: "Add a door or an escape window on that storey, or confirm how it is meant to be escaped.",
        };
      }
      return {
        status: "pass",
        detail:
          storeys.size === 1
            ? "The enclosed storey has at least one door or window."
            : `All ${storeys.size} enclosed storeys have at least one door or window.`,
      };
    },
  },
  {
    id: "escape-door-width",
    part: "Part B — Fire safety",
    title: "Escape-route door width",
    requirement:
      "A doorway forming part of a means of escape should give a clear width of at least 750 mm.",
    citation: CITATION.B1,
    guidance: "AD B — Fire safety (escape route widths)",
    guidanceId: "ADB",
    needsGuidance: true,
    run: (ctx) => {
      const doors = openingsOfType(ctx.model, "door");
      if (doors.length === 0) {
        return { status: "not-applicable", detail: "No doors modelled yet — nothing to check." };
      }
      const narrow = doors.filter((d) => d.width < ESCAPE_DOOR_MIN - EPS);
      if (narrow.length > 0) {
        return {
          status: "warning",
          detail: `${narrow.length} door${narrow.length === 1 ? " is" : "s are"} narrower than the 750 mm escape-route width: ${marksFor(ctx, narrow.map((d) => d.id))}.`,
          elements: narrow.map((d) => d.id),
          action: "Widen the door to at least 0.75 m, or confirm it is not on a means of escape.",
        };
      }
      return {
        status: "pass",
        detail:
          doors.length === 1
            ? "The door meets the 750 mm escape-route minimum."
            : `All ${doors.length} doors meet the 750 mm escape-route minimum.`,
      };
    },
  },
  {
    id: "accessible-door-width",
    part: "Part M — Access to and use of buildings",
    title: "Accessible-route door width",
    requirement:
      "A doorway on an accessible route should give a clear opening width of at least 800 mm.",
    citation: CITATION.M1,
    guidance: "AD M — Access to and use of buildings (accessible routes)",
    guidanceId: "ADM",
    needsGuidance: true,
    run: (ctx) => {
      const doors = openingsOfType(ctx.model, "door");
      if (doors.length === 0) {
        return { status: "not-applicable", detail: "No doors modelled yet — nothing to check." };
      }
      const narrow = doors.filter((d) => d.width < ACCESSIBLE_DOOR_MIN - EPS);
      if (narrow.length > 0) {
        return {
          status: "warning",
          detail: `${narrow.length} door${narrow.length === 1 ? " is" : "s are"} narrower than the 800 mm accessible clear opening: ${marksFor(ctx, narrow.map((d) => d.id))}.`,
          elements: narrow.map((d) => d.id),
          action: "Widen the door to at least 0.8 m, or confirm it is not on an accessible route.",
        };
      }
      return {
        status: "pass",
        detail:
          doors.length === 1
            ? "The door meets the 800 mm accessible-route minimum."
            : `All ${doors.length} doors meet the 800 mm accessible-route minimum.`,
      };
    },
  },
  {
    id: "window-fall-protection",
    part: "Part K — Protection from falling",
    title: "Fall protection at upper-storey windows",
    requirement:
      "Where a floor is more than 600 mm above the ground outside, a window with a sill below 800 mm needs a barrier or an opening restriction.",
    citation: CITATION.K2,
    guidance: "AD K — Protection from falling (Diagram 3, windows)",
    guidanceId: "ADK",
    needsGuidance: true,
    run: (ctx) => {
      const windows = openingsOfType(ctx.model, "window");
      if (windows.length === 0) {
        return { status: "not-applicable", detail: "No windows modelled yet — nothing to check." };
      }
      const upper = windows.filter((w) => {
        const level = ctx.levels.get(w.levelId);
        return (
          level !== undefined &&
          level.elevation - ctx.groundElevation > GUARD_FLOOR_ABOVE_GROUND + EPS
        );
      });
      if (upper.length === 0) {
        return {
          status: "not-applicable",
          detail: "No windows on storeys more than 600 mm above the lowest modelled storey.",
        };
      }
      const risky = upper.filter((w) => w.sill < GUARD_SILL_MIN - EPS);
      if (risky.length > 0) {
        return {
          status: "warning",
          detail:
            risky.length === 1
              ? `Window ${marksFor(ctx, risky.map((w) => w.id))} on an upper storey has a sill below 800 mm.`
              : `${risky.length} windows on upper storeys have a sill below 800 mm: ${marksFor(ctx, risky.map((w) => w.id))}.`,
          elements: risky.map((w) => w.id),
          action: "Raise the sill to at least 0.8 m, or provide a guard or an opening restrictor.",
        };
      }
      return {
        status: "pass",
        detail:
          upper.length === 1
            ? "The window on an upper storey has a sill of at least 800 mm."
            : `All ${upper.length} windows on upper storeys have a sill of at least 800 mm.`,
      };
    },
  },
];

// ------------------------------------------------------------------ the engine

const emptyCounts = (): CheckCounts => ({
  pass: 0,
  fail: 0,
  warning: 0,
  needsInput: 0,
  notApplicable: 0,
});

/**
 * Run every check the region's coverage allows against the model.
 *
 * Never throws and never reports a pass for a region with `coverage === "none"`:
 * Scotland and Northern Ireland come back with an empty, "not-covered" report.
 */
export function runChecks(model: BimModel, regionCode: RegionCode | null | undefined): CheckReport {
  const region = regionOf(regionCode);
  const counts = emptyCounts();

  if (region.coverage === "none") {
    return {
      region,
      basis: region.basis,
      verdict: "not-covered",
      summary: region.note,
      findings: [],
      counts,
      hasResults: false,
    };
  }

  const levels = new Map(model.levels.map((l) => [l.id, l]));
  const groundElevation = model.levels.reduce(
    (min, l) => Math.min(min, l.elevation),
    Number.POSITIVE_INFINITY,
  );
  const ctx: CheckContext = {
    model,
    marks: computeMarks(model),
    levels,
    groundElevation: Number.isFinite(groundElevation) ? groundElevation : 0,
  };

  const findings: CheckFinding[] = [];
  for (const def of CHECKS) {
    const base = {
      id: def.id,
      part: def.part,
      title: def.title,
      requirement: def.requirement,
      citation: def.citation,
      ...(def.guidance ? { guidance: def.guidance } : {}),
    };
    const guidanceHeld = def.guidanceId
      ? region.guidance.some((g) => g.id === def.guidanceId)
      : true;
    const blocked = def.needsGuidance && (region.coverage !== "full" || !guidanceHeld);

    if (blocked) {
      counts.needsInput += 1;
      findings.push({
        ...base,
        status: "needs-input",
        detail: def.guidanceId
          ? `${def.guidanceId} guidance is not in the library for ${region.name} yet, so this check cannot be reported.`
          : `Approved Document guidance is not in the library for ${region.name} yet, so this check cannot be reported.`,
        action: `Load the ${region.name} guidance set, or confirm this requirement with your building control body.`,
      });
      continue;
    }

    const outcome = def.run(ctx);
    switch (outcome.status) {
      case "pass":
        counts.pass += 1;
        break;
      case "fail":
        counts.fail += 1;
        break;
      case "warning":
        counts.warning += 1;
        break;
      case "not-applicable":
        counts.notApplicable += 1;
        break;
    }
    findings.push({ ...base, ...outcome });
  }

  const hasResults = findings.some(
    (f) => f.status === "pass" || f.status === "fail" || f.status === "warning",
  );
  const verdict: CheckVerdict = region.coverage === "full" ? "checked" : "legislation-only";
  const summary =
    region.coverage === "full"
      ? `Checked in full against the ${region.name} legislation and guidance in the library.`
      : `Checked against the legislation as it applies in ${region.name}; checks that need Approved Document guidance report a missing input.`;

  return { region, basis: region.basis, verdict, summary, findings, counts, hasResults };
}
