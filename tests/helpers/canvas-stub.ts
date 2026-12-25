import { vi } from "vitest";

/**
 * Minimal recording stand-in for a 2D canvas context.
 *
 * `src/lib/bim/textures.ts` paints its procedural finishes through exactly these
 * calls, so a stub is enough to exercise every builder without a real canvas
 * (jsdom would hand back `null` from `getContext("2d")` without the native
 * `canvas` package). Every call is recorded, which lets tests assert both the
 * tiling contract and the determinism of the seeded PRNG.
 */

export interface CanvasOp {
  op: string;
  args: unknown[];
}

export interface CanvasStub {
  /** Calls made so far, in order. */
  ops: CanvasOp[];
  /** Forget recorded calls without reinstalling the global. */
  reset: () => void;
  /** Remove the `document` global again. */
  uninstall: () => void;
}

type Gradient = {
  kind: string;
  stops: [number, string][];
  addColorStop: (offset: number, color: string) => void;
};

export function installCanvasStub(): CanvasStub {
  const ops: CanvasOp[] = [];
  const record = (op: string, ...args: unknown[]) => {
    ops.push({ op, args });
  };

  // fillStyle / strokeStyle / lineWidth are written as properties, not called.
  const style: Record<string, unknown> = { fillStyle: "", strokeStyle: "", lineWidth: 1 };
  const ctx: Record<string, unknown> = {};
  for (const key of ["fillStyle", "strokeStyle", "lineWidth"]) {
    Object.defineProperty(ctx, key, {
      enumerable: true,
      get: () => style[key],
      set: (value: unknown) => {
        style[key] = value;
        record(`set:${key}`, value);
      },
    });
  }

  const makeGradient = (kind: string): Gradient => {
    const stops: [number, string][] = [];
    return {
      kind,
      stops,
      addColorStop: (offset, color) => {
        stops.push([offset, color]);
        record("addColorStop", kind, offset, color);
      },
    };
  };

  Object.assign(ctx, {
    fillRect: (x: number, y: number, w: number, h: number) => record("fillRect", x, y, w, h),
    beginPath: () => record("beginPath"),
    moveTo: (x: number, y: number) => record("moveTo", x, y),
    lineTo: (x: number, y: number) => record("lineTo", x, y),
    stroke: () => record("stroke"),
    createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) => {
      record("createRadialGradient", x0, y0, r0, x1, y1, r1);
      return makeGradient("radial");
    },
    createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
      record("createLinearGradient", x0, y0, x1, y1);
      return makeGradient("linear");
    },
    getImageData: (x: number, y: number, w: number, h: number) => {
      record("getImageData", x, y, w, h);
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    },
    putImageData: (image: { data?: Uint8ClampedArray }, x: number, y: number) =>
      record("putImageData", image.data?.length ?? 0, x, y),
  });

  const makeCanvas = () => ({
    width: 0,
    height: 0,
    getContext: (kind: string) => (kind === "2d" ? ctx : null),
  });

  vi.stubGlobal("document", { createElement: () => makeCanvas() });

  return {
    ops,
    reset: () => {
      ops.length = 0;
    },
    uninstall: () => {
      vi.unstubAllGlobals();
    },
  };
}
