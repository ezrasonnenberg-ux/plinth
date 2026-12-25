import type { BimElement, BimModel, Level, Vec2 } from "./types";
import { SYSTEMS } from "./types";

/** Defensive validation of untrusted model JSON coming from API requests. */

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200;
const vec = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every(num);
const systems: string[] = SYSTEMS.map((s) => s.id);
const isSystem = (v: unknown): boolean => typeof v === "string" && systems.includes(v);

function validElement(x: unknown): x is BimElement {
  if (!x || typeof x !== "object") return false;
  const e = x as Record<string, unknown>;
  if (!str(e.id) || !str(e.levelId)) return false;
  switch (e.type) {
    case "wall":
      return str(e.typeId) && vec(e.start) && vec(e.end) && num(e.height);
    case "column":
      return (
        vec(e.position) &&
        num(e.width) &&
        num(e.depth) &&
        num(e.height) &&
        (e.typeId === undefined || str(e.typeId))
      );
    case "member":
      return (
        str(e.typeId) &&
        vec(e.start) &&
        vec(e.end) &&
        num(e.width) &&
        num(e.depth) &&
        num(e.elevation) &&
        (e.rise === undefined || num(e.rise))
      );
    case "component":
      return (
        str(e.typeId) &&
        vec(e.position) &&
        num(e.rotation) &&
        num(e.elevation) &&
        num(e.width) &&
        num(e.depth) &&
        num(e.height)
      );
    case "slab":
      return Array.isArray(e.points) && e.points.length >= 3 && e.points.every(vec) && num(e.thickness);
    case "roof":
      return (
        Array.isArray(e.points) &&
        e.points.length >= 3 &&
        e.points.length <= 64 &&
        e.points.every(vec) &&
        num(e.rise) &&
        num(e.overhang)
      );
    case "door":
    case "window":
      return str(e.hostId) && num(e.offset) && num(e.width) && num(e.height) && num(e.sill);
    case "room":
      return (
        str(e.name) &&
        Array.isArray(e.points) &&
        e.points.length >= 3 &&
        e.points.length <= 64 &&
        e.points.every(vec)
      );
    case "run":
      return (
        isSystem(e.system) &&
        str(e.typeId) &&
        Array.isArray(e.points) &&
        e.points.length >= 2 &&
        e.points.length <= 256 &&
        e.points.every(vec) &&
        num(e.elevation) &&
        num(e.slope)
      );
    case "device":
      return (
        isSystem(e.system) &&
        str(e.typeId) &&
        vec(e.position) &&
        num(e.elevation) &&
        (e.hostId === undefined || str(e.hostId)) &&
        (e.offset === undefined || num(e.offset))
      );
    default:
      return false;
  }
}

function validLevel(x: unknown): x is Level {
  if (!x || typeof x !== "object") return false;
  const l = x as Record<string, unknown>;
  return str(l.id) && typeof l.name === "string" && l.name.length < 200 && num(l.elevation);
}

export function parseModel(raw: unknown): BimModel | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.levels) || !Array.isArray(m.elements)) return null;
  if (m.levels.length === 0 || m.levels.length > 200 || m.elements.length > 20000) return null;
  if (!m.levels.every(validLevel) || !m.elements.every(validElement)) return null;
  return { levels: m.levels as Level[], elements: m.elements as BimElement[] };
}
