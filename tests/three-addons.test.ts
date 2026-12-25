import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guard against `three` addon imports that type-check but cannot be bundled.
 *
 * `three@0.188` removed the classic ambient-occlusion passes from
 * `examples/jsm/postprocessing` (GTAO only survives as a WebGPU/TSL node), while
 * `@types/three@0.187` still declares `GTAOPass.d.ts`. `tsc` therefore passed
 * and Turbopack failed the build with "Can't resolve ... GTAOPass.js".
 *
 * This suite reads the dependency tree from disk, so it fails in exactly that
 * situation – and separately fails when `three` and `@types/three` drift apart
 * by a minor version, which is what allowed the mismatch in the first place.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const THREE = path.join(ROOT, "node_modules/three");
const ADDON_IMPORT = /from\s+["'](three\/(?:examples\/jsm|addons)\/[^"']+)["']/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every `three/examples/jsm/…` or `three/addons/…` specifier in `src`. */
function addonSpecifiers(): { specifier: string; file: string }[] {
  const found: { specifier: string; file: string }[] = [];
  for (const file of sourceFiles(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(ADDON_IMPORT)) {
      found.push({ specifier: match[1], file: path.relative(ROOT, file) });
    }
  }
  return found;
}

/** `three/addons/x.js` and `three/examples/jsm/x.js` are the same file on disk. */
function onDisk(specifier: string): string {
  const rel = specifier.replace(/^three\/(examples\/jsm|addons)\//, "");
  return path.join(THREE, "examples/jsm", rel);
}

const packageVersion = (name: string): string =>
  JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", name, "package.json"), "utf8")).version;

describe("three addon imports resolve in the installed package", () => {
  const specifiers = addonSpecifiers();

  it("finds the addon imports it is meant to guard", () => {
    // If the regex or the source layout changes, this keeps the suite honest
    // instead of silently passing with zero specifiers checked.
    expect(specifiers.length).toBeGreaterThanOrEqual(5);
  });

  it.each(specifiers)("$specifier exists on disk ($file)", ({ specifier }) => {
    const target = onDisk(specifier);
    expect(fs.existsSync(target), `${specifier} is missing from three@${packageVersion("three")}`).toBe(true);
  });

  it("still has the classic GTAO pass that three@0.188 dropped", () => {
    expect(addonSpecifiers().map((s) => s.specifier)).toContain("three/examples/jsm/postprocessing/GTAOPass.js");
    expect(fs.existsSync(path.join(THREE, "examples/jsm/postprocessing/GTAOPass.js"))).toBe(true);
    // The declaration must exist too, or the import would not type-check either.
    expect(fs.existsSync(path.join(ROOT, "node_modules/@types/three/examples/jsm/postprocessing/GTAOPass.d.ts"))).toBe(
      true,
    );
  });
});

describe("three and @types/three stay on the same minor version", () => {
  it("matches", () => {
    const runtime = packageVersion("three").split(".");
    const types = packageVersion("@types/three").split(".");
    // A skew here is how the build break slipped through: types at 0.187 while
    // the runtime package had already moved to 0.188.
    expect(`${runtime[0]}.${runtime[1]}`).toBe(`${types[0]}.${types[1]}`);
  });
});
