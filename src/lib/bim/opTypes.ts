import type { Vec2 } from "./types";

/**
 * The declarative edit contract shared by the ops engine (`ops.ts`) and the AI
 * layer (`lib/ai/types.ts`).
 *
 * Kept in its own leaf module (depending only on the data model in `types.ts`)
 * so the AI layer can describe operations without importing the whole ops
 * implementation. `ops.ts` re-exports these for backwards compatibility.
 */

/** A single declarative model edit, as emitted by the assistant or the editor. */
export type BimOp =
  | { op: "add_level"; key?: string; name: string; elevation: number }
  | { op: "update_level"; level: string; name?: string; elevation?: number }
  | { op: "delete_level"; level: string }
  | {
      op: "add_wall";
      key?: string;
      level?: string;
      start: Vec2;
      end: Vec2;
      height?: number;
      wallType?: string;
    }
  | {
      op: "add_column";
      key?: string;
      level?: string;
      position: Vec2;
      width?: number;
      depth?: number;
      height?: number;
    }
  | { op: "add_slab"; key?: string; level?: string; points: Vec2[]; thickness?: number }
  | {
      op: "add_roof";
      key?: string;
      level?: string;
      points: Vec2[];
      rise?: number;
      overhang?: number;
    }
  | {
      op: "add_opening";
      key?: string;
      host: string;
      kind: "door" | "window";
      preset?: string;
      offset?: number;
      width?: number;
      height?: number;
      sill?: number;
    }
  | {
      op: "add_room";
      key?: string;
      level?: string;
      x0: number;
      z0: number;
      x1: number;
      z1: number;
      height?: number;
      wallType?: string;
      slab?: boolean;
      roof?: boolean;
      pad?: number;
    }
  | { op: "update_element"; target: string; patch: Record<string, unknown> }
  | { op: "delete_elements"; targets: string[] };

/** An operation that failed sanitising/validation, with why it was dropped. */
export interface RejectedOp {
  index: number;
  op: string;
  reason: string;
}
